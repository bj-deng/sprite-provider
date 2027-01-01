import path from "node:path";

import sharp from "sharp";

import {
  loadOpenAICompatibleConfig,
  openAICompatibleCapabilities,
  type OpenAICompatibleConfigOverrides,
} from "../config.js";
import { ProviderError } from "../errors.js";
import { postForm, postJson } from "../http.js";
import {
  TRANSPARENT_SENTENCE,
  collectItems,
  namesTransparency,
  readReferenceFile,
  saveItems,
  toImageInput,
  whyEmpty,
  type CompatImageResponse,
} from "../openai-shaped.js";
import type { ImageProvider, ProviderCapabilities } from "../provider.js";
import type { ImageGenerateRequest, ImageGenerateResult } from "../types.js";

/**
 * A generic OpenAI-compatible images endpoint: OpenAI itself, or any server that speaks its Images API.
 *
 * The task's spec: endpoint, key and model all come from configuration, the default root is
 * `https://api.openai.com/v1`, and transparency is `background: "transparent"`.
 *
 * Three things this provider deliberately does NOT do, each because the endpoint behind it is unknown:
 *
 *  1. **It does not assume transparency works.** `background: transparent` is a request, not a promise;
 *     many compatible servers ignore it. When the answer is an RGB PNG the provider says so, writes the
 *     file anyway and reports `transparent: false` — a host that needs alpha must not be told it got one.
 *     A host whose server needs a chroma pass declares `transparent: "chroma"` and the request carries no
 *     background field at all, rather than a switch that would be ignored.
 *  2. **It does not send a model it was not given.** No `model` in the body means "your default", which is
 *     the only honest request for a server whose model list this layer has never seen. `result.model` says
 *     `(server default)` so a report never invents an id.
 *  3. **It does not send knobs the server may ignore without saying so.** `seed` goes only when
 *     `sendSeed`/`OPENAI_COMPAT_SEND_SEED` declares that this server takes it, and a caller who passed a
 *     seed anyway gets a warning instead of a silent drop.
 *
 * References: `inline` (the default) puts a data URL in `image` on the generation endpoint, the shape a
 * local SD shim or vLLM takes; `multipart` posts to `/images/edits` the way OpenAI itself documents, for
 * a strict endpoint where `image` on `/images/generations` is an unknown parameter.
 */
export const OPENAI_COMPATIBLE_NAME = "openai-compatible";

export interface OpenAICompatibleProviderOptions extends OpenAICompatibleConfigOverrides {}

/** The model a report names when the request carried none. Never a guessed vendor id. */
export const SERVER_DEFAULT_MODEL = "(server default)";

/**
 * What the bytes on disk actually hold, read rather than assumed.
 *
 * `force`/`background` switches are requests; this is the measurement. `sharp` reads the alpha channel
 * and counts the fully transparent pixels, because a PNG can carry a fourth channel that no pixel uses —
 * exactly what the live Qwen endpoint answered when its prompt named no transparency.
 */
async function measureAlpha(file: string): Promise<{ hasAlpha: boolean; alphaZeroRatio: number }> {
  const image = sharp(file);
  const meta = await image.metadata();
  if (meta.hasAlpha !== true) return { hasAlpha: false, alphaZeroRatio: 0 };
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) return { hasAlpha: false, alphaZeroRatio: 0 };
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] === 0) transparent += 1;
  const pixels = info.width * info.height;
  return { hasAlpha: true, alphaZeroRatio: pixels === 0 ? 0 : transparent / pixels };
}

/**
 * Build the JSON body for `/images/generations`.
 *
 * Caller leftovers are merged first so the provider's own rules win, as in the Qwen provider. The
 * transparent sentence follows the same rule: added only when the prompt names no transparency, and
 * reported, because a background is not removed by asking for an alpha channel.
 */
function buildBody(
  req: ImageGenerateRequest,
  model: string | undefined,
  transparent: ProviderCapabilities["transparent"],
  sendSeed: boolean,
  outputFormat: string | undefined,
  warnings: string[],
): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(req.extra ?? {}) };

  if (model !== undefined) body["model"] = model;

  let prompt = req.prompt;
  if (req.transparent && transparent === "native" && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push(
      "openai-compatible: added the transparent-background sentence (a background switch alone does not remove one)",
    );
  }
  body["prompt"] = prompt;
  body["n"] = req.n ?? 1;
  if (req.size !== undefined) body["size"] = req.size;
  if (req.negativePrompt) {
    body["negative_prompt"] = req.negativePrompt;
    warnings.push(
      "openai-compatible: negativePrompt sent as `negative_prompt`; a strict OpenAI endpoint has no such field",
    );
  }
  if (req.seed !== undefined) {
    if (sendSeed) body["seed"] = req.seed;
    else
      warnings.push(
        "openai-compatible: seed not sent — declare the server takes one with OPENAI_COMPAT_SEND_SEED=1",
      );
  }

  if (req.transparent) {
    if (transparent === "native") {
      body["background"] = "transparent";
      if (outputFormat !== undefined) body["output_format"] = outputFormat;
    } else if (transparent === "chroma") {
      warnings.push(
        "openai-compatible: transparency is declared as \"chroma\" — no background field was sent, a key pass is required",
      );
    } else {
      warnings.push("openai-compatible: this endpoint is declared unable to return alpha; the image stays opaque");
    }
  }
  return body;
}

export class OpenAICompatibleProvider implements ImageProvider {
  readonly name = OPENAI_COMPATIBLE_NAME;
  readonly capabilities: ProviderCapabilities;

  private readonly options: OpenAICompatibleProviderOptions;

  constructor(options: OpenAICompatibleProviderOptions = {}) {
    this.options = options;
    // Registration must not need a key, so the capabilities are read from the declarations alone.
    const declared = openAICompatibleCapabilities(options);
    this.capabilities = {
      transparent: declared.transparent,
      imageToImage: true,
      seed: declared.sendSeed,
      batch: true,
    };
  }

  async generate(req: ImageGenerateRequest): Promise<ImageGenerateResult> {
    const warnings: string[] = [];
    const config = loadOpenAICompatibleConfig({
      ...this.options,
      ...(req.model === undefined ? {} : { model: req.model }),
    });
    const headers: Record<string, string> = {};
    if (config.apiKey !== undefined) headers["authorization"] = `Bearer ${config.apiKey}`;

    const body = buildBody(
      req,
      config.model,
      config.transparent,
      config.sendSeed,
      config.outputFormat,
      warnings,
    );

    const multipart = config.editMode === "multipart";
    let answer: CompatImageResponse;
    if (multipart && req.referenceImage) {
      const reference = await readReferenceFile(req.referenceImage, this.name);
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          form.append(key, String(value));
        }
      }
      // A fresh Uint8Array, not the Buffer itself: undici's BlobPart wants an ArrayBuffer-backed view, and a
      // Buffer's underlying buffer may be shared.
      const bytes = new Uint8Array(reference.bytes);
      form.append("image", new Blob([bytes], { type: reference.mime }), reference.filename);
      answer = await postForm<CompatImageResponse>(`${config.baseUrl}/images/edits`, form, {
        provider: this.name,
        headers,
        timeoutMs: config.timeoutMs,
        retries: config.retries,
      });
    } else {
      if (req.referenceImage) {
        body["image"] = await toImageInput(req.referenceImage, this.name);
      }
      answer = await postJson<CompatImageResponse>(`${config.baseUrl}/images/generations`, body, {
        provider: this.name,
        headers,
        timeoutMs: config.timeoutMs,
        retries: config.retries,
      });
    }

    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: `openai-compatible: the answer carried no image — ${whyEmpty(answer)}`,
        detail: answer,
      });
    }
    const want = req.n ?? 1;
    if (items.length < want) {
      warnings.push(`openai-compatible: asked for ${want} image(s), the endpoint returned ${items.length}`);
    }

    const outDir = path.resolve(req.outputDir ?? path.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });
    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "openai-compatible: every returned item was empty, nothing was written",
      });
    }

    // The measurement, not the declaration: an alpha channel that no pixel uses is not a transparent picture.
    let transparent = req.transparent === true && config.transparent === "native";
    if (transparent) {
      const measured = await measureAlpha(files[0] as string);
      if (!measured.hasAlpha) {
        warnings.push(
          "openai-compatible: the endpoint returned an image with no alpha channel — this server ignored the " +
            "transparent background (declare OPENAI_COMPAT_TRANSPARENT=chroma to key it instead)",
        );
        transparent = false;
      } else if (measured.alphaZeroRatio === 0) {
        warnings.push(
          "openai-compatible: alpha channel present but no fully transparent pixel — the background was not removed",
        );
        transparent = false;
      }
    }

    return {
      files,
      provider: this.name,
      model: config.model ?? SERVER_DEFAULT_MODEL,
      transparent,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}
