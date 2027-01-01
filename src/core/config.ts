import { ProviderError } from "./errors.js";
import { valueOf } from "./userenv.js";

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

/**
 * The key an environment variable holds, snapshot first and the user environment second.
 *
 * A caller that hands in its own `env` gets a closed world: it is not reading this machine, so the
 * registry behind it must stay out of the answer.
 */
function keyFromEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const snapshot = (env[name] ?? "").trim();
  if (snapshot) return snapshot;
  if (env !== process.env) return undefined;
  return valueOf(name) || undefined;
}

/** Read the Qwen provider settings. Throws `missing-credential` when there is no key. */
export function loadQwenConfig(overrides: QwenConfigOverrides = {}): QwenConfig {
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "DASHSCOPE_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "QWEN_IMAGE_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "QWEN_IMAGE_MODEL";

  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), undefined);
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

/* ---------------------------------------------------------------------------------------------
 * A generic OpenAI-shaped endpoint: OpenAI itself, or any server that speaks its Images API
 * (a local Stable Diffusion shim, vLLM, LM Studio, a company gateway).
 *
 * Its spec: endpoint, key and model all come from configuration, and its transparency switch is
 * `background: "transparent"`. What it must NOT do is inherit an assumption from one vendor: a
 * compatible server may ignore `background`, refuse `size`, or take no key at all. So each of those
 * is a declaration the host makes — `transparent`, `editMode`, `sendSeed`, `allowNoKey` — and the
 * provider measures the answer instead of trusting the declaration (see openai-compatible.ts).
 * ------------------------------------------------------------------------------------------- */

/** How this endpoint can deliver transparency, as its host declares it. */
export type CompatTransparency = "native" | "chroma" | "unsupported";

/** Where a reference image goes: `inline` in `image` on the generation endpoint, or as a `/images/edits` part. */
export type CompatEditMode = "inline" | "multipart";

export interface OpenAICompatibleConfig {
  /** The key, or undefined when the endpoint takes none and `allowNoKey` is on. */
  apiKey?: string;
  /** The API root without the verb; a trailing `/images/generations` is tolerated and stripped. */
  baseUrl: string;
  /** The model, or undefined: the body then carries no `model` and the server picks its own. */
  model?: string;
  transparent: CompatTransparency;
  editMode: CompatEditMode;
  /** Whether `seed` may be sent. Off by default: most compatible servers ignore it, and a silently ignored knob
   *  is worse than an absent one. */
  sendSeed: boolean;
  /** Sent as `output_format` when set (a strict gpt-image endpoint needs `png` beside a transparent background). */
  outputFormat?: string;
  timeoutMs?: number;
  retries?: number;
  source: {
    apiKey: "options" | "env" | "anonymous";
    baseUrl: "options" | "env" | "default";
    model: "options" | "env" | "none";
  };
}

/** The Images API root. Override it with the endpoint variable; it is only the default for OpenAI itself. */
export const OPENAI_COMPAT_DEFAULT_BASE_URL = "https://api.openai.com/v1";

export interface OpenAICompatibleConfigOverrides {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  transparent?: CompatTransparency | string;
  editMode?: CompatEditMode | string;
  sendSeed?: boolean;
  outputFormat?: string;
  /** Let an endpoint that needs no key run without one. Off by default: a missing key stays a loud error. */
  allowNoKey?: boolean;
  timeoutMs?: number;
  retries?: number;
  apiKeyEnv?: string;
  baseUrlEnv?: string;
  modelEnv?: string;
  env?: NodeJS.ProcessEnv;
}

const COMPAT_TRANSPARENCY: ReadonlySet<string> = new Set(["native", "chroma", "unsupported"]);
const COMPAT_EDIT_MODES: ReadonlySet<string> = new Set(["inline", "multipart"]);

function truthy(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test((value ?? "").trim());
}

/** Read one of the compatibility declarations, naming the variable when the value is not one of its choices. */
function choice<T extends string>(
  value: string | undefined,
  allowed: ReadonlySet<string>,
  variable: string,
  provider: string,
  fallback: T,
): T {
  const text = (value ?? "").trim().toLowerCase();
  if (!text) return fallback;
  if (!allowed.has(text)) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: ${variable}=${value} is not one of ${[...allowed].join(" / ")}`,
    });
  }
  return text as T;
}

/**
 * Read the settings of an OpenAI-shaped endpoint. Throws `missing-credential` when there is no key and the
 * endpoint was not declared keyless.
 *
 * A model is optional here, unlike the vendors: `model: undefined` means the body carries no `model` at all
 * and the server answers with its own default, which is the only honest request for a server whose models
 * this layer has never heard of.
 */
export function loadOpenAICompatibleConfig(
  overrides: OpenAICompatibleConfigOverrides = {},
): OpenAICompatibleConfig {
  const provider = "openai-compatible";
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "OPENAI_COMPAT_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "OPENAI_COMPAT_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "OPENAI_COMPAT_MODEL";

  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), undefined);
  const [baseUrl, urlFrom] = pick(overrides.baseUrl, env[baseUrlEnv], OPENAI_COMPAT_DEFAULT_BASE_URL);
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], undefined);
  const allowNoKey = overrides.allowNoKey ?? truthy(env["OPENAI_COMPAT_ALLOW_NO_KEY"]);

  if (!apiKey && !allowNoKey) {
    throw new ProviderError({
      provider,
      code: "missing-credential",
      message:
        `${provider}: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the provider ` +
        `options. For an endpoint that needs no key (a local server), set OPENAI_COMPAT_ALLOW_NO_KEY=1 ` +
        `or pass allowNoKey: true — never hard-code a key.`,
    });
  }
  if (!baseUrl) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`,
    });
  }

  return {
    ...(apiKey === undefined ? {} : { apiKey }),
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/(generations|edits)$/, ""),
    ...(model === undefined ? {} : { model }),
    transparent: choice(overrides.transparent ?? env["OPENAI_COMPAT_TRANSPARENT"], COMPAT_TRANSPARENCY,
      "OPENAI_COMPAT_TRANSPARENT", provider, "native"),
    editMode: choice(overrides.editMode ?? env["OPENAI_COMPAT_EDIT_MODE"], COMPAT_EDIT_MODES,
      "OPENAI_COMPAT_EDIT_MODE", provider, "inline"),
    sendSeed: overrides.sendSeed ?? truthy(env["OPENAI_COMPAT_SEND_SEED"]),
    ...(overrides.outputFormat ?? env["OPENAI_COMPAT_OUTPUT_FORMAT"]
      ? { outputFormat: (overrides.outputFormat ?? env["OPENAI_COMPAT_OUTPUT_FORMAT"])?.trim() }
      : {}),
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      apiKey: apiKey ? (keyFrom === "default" ? "options" : keyFrom) : "anonymous",
      baseUrl: urlFrom,
      model: model === undefined ? "none" : modelFrom === "default" ? "none" : modelFrom,
    },
  };
}

/**
 * The capability declaration alone, read without a key: what a host shows in a picker before anything runs.
 *
 * Registration must never require a credential, so this reads only the three declarations and treats a bad
 * value as a `generate`-time error rather than throwing here.
 */
export function openAICompatibleCapabilities(
  overrides: OpenAICompatibleConfigOverrides = {},
): { transparent: CompatTransparency; editMode: CompatEditMode; sendSeed: boolean } {
  const env = overrides.env ?? process.env;
  const transparent = (overrides.transparent ?? env["OPENAI_COMPAT_TRANSPARENT"] ?? "").trim().toLowerCase();
  const editMode = (overrides.editMode ?? env["OPENAI_COMPAT_EDIT_MODE"] ?? "").trim().toLowerCase();
  return {
    transparent: (COMPAT_TRANSPARENCY.has(transparent) ? transparent : "native") as CompatTransparency,
    editMode: (COMPAT_EDIT_MODES.has(editMode) ? editMode : "inline") as CompatEditMode,
    sendSeed: overrides.sendSeed ?? truthy(env["OPENAI_COMPAT_SEND_SEED"]),
  };
}

/* ---------------------------------------------------------------------------------------------
 * Doubao Seedream on Volcengine Ark.
 *
 * Same OpenAI shape as Qwen, opposite assumptions: this endpoint's transparency switch is
 * `background: "transparent"` together with `output_format: "png"` (never `force_rgba`), it prints a
 * "AI generated" watermark unless told not to, and its `size` speaks tiers as well as pixels.
 * ------------------------------------------------------------------------------------------- */

export interface DoubaoConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  retries?: number;
  source: ConfigSource;
}

/** The Beijing region's Ark root, from the task's spec. */
export const DOUBAO_DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
export const DOUBAO_DEFAULT_MODEL = "doubao-seedream-5-5-261028";

export interface DoubaoConfigOverrides {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  retries?: number;
  apiKeyEnv?: string;
  baseUrlEnv?: string;
  modelEnv?: string;
  env?: NodeJS.ProcessEnv;
}

/** Read the Doubao provider settings. Throws `missing-credential` when there is no key. */
export function loadDoubaoConfig(overrides: DoubaoConfigOverrides = {}): DoubaoConfig {
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "ARK_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "DOUBAO_IMAGE_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "DOUBAO_IMAGE_MODEL";

  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), undefined);
  const [baseUrl, urlFrom] = pick(overrides.baseUrl, env[baseUrlEnv], DOUBAO_DEFAULT_BASE_URL);
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], DOUBAO_DEFAULT_MODEL);

  if (!baseUrl) {
    throw new ProviderError({
      provider: "doubao",
      code: "bad-request",
      message: `doubao: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`,
    });
  }
  if (!apiKey) {
    throw new ProviderError({
      provider: "doubao",
      code: "missing-credential",
      message:
        `doubao: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the provider options ` +
        `(a host's config panel does the same). The key, the model and ${baseUrlEnv} must belong to the same region. ` +
        `Never hard-code it.`,
    });
  }
  if (!model) {
    throw new ProviderError({
      provider: "doubao",
      code: "bad-request",
      message: `doubao: model is empty; set ${modelEnv} or pass model.`,
    });
  }

  return {
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/generations$/, ""),
    model,
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      apiKey: keyFrom === "default" ? "missing" : keyFrom,
      baseUrl: urlFrom,
      model: modelFrom,
    },
  };
}
