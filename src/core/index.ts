import { DoubaoProvider, type DoubaoProviderOptions } from "./providers/doubao.js";
import {
  OpenAICompatibleProvider,
  type OpenAICompatibleProviderOptions,
} from "./providers/openai-compatible.js";
import { QwenProvider, type QwenProviderOptions } from "./providers/qwen.js";
import { register } from "./registry.js";

export * from "./types.js";
export * from "./provider.js";
export * from "./errors.js";
export * from "./config.js";
export * as registry from "./registry.js";
export { clear, has, list, register, resolve, tryResolve } from "./registry.js";
export { QwenProvider } from "./providers/qwen.js";
export { DOUBAO_NAME, DoubaoProvider, checkDoubaoSize } from "./providers/doubao.js";
export {
  OPENAI_COMPATIBLE_NAME,
  OpenAICompatibleProvider,
  SERVER_DEFAULT_MODEL,
} from "./providers/openai-compatible.js";
export * from "./openai-shaped.js";
export * from "./settings.js";
export { probeModels } from "./probe.js";
export type { ProbeAnswer } from "./probe.js";
export * from "./sheet.js";
export * from "./directions.js";
export { encodeGif, gifDelayMs } from "./gif.js";
export { buildEngineAtlas, engineRowsFor, frameLabel } from "./engine.js";
export type { EngineAtlas, EngineAtlasInput, EngineRow } from "./engine.js";
export { buildSheetReport } from "./report.js";
export type { ReportDirection, ReportInput } from "./report.js";
export { generateSpriteSheet } from "./sheet-run.js";
export type {
  DirectionOutcome,
  SpriteSheetMeasurement,
  SpriteSheetRequest,
  SpriteSheetResult,
} from "./sheet-run.js";

export interface BootstrapOptions {
  /** Settings for the Qwen provider (a host's config panel fills these in). */
  qwen?: QwenProviderOptions;
  /** Settings for the Doubao Seedream provider (Ark key, endpoint, model). */
  doubao?: DoubaoProviderOptions;
  /** Settings for the generic OpenAI-compatible endpoint (endpoint, key, model, declarations). */
  openaiCompatible?: OpenAICompatibleProviderOptions;
  /**
   * Providers to register. Default: qwen, doubao and openai-compatible. Registering a provider does not
   * call it, and registering does not require a key: a key is read at generate time.
   */
  providers?: Array<"qwen" | "doubao" | "openai-compatible">;
}

/**
 * Register the providers this process may use. Hosts call this once at startup;
 * no key is required until something is actually generated.
 */
export function bootstrap(options: BootstrapOptions = {}): void {
  const wanted = options.providers ?? ["qwen", "doubao", "openai-compatible"];
  if (wanted.includes("qwen")) register(new QwenProvider(options.qwen));
  if (wanted.includes("doubao")) register(new DoubaoProvider(options.doubao));
  if (wanted.includes("openai-compatible")) {
    register(new OpenAICompatibleProvider(options.openaiCompatible));
  }
}
