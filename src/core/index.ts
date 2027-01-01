import { QwenProvider, type QwenProviderOptions } from "./providers/qwen.js";
import { register } from "./registry.js";

export * from "./types.js";
export * from "./provider.js";
export * from "./errors.js";
export * from "./config.js";
export * as registry from "./registry.js";
export { clear, has, list, register, resolve, tryResolve } from "./registry.js";
export { QwenProvider } from "./providers/qwen.js";

export interface BootstrapOptions {
  /** Settings for the Qwen provider (a host's config panel fills these in). */
  qwen?: QwenProviderOptions;
  /**
   * Providers to register. Default: qwen. Registering a provider does not call it,
   * and registering does not require a key: a key is read at generate time.
   */
  providers?: Array<"qwen">;
}

/**
 * Register the providers this process may use. Hosts call this once at startup;
 * no key is required until something is actually generated.
 */
export function bootstrap(options: BootstrapOptions = {}): void {
  const wanted = options.providers ?? ["qwen"];
  if (wanted.includes("qwen")) register(new QwenProvider(options.qwen));
}
