import path from "node:path";

import { loadQwenConfig, type QwenConfigOverrides } from "../config.js";
import { ProviderError } from "../errors.js";
import { postJson } from "../http.js";
import {
  TRANSPARENT_SENTENCE,
  collectItems,
  namesTransparency,
  saveItems,
  toImageInput,
  whyEmpty,
  type CompatImageResponse,
} from "../openai-shaped.js";
import type { ImageProvider, ProviderCapabilities } from "../provider.js";
import type { ImageGenerateRequest, ImageGenerateResult } from "../types.js";

// The shared transparent-background sentence and the check for a prompt that names one live in
// `openai-shaped.ts` (every OpenAI-shaped endpoint has the same gap); re-exported here so a host or a
// check that knows only this provider keeps its import.
export { TRANSPARENT_SENTENCE, namesTransparency };

/**
 * Qwen / DashScope image provider (compatible mode, Beijing region by default).
 *
 * What makes this provider its own file rather than a flag on the OpenAI one:
 *  - text-to-image and image-to-image are THE SAME endpoint. No `image` field: text to
 *    image. With `image`: image to image. `/images/edits` is never called.
 *  - transparency is `force_rgba: true` in the body, and it is mutually exclusive with
 *    `consistent_edit`, which is therefore stripped.
 *  - the prompt is sent as written: no "transparent background" sentence is appended,
 *    `force_rgba` already forces RGBA output.
 */
export const QWEN_NAME = "qwen";

export interface QwenProviderOptions extends QwenConfigOverrides {}

/** The size a request without one draws at: 1024x1024, under the endpoint's 2,250,000-pixel 1K line. */
export const DEFAULT_SIZE = "1024x1024";

/**
 * Build the request body. Vendor translation lives here and nowhere else: a host that asks for
 * `transparent` gets `force_rgba`, without ever knowing the field's name.
 */
function buildBody(
  req: ImageGenerateRequest,
  model: string,
  warnings: string[],
): Record<string, unknown> {
  // Caller leftovers first, so the provider's own rules win below.
  const body: Record<string, unknown> = { ...(req.extra ?? {}) };

  body["model"] = model;
  let prompt = req.prompt;
  if (req.transparent && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push("qwen: added the transparent-background sentence (force_rgba alone does not remove one)");
  }
  body["prompt"] = prompt;
  if (req.n !== undefined) body["n"] = req.n;
  // No size means the endpoint picks 2K, which is billed at the 2K rate; 1K is the sprite default here and the same
  // shape the Python adapter draws when nothing is asked for.
  body["size"] = req.size ?? DEFAULT_SIZE;
  if (req.negativePrompt) body["negative_prompt"] = req.negativePrompt;
  if (req.seed !== undefined) body["seed"] = req.seed;

  // force_rgba and consistent_edit are mutually exclusive on this endpoint.
  if ("consistent_edit" in body) {
    delete body["consistent_edit"];
    warnings.push("qwen: dropped consistent_edit (mutually exclusive with force_rgba)");
  }
  if (req.transparent) body["force_rgba"] = true;

  return body;
}


export class QwenProvider implements ImageProvider {
  readonly name = QWEN_NAME;
  readonly capabilities: ProviderCapabilities = {
    transparent: "native",
    imageToImage: true,
    seed: true,
    batch: true,
  };

  private readonly options: QwenProviderOptions;

  constructor(options: QwenProviderOptions = {}) {
    this.options = options;
  }

  async generate(req: ImageGenerateRequest): Promise<ImageGenerateResult> {
    const warnings: string[] = [];
    // A request may name its own model; everything else comes from config/env.
    const config = loadQwenConfig({
      ...this.options,
      ...(req.model === undefined ? {} : { model: req.model }),
    });

    const body = buildBody(req, config.model, warnings);
    if (req.referenceImage) body["image"] = await toImageInput(req.referenceImage, this.name);

    const url = `${config.baseUrl}/images/generations`;
    const answer = await postJson<CompatImageResponse>(url, body, {
      provider: this.name,
      headers: { authorization: `Bearer ${config.apiKey}` },
      timeoutMs: config.timeoutMs,
      retries: config.retries,
    });

    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message:
          `qwen: the answer carried no image — ${whyEmpty(answer)}`,
        detail: answer,
      });
    }

    const want = req.n ?? 1;
    if (items.length < want) {
      warnings.push(
        `qwen: asked for ${want} image(s), the endpoint returned ${items.length}`,
      );
    }

    const outDir = path.resolve(req.outputDir ?? path.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });

    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "qwen: every returned item was empty, nothing was written",
      });
    }

    if (req.transparent && this.capabilities.transparent !== "native") {
      warnings.push(
        `qwen: transparency is "${this.capabilities.transparent}" — a chroma key pass is required`,
      );
    }

    return {
      files,
      provider: this.name,
      model: config.model,
      transparent: req.transparent === true && this.capabilities.transparent === "native",
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}
