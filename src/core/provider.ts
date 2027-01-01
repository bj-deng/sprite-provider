import type { ImageGenerateRequest, ImageGenerateResult } from "./types.js";

/** How a provider can deliver transparency. */
export type TransparencySupport =
  /** The model returns a real RGBA PNG when asked (qwen `force_rgba`, doubao `background`). */
  | "native"
  /** The model cannot; the picture must be keyed out of a chroma background afterwards. */
  | "chroma"
  /** Not offered by this provider at all. */
  | "unsupported";

export interface ProviderCapabilities {
  transparent: TransparencySupport;
  imageToImage: boolean;
  seed: boolean;
  batch: boolean;
}

/**
 * The only thing a host may talk to. A host never calls a vendor API itself:
 * it resolves a provider here and calls `generate`.
 */
export interface ImageProvider {
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  generate(req: ImageGenerateRequest): Promise<ImageGenerateResult>;
}
