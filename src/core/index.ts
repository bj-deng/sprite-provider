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
export {
  OPENAI_COMPATIBLE_NAME,
  OpenAICompatibleProvider,
  SERVER_DEFAULT_MODEL,
} from "./providers/openai-compatible.js";
export * from "./openai-shaped.js";

export interface BootstrapOptions {
  /** Settings for the Qwen provider (a host's config panel fills these in). */
  qwen?: QwenProviderOptions;
  /** Settings for the generic OpenAI-compatible endpoint (endpoint, key, model, declarations). */
  openaiCompatible?: OpenAICompatibleProviderOptions;
  /**
   * Providers to register. Default: qwen and openai-compatible. Registering a provider does not
   * call it, and registering does not require a key: a key is read at generate time.
   */
  providers?: Array<"qwen" | "openai-compatible">;
}

/**
 * Register the providers this process may use. Hosts call this once at startup;
 * no key is required until something is actually generated.
 */
export function bootstrap(options: BootstrapOptions = {}): void {
  const wanted = options.providers ?? ["qwen", "openai-compatible"];
  if (wanted.includes("qwen")) register(new QwenProvider(options.qwen));
  if (wanted.includes("openai-compatible")) {
    register(new OpenAICompatibleProvider(options.openaiCompatible));
  }
}
