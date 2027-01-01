import path from "node:path";

import {
  loadDoubaoConfig,
  type DoubaoConfigOverrides,
} from "../config.js";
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

/**
 * Doubao Seedream on Volcengine Ark — the same OpenAI shape as Qwen, and deliberately not the same adapter.
 *
 * The two endpoints differ in exactly the places a shared "compatible" provider gets wrong:
 *
 *  - **Transparency**: Seedream's switch is `background: "transparent"` together with
 *    `output_format: "png"` (a transparent background is only honoured in a lossless format). `force_rgba`
 *    is Qwen's name and is never sent here; `background` is never sent to DashScope.
 *  - **Watermark**: Ark writes "AI 生成" into the corner by default, so `watermark: false` is always sent.
 *    A sprite carrying that stamp is a sprite that has to be drawn again.
 *  - **Size**: Seedream speaks tiers (`1K` / `1.5K` / `2K`) as well as pixels, and the tier is what it is
 *    sent — deriving pixels from a tier name would be a silent reshaping the report could not show.
 *
 * Field shapes come from the task's spec and the Ark documentation; `tests/gen/test_doubao_provider.py`
 * pins the same body on the Python side, and `npm run check:plumbing` pins this one. A live answer that
 * differs is a wrong fact here, corrected the first time a real key is used — this adapter has never been
 * run against the live endpoint (`ARK_API_KEY` was not available).
 */
export const DOUBAO_NAME = "doubao";

/** Seedream 5.5 takes up to ten references: one goes as a string, more as an array. */
export const MAX_REFS = 10;

/** The tiers the endpoint sizes itself, sent as they are written. */
export const SIZE_TIERS: ReadonlySet<string> = new Set(["1K", "1.5K", "2K"]);

/** Seedream 5.5's own limits on a pixel size: 1280x720 (921,600) to 2880x2880 (8,294,400), long side ≤16×short. */
export const SIZE_MIN_AREA = 921_600;
export const SIZE_MAX_AREA = 8_294_400;
export const SIZE_MAX_EDGE = 2880;
export const SIZE_MAX_ASPECT = 16;

/** The size a request without one draws at: 1024x1024, the aspect table's square. */
export const DEFAULT_SIZE = "1024x1024";

const SIZE_PATTERN = /^([0-9]+)\s*[x*]\s*([0-9]+)$/i;

/**
 * `size` as it is sent: a tier name unchanged, or `WIDTHxHEIGHT` inside the endpoint's limits.
 *
 * Throws `bad-request` rather than reshaping: a size the endpoint cannot draw is refused before the key is
 * read, and a size it can draw is never substituted behind the caller's back.
 */
export function checkDoubaoSize(size: string): string {
  const text = size.trim();
  if (SIZE_TIERS.has(text.toUpperCase())) return text.toUpperCase();
  const matched = SIZE_PATTERN.exec(text);
  if (matched === null) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is neither WIDTHxHEIGHT in pixels nor one of ${[...SIZE_TIERS].join(", ")}`,
    });
  }
  const width = Number(matched[1]);
  const height = Number(matched[2]);
  const area = width * height;
  if (area < SIZE_MIN_AREA) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is below Seedream's 921,600-pixel floor (1280x720)`,
    });
  }
  if (area > SIZE_MAX_AREA || width > SIZE_MAX_EDGE || height > SIZE_MAX_EDGE) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is over Seedream's 8,294,400-pixel ceiling (2880x2880)`,
    });
  }
  if (Math.max(width, height) > SIZE_MAX_ASPECT * Math.min(width, height)) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is wider than 16:1; Seedream takes a long side at most 16 times the short one`,
    });
  }
  return `${width}x${height}`;
}

export interface DoubaoProviderOptions extends DoubaoConfigOverrides {}

/**
 * The request body: Ark's own field names, validated offline wherever they can be.
 *
 * `n` is always 1 and `watermark` always false — the endpoint's default stamps the picture, and this layer
 * never asks for a batch it cannot verify one by one.
 */
function buildBody(
  req: ImageGenerateRequest,
  model: string,
  transparent: boolean,
  warnings: string[],
): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(req.extra ?? {}) };

  body["model"] = model;
  let prompt = req.prompt;
  if (transparent && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push(
      "doubao: added the transparent-background sentence (background alone does not remove one)",
    );
  }
  body["prompt"] = prompt;
  body["n"] = 1;
  body["size"] = checkDoubaoSize(req.size ?? DEFAULT_SIZE);
  // Ark writes "AI 生成" into the corner unless told otherwise.
  body["watermark"] = false;

  if (transparent) {
    // Seedream's own pair, not Qwen's `force_rgba`.
    body["background"] = "transparent";
    body["output_format"] = "png";
  }

  if (req.seed !== undefined) {
    warnings.push("doubao: seed not sent — this endpoint documents no seed field");
  }
  if (req.negativePrompt) {
    warnings.push(
      "doubao: negativePrompt not sent — this endpoint documents no negative prompt; say what to avoid in the prompt",
    );
  }
  return body;
}

export class DoubaoProvider implements ImageProvider {
  readonly name = DOUBAO_NAME;
  readonly capabilities: ProviderCapabilities = {
    transparent: "native",
    imageToImage: true,
    seed: false,
    // One picture per request: `n` is pinned to 1, so a caller asking for more is told, not served.
    batch: false,
  };

  private readonly options: DoubaoProviderOptions;

  constructor(options: DoubaoProviderOptions = {}) {
    this.options = options;
  }

  async generate(req: ImageGenerateRequest): Promise<ImageGenerateResult> {
    const warnings: string[] = [];
    const config = loadDoubaoConfig({
      ...this.options,
      ...(req.model === undefined ? {} : { model: req.model }),
    });

    if (req.n !== undefined && req.n > 1) {
      warnings.push(`doubao: asked for ${req.n} images, this endpoint draws one per request — one was requested`);
    }

    const body = buildBody(req, config.model, req.transparent === true, warnings);
    if (req.referenceImage) body["image"] = await toImageInput(req.referenceImage, this.name);

    const answer = await postJson<CompatImageResponse>(
      `${config.baseUrl}/images/generations`,
      body,
      {
        provider: this.name,
        headers: { authorization: `Bearer ${config.apiKey}` },
        timeoutMs: config.timeoutMs,
        retries: config.retries,
      },
    );

    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: `doubao: the answer carried no image — ${whyEmpty(answer)}`,
        detail: answer,
      });
    }

    const outDir = path.resolve(req.outputDir ?? path.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });
    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "doubao: every returned item was empty, nothing was written",
      });
    }

    return {
      files,
      provider: this.name,
      model: config.model,
      transparent: req.transparent === true,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}
