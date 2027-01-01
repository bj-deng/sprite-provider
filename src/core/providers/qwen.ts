import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { loadQwenConfig, type QwenConfigOverrides } from "../config.js";
import { ProviderError } from "../errors.js";
import { fetchBytes, postJson } from "../http.js";
import type { ImageProvider, ProviderCapabilities } from "../provider.js";
import type { ImageGenerateRequest, ImageGenerateResult } from "../types.js";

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

interface CompatImageItem {
  b64_json?: string;
  url?: string;
  revised_prompt?: string;
}

/** The compatible-mode answer, plus the native DashScope shape some regions return. */
interface CompatImageResponse {
  data?: CompatImageItem[];
  output?: { results?: CompatImageItem[]; message?: string };
  request_id?: string;
  code?: string;
  message?: string;
}

export interface QwenProviderOptions extends QwenConfigOverrides {}

function sniffExt(bytes: Buffer): string {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(png)) return ".png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return ".jpg";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  return ".png";
}

/** A local path becomes a data URL; an http(s) URL or an existing data URL is passed through. */
async function toImageInput(ref: string, provider: string): Promise<string> {
  if (ref.startsWith("data:") || /^https?:\/\//i.test(ref)) return ref;
  const abs = path.resolve(ref);
  let bytes: Buffer;
  try {
    bytes = await readFile(abs);
  } catch (err) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: cannot read referenceImage ${abs} — ${(err as Error).message}`,
      cause: err,
    });
  }
  const ext = path.extname(abs).toLowerCase();
  const mime =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".webp"
        ? "image/webp"
        : "image/png";
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

/**
 * The sentence a transparent request carries when its prompt names no transparency.
 *
 * Checked on the live endpoint (2027-01-01): `force_rgba: true` guarantees the alpha
 * channel, not a transparent background. Asked for "一个红色药水图标" alone, the model
 * answered 2048x2048 RGBA with **zero** pixels at alpha 0 — a picture that merely has a
 * fourth channel. Alibaba's own note says the same: set `force_rgba` and *say in the
 * prompt which regions are transparent*. So one sentence is added, and it is reported
 * (`promptInjected`) rather than hidden, exactly as the Python engine reports the chroma
 * key line it injects.
 */
export const TRANSPARENT_SENTENCE =
  "The subject sits on a fully transparent background: every pixel outside the subject has alpha 0, and there is no backdrop, no ground shadow and no frame.";

/** Whether the prompt already asks for transparency, in either language this model reads. */
export function namesTransparency(prompt: string): boolean {
  return /transparen|alpha|no background|without background|no backdrop|透明|无背景|没有背景|去背景|抠图/i.test(
    prompt,
  );
}

/**
 * Build the request body. Vendor translation lives here and nowhere else: a host
 * that asks for `transparent` gets `force_rgba`, without ever knowing the field's name.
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

function collectItems(res: CompatImageResponse): CompatImageItem[] {
  const items: CompatImageItem[] = [];
  for (const item of res.data ?? []) if (item.b64_json || item.url) items.push(item);
  for (const item of res.output?.results ?? []) if (item.b64_json || item.url) items.push(item);
  return items;
}

/** The size a request without one draws at: 1024x1024, under the endpoint's 2,250,000-pixel 1K line. */
export const DEFAULT_SIZE = "1024x1024";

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
          `qwen: the answer carried no image — ` +
          `${answer.message ?? answer.output?.message ?? answer.code ?? "no data[] and no output.results[]"}`,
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
    await mkdir(outDir, { recursive: true });
    const stem = `${this.name}-${Date.now().toString(36)}`;

    const files: string[] = [];
    for (const [index, item] of items.entries()) {
      let bytes: Buffer;
      if (item.b64_json) {
        bytes = Buffer.from(item.b64_json, "base64");
      } else if (item.url) {
        bytes = await fetchBytes(item.url, { provider: this.name, timeoutMs: config.timeoutMs });
      } else {
        continue;
      }
      const file = path.join(outDir, `${stem}-${index + 1}${sniffExt(bytes)}`);
      await writeFile(file, bytes);
      files.push(file);
    }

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
