import { ProviderError } from "./errors.js";

/**
 * Credentials and per-provider configuration, read from the environment or handed in
 * by a host.
 *
 * Rule: no API key is ever written in code. A key comes from a host's config panel or
 * from an environment variable, and a missing key is a loud error, never a silent fallback.
 */

/** Where a provider's settings came from, for a report or a log line. */
export interface ConfigSource {
  apiKey: "options" | "env" | "missing";
  baseUrl: "options" | "env" | "default";
  model: "options" | "env" | "default";
}

export interface QwenConfig {
  apiKey: string;
  /**
   * The compatible-mode root, without the verb. Beijing region by default.
   * A trailing `/images/generations` is tolerated and stripped.
   */
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  retries?: number;
  source: ConfigSource;
}

/** The documented Beijing-region endpoint root, from the task's spec. */
export const QWEN_DEFAULT_BASE_URL =
  "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1";
export const QWEN_DEFAULT_MODEL = "qwen-image-3.5";

export interface QwenConfigOverrides {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  retries?: number;
  /** Where to read the key from, when a host keeps it under another name. */
  apiKeyEnv?: string;
  baseUrlEnv?: string;
  modelEnv?: string;
  env?: NodeJS.ProcessEnv;
}

function pick(
  value: string | undefined,
  envValue: string | undefined,
  fallback: string | undefined,
): [string | undefined, "options" | "env" | "default"] {
  const clean = (v: string | undefined): string | undefined => {
    const t = v?.trim();
    return t ? t : undefined;
  };
  const fromOptions = clean(value);
  if (fromOptions) return [fromOptions, "options"];
  const fromEnv = clean(envValue);
  if (fromEnv) return [fromEnv, "env"];
  return [clean(fallback), "default"];
}

/** Read the Qwen provider settings. Throws `missing-credential` when there is no key. */
export function loadQwenConfig(overrides: QwenConfigOverrides = {}): QwenConfig {
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "DASHSCOPE_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "QWEN_IMAGE_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "QWEN_IMAGE_MODEL";

  const [apiKey, keyFrom] = pick(overrides.apiKey, env[apiKeyEnv], undefined);
  const [baseUrl, urlFrom] = pick(
    overrides.baseUrl,
    env[baseUrlEnv],
    QWEN_DEFAULT_BASE_URL,
  );
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], QWEN_DEFAULT_MODEL);

  if (!apiKey) {
    throw new ProviderError({
      provider: "qwen",
      code: "missing-credential",
      message:
        `qwen: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the ` +
        `provider options (a host's config panel does the same). Never hard-code it.`,
    });
  }
  if (!baseUrl) {
    throw new ProviderError({
      provider: "qwen",
      code: "bad-request",
      message: `qwen: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`,
    });
  }
  if (!model) {
    throw new ProviderError({
      provider: "qwen",
      code: "bad-request",
      message: `qwen: model is empty; set ${modelEnv} or pass model.`,
    });
  }

  return {
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/generations$/, ""),
    model,
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      // `pick` can only say "default" when it was given a fallback; a key never has one.
      apiKey: keyFrom === "default" ? "missing" : keyFrom,
      baseUrl: urlFrom,
      model: modelFrom,
    },
  };
}
