/**
 * The unified request/response model every provider and every host speaks.
 *
 * Nothing in this file knows about a vendor: a provider translates these fields into
 * its own request body, and a host only ever fills them in.
 */

/** One image generation request, independent of provider. */
export interface ImageGenerateRequest {
  /** What to draw. Never carries provider-specific formatting instructions. */
  prompt: string;
  /** What to avoid. Providers that have no negative prompt fold it in; see each provider. */
  negativePrompt?: string;
  /** e.g. "1024x1024", "2K". Passed through; providers do the minimal conversion they need. */
  size?: string;
  /** How many images. Providers without batch support answer one and warn. */
  n?: number;
  seed?: number;
  /** Ask for a genuinely transparent PNG (alpha channel), not a keyed-out background. */
  transparent?: boolean;
  /** Local path, http(s) URL or data URL, for image-to-image. */
  referenceImage?: string;
  /** Override the provider's default model. */
  model?: string;
  /** "qwen" | "doubao" | "openai-compatible" */
  provider: string;
  /** Where to write the files. Defaults to `<cwd>/output`. Always resolved to absolute paths. */
  outputDir?: string;
  /**
   * Provider-specific leftovers, merged into the request body last.
   * Providers strip anything they know to be wrong (see QwenProvider on `consistent_edit`).
   */
  extra?: Record<string, unknown>;
}

/** What a provider hands back: files on disk, and what actually happened. */
export interface ImageGenerateResult {
  /** Absolute paths of the generated images, in request order. */
  files: string[];
  provider: string;
  /** The model that actually served the request (after defaulting/override). */
  model: string;
  /**
   * Whether the output really is transparent, according to the provider's declared
   * capability and the request. Callers that must have alpha verify it themselves
   * (scripts/verify-qwen.ts does, with sharp).
   */
  transparent: boolean;
  warnings?: string[];
}
