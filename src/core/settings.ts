/**
 * The settings a person edits in the harness, kept outside the cordis patch file.
 *
 * Why a second file rather than the patch: the patch is YAML the loader owns and rewrites, and the
 * plugin page has no form for a third-party bundle. A JSON file under `~/.dsh` is something the
 * plugin's own settings page can read and write, and it is re-read on every tool call — so saving in
 * the panel takes effect on the next call, without restarting the harness.
 *
 * Precedence, per field: defaults ← the loader's config (cordis patch) ← this file. A field this file
 * does not mention keeps whatever the patch said, so an existing install keeps working untouched.
 */
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { defaultCli, type CliSettings } from "./cli.js";
import {
  DOUBAO_DEFAULT_BASE_URL,
  DOUBAO_DEFAULT_MODEL,
  OPENAI_COMPAT_DEFAULT_BASE_URL,
  QWEN_DEFAULT_BASE_URL,
  QWEN_DEFAULT_MODEL,
} from "./config.js";
import { ACTION_POSES, type ActionName } from "./poses.js";
import type { FrameAlign } from "./sheet.js";
import { lookup } from "./userenv.js";

export const PROVIDER_NAMES = ["qwen", "doubao", "openai-compatible"] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/** The defaults `generate_sprite_sheet` falls back to when a call says nothing. */
export interface SheetSettings {
  frames: number;
  frameSize: number;
  action: ActionName | "";
  anchor: boolean;
  alphaFloor: number;
  defringe: boolean;
  align: FrameAlign;
  normalize: "height" | "none";
  /** Colour cap for the whole run. 0 keeps the model's gradients; 16–32 is what pixel art wants. */
  palette: number;
}

/** Everything the settings page can edit. */
export interface SpriteSettings {
  providers: ProviderName[];
  qwen: { apiKey: string; baseUrl: string; model: string };
  doubao: { apiKey: string; baseUrl: string; model: string };
  openaiCompatible: { apiKey: string; baseUrl: string; model: string };
  outputDir: string;
  timeoutMs: number;
  sheet: SheetSettings;
  /** The optional `sprite-gen` Python CLI: where it is, and how long it may take. */
  cli: CliSettings;
}

/** Where the keys came from, so the page can say "saved here" instead of lying about an empty box. */
export type KeySource = "file" | "patch" | "environment" | "none";

/**
 * What each provider falls back to for endpoint and model.
 *
 * The panel shows these as filled-in values rather than as placeholders: an empty box with grey text
 * inside reads as "nothing set", and a person who has never opened this page cannot tell whether the
 * plugin is going to call the documented endpoint or fail for lack of one. The same constants the
 * providers themselves use, so the page cannot drift from the call.
 */
export const PROVIDER_DEFAULTS: Record<ProviderName, { baseUrl: string; model: string }> = {
  qwen: { baseUrl: QWEN_DEFAULT_BASE_URL, model: QWEN_DEFAULT_MODEL },
  doubao: { baseUrl: DOUBAO_DEFAULT_BASE_URL, model: DOUBAO_DEFAULT_MODEL },
  // An OpenAI-shaped endpoint is whoever's server it is: the documented root is only a starting point,
  // and a model name is the server's choice, so there is no default worth filling into that box.
  "openai-compatible": { baseUrl: OPENAI_COMPAT_DEFAULT_BASE_URL, model: "" },
};

export function defaultSettings(): SpriteSettings {
  return {
    providers: ["qwen", "openai-compatible"],
    qwen: { apiKey: "", baseUrl: "", model: "" },
    doubao: { apiKey: "", baseUrl: "", model: "" },
    openaiCompatible: { apiKey: "", baseUrl: "", model: "" },
    outputDir: "",
    timeoutMs: 0,
    cli: defaultCli(),
    sheet: {
      frames: 8,
      frameSize: 128,
      // Empty: a call without an action stays free-form. Only an explicit choice in the panel scripts poses.
      action: "",
      anchor: false,
      alphaFloor: 16,
      defringe: false,
      align: "bottom-centroid",
      normalize: "height",
      // Off by default: a cap changes every pixel of every frame, so it is a choice, not a default.
      palette: 0,
    },
  };
}

/** `SPRITE_PROVIDER_CONFIG`, else `~/.dsh/sprite-provider.config.json`. */
export function settingsPath(): string {
  const declared = (process.env["SPRITE_PROVIDER_CONFIG"] ?? "").trim();
  if (declared) return path.resolve(declared);
  return path.join(homedir(), ".dsh", "sprite-provider.config.json");
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const candidate = text(value) as T;
  return allowed.includes(candidate) ? candidate : fallback;
}

/** Only the keys a caller actually sent: this is what makes a patch a patch. */
function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/**
 * Fold a loader config and a settings object into one answer, field by field.
 *
 * Both inputs are `unknown` on purpose: the loader hands over parsed YAML, the file is JSON, and a
 * hand-edited file must never crash a tool call.
 */
export function resolveSettings(loaderConfig?: unknown, stored?: unknown): SpriteSettings {
  const out = defaultSettings();
  const apply = (raw: unknown): void => {
    if (!raw || typeof raw !== "object") return;
    const src = raw as Record<string, unknown>;

    if (Array.isArray(src["providers"])) {
      const wanted = (src["providers"] as unknown[])
        .map((one) => text(one))
        .filter((one): one is ProviderName => (PROVIDER_NAMES as readonly string[]).includes(one));
      if (wanted.length > 0) out.providers = wanted;
    }
    // Both spellings are accepted: the patch's flat names and the file's nested ones.
    const qwen = (src["qwen"] ?? {}) as Record<string, unknown>;
    out.qwen.apiKey = present(qwen["apiKey"]) ? text(qwen["apiKey"]) : present(src["dashscopeApiKey"]) ? text(src["dashscopeApiKey"]) : out.qwen.apiKey;
    out.qwen.baseUrl = present(qwen["baseUrl"]) ? text(qwen["baseUrl"]) : present(src["dashscopeBaseUrl"]) ? text(src["dashscopeBaseUrl"]) : out.qwen.baseUrl;
    out.qwen.model = present(qwen["model"]) ? text(qwen["model"]) : present(src["qwenModel"]) ? text(src["qwenModel"]) : out.qwen.model;

    const doubao = (src["doubao"] ?? {}) as Record<string, unknown>;
    out.doubao.apiKey = present(doubao["apiKey"]) ? text(doubao["apiKey"]) : present(src["doubaoApiKey"]) ? text(src["doubaoApiKey"]) : out.doubao.apiKey;
    out.doubao.baseUrl = present(doubao["baseUrl"]) ? text(doubao["baseUrl"]) : present(src["doubaoBaseUrl"]) ? text(src["doubaoBaseUrl"]) : out.doubao.baseUrl;
    out.doubao.model = present(doubao["model"]) ? text(doubao["model"]) : present(src["doubaoModel"]) ? text(src["doubaoModel"]) : out.doubao.model;

    const compat = (src["openaiCompatible"] ?? {}) as Record<string, unknown>;
    out.openaiCompatible.apiKey = present(compat["apiKey"])
      ? text(compat["apiKey"])
      : present(src["openaiCompatibleApiKey"])
        ? text(src["openaiCompatibleApiKey"])
        : out.openaiCompatible.apiKey;
    out.openaiCompatible.baseUrl = present(compat["baseUrl"])
      ? text(compat["baseUrl"])
      : present(src["openaiCompatibleBaseUrl"])
        ? text(src["openaiCompatibleBaseUrl"])
        : out.openaiCompatible.baseUrl;
    out.openaiCompatible.model = present(compat["model"])
      ? text(compat["model"])
      : present(src["openaiCompatibleModel"])
        ? text(src["openaiCompatibleModel"])
        : out.openaiCompatible.model;

    if (present(src["outputDir"])) out.outputDir = text(src["outputDir"]);
    if (present(src["timeoutMs"])) out.timeoutMs = Math.max(0, num(src["timeoutMs"], out.timeoutMs));

    const cli = (src["cli"] ?? {}) as Record<string, unknown>;
    if (present(cli["command"])) out.cli.command = text(cli["command"]);
    if (present(cli["python"])) out.cli.python = text(cli["python"]);
    if (present(cli["root"])) out.cli.root = text(cli["root"]);
    if (present(cli["timeoutMs"])) out.cli.timeoutMs = Math.max(0, Math.round(num(cli["timeoutMs"], out.cli.timeoutMs)));

    const sheet = (src["sheet"] ?? {}) as Record<string, unknown>;
    if (present(sheet["frames"])) out.sheet.frames = Math.max(1, Math.round(num(sheet["frames"], out.sheet.frames)));
    if (present(sheet["frameSize"])) out.sheet.frameSize = Math.max(8, Math.round(num(sheet["frameSize"], out.sheet.frameSize)));
    if (present(sheet["action"])) {
      const action = text(sheet["action"]);
      out.sheet.action = action === "" ? "" : oneOf<ActionName>(action, Object.keys(ACTION_POSES) as ActionName[], out.sheet.action as ActionName);
    }
    if (present(sheet["anchor"])) out.sheet.anchor = bool(sheet["anchor"], out.sheet.anchor);
    if (present(sheet["alphaFloor"])) out.sheet.alphaFloor = Math.max(0, Math.round(num(sheet["alphaFloor"], out.sheet.alphaFloor)));
    if (present(sheet["defringe"])) out.sheet.defringe = bool(sheet["defringe"], out.sheet.defringe);
    if (present(sheet["align"])) {
      out.sheet.align = oneOf<FrameAlign>(sheet["align"], ["bottom-centroid", "bbox-center", "none"], out.sheet.align);
    }
    if (present(sheet["normalize"])) {
      out.sheet.normalize = oneOf<"height" | "none">(sheet["normalize"], ["height", "none"], out.sheet.normalize);
    }
    if (present(sheet["palette"])) {
      // 0 or 1 means "off" (a one-colour sheet is not a palette); above 256 the quantizer cannot follow.
      const wanted = Math.round(num(sheet["palette"], out.sheet.palette));
      out.sheet.palette = wanted < 2 ? 0 : Math.min(256, wanted);
    }
  };
  apply(loaderConfig);
  apply(stored);
  return out;
}

/** The settings file as written, or `{}` when it is missing or unreadable. */
export async function readStoredSettings(): Promise<unknown> {
  try {
    const body = await readFile(settingsPath(), "utf8");
    return JSON.parse(body) as unknown;
  } catch {
    return {};
  }
}

/** Defaults ← loader config ← the file on disk. */
export async function loadSettings(loaderConfig?: unknown): Promise<SpriteSettings> {
  return resolveSettings(loaderConfig, await readStoredSettings());
}

/** Deep-merge the patch onto the file and write it atomically, owner-only. */
export async function saveSettings(patch: unknown): Promise<SpriteSettings> {
  const current = (await readStoredSettings()) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...current };
  const merge = (target: Record<string, unknown>, source: Record<string, unknown>): void => {
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || value === null) continue;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const existing = (target[key] ?? {}) as Record<string, unknown>;
        const merged: Record<string, unknown> = { ...existing };
        merge(merged, value as Record<string, unknown>);
        target[key] = merged;
        continue;
      }
      target[key] = value;
    }
  };
  merge(next, (patch ?? {}) as Record<string, unknown>);

  const file = settingsPath();
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  try {
    await chmod(temp, 0o600);
  } catch {
    // Windows has no mode bits worth failing a save over.
  }
  await rename(temp, file);
  return resolveSettings(undefined, next);
}

/** `qwen-i…wxyz`: six leading and four trailing characters, enough to recognise a key, never enough to use one. */
export function maskKey(key: string): string {
  const trimmed = (key ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

/**
 * The part of the settings that decides which providers exist and how they authenticate.
 *
 * Saving a frame count must not cost a plugin reload; saving a key must. This is the line between the
 * two: everything else on the page is read at call time and needs no re-registration.
 */
export function providerFingerprint(settings: SpriteSettings): string {
  return JSON.stringify([
    settings.providers,
    settings.qwen,
    settings.doubao,
    settings.openaiCompatible,
    settings.outputDir,
    settings.timeoutMs,
  ]);
}

/** The key a raw settings object (the file, or the loader config) names for one provider. */
function rawKey(raw: unknown, provider: ProviderName): string {
  if (!raw || typeof raw !== "object") return "";
  const src = raw as Record<string, unknown>;
  const block = (src[provider === "openai-compatible" ? "openaiCompatible" : provider] ?? {}) as Record<string, unknown>;
  if (present(block["apiKey"])) return text(block["apiKey"]);
  const flat = provider === "qwen" ? "dashscopeApiKey" : provider === "doubao" ? "doubaoApiKey" : "openaiCompatibleApiKey";
  return text(src[flat]);
}

/**
 * Where a provider's key would come from, in the order the provider itself looks.
 *
 * The distinction matters on the page: "saved on this page" and "written in the profile's YAML" look
 * identical in a mask, and a person who thinks they cleared a key in the panel should not be told the
 * panel holds one when the patch does.
 */
export function keySource(settings: SpriteSettings, stored: unknown, provider: ProviderName): KeySource {
  if (rawKey(stored, provider)) return "file";
  const inline =
    provider === "qwen" ? settings.qwen.apiKey : provider === "doubao" ? settings.doubao.apiKey : settings.openaiCompatible.apiKey;
  if (inline) return "patch";
  const envName = provider === "qwen" ? "DASHSCOPE_API_KEY" : provider === "doubao" ? "ARK_API_KEY" : "OPENAI_COMPAT_API_KEY";
  return lookup(envName).from === "none" ? "none" : "environment";
}

/**
 * The key a call would actually use, from the first place that has one.
 *
 * The page needs this to answer "is something filled in?" at a glance. Before, a key kept only in the
 * environment variable left the box empty, so an install that worked looked like an install with no
 * credentials. Only the mask leaves this function, never the key.
 */
function effectiveKey(settings: SpriteSettings, stored: unknown, provider: ProviderName): string {
  const fromFile = rawKey(stored, provider);
  if (fromFile) return fromFile;
  const inline =
    provider === "qwen" ? settings.qwen.apiKey : provider === "doubao" ? settings.doubao.apiKey : settings.openaiCompatible.apiKey;
  if (inline) return inline;
  const envName = provider === "qwen" ? "DASHSCOPE_API_KEY" : provider === "doubao" ? "ARK_API_KEY" : "OPENAI_COMPAT_API_KEY";
  return lookup(envName).value;
}

/** One provider as the page sees it: masked key plus what the endpoint and model resolve to. */
export interface PublicProviderSettings {
  /** The effective key, masked (`qwen-i…wxyz`). Empty when there is no key at all. */
  apiKey: string;
  /** True when the mask is what a call would use, false when the box is genuinely empty. */
  apiKeySet: boolean;
  /** Where that key lives: the settings file, the profile's YAML, the environment, or nowhere. */
  apiKeySource: KeySource;
  /** The endpoint in effect: what was stored, else the provider's documented default. */
  baseUrl: string;
  /** The model in effect: what was stored, else the provider's default. */
  model: string;
  /** What the endpoint would be with nothing stored, so the page can mark an untouched box. */
  baseUrlDefault: string;
  /** What the model would be with nothing stored (empty when the server chooses). */
  modelDefault: string;
  /** True when nothing is stored and the default above is only what a call would fall back to. */
  baseUrlInherited: boolean;
  /** True when nothing is stored and the default above is only what a call would fall back to. */
  modelInherited: boolean;
}

/** What the settings page is allowed to see: every key masked, plus where each came from. */
export interface PublicSettings {
  providers: ProviderName[];
  qwen: PublicProviderSettings;
  doubao: PublicProviderSettings;
  openaiCompatible: PublicProviderSettings;
  outputDir: string;
  timeoutMs: number;
  sheet: SheetSettings;
  cli: CliSettings;
  keySource: Record<ProviderName, KeySource>;
  path: string;
}

/** One provider's public view. The defaults are filled in so a box never reads as empty by accident. */
function publicProvider(
  settings: SpriteSettings,
  stored: unknown,
  provider: ProviderName,
  slot: { apiKey: string; baseUrl: string; model: string },
): PublicProviderSettings {
  const fallback = PROVIDER_DEFAULTS[provider];
  const key = effectiveKey(settings, stored, provider);
  return {
    apiKey: maskKey(key),
    apiKeySet: key !== "",
    apiKeySource: keySource(settings, stored, provider),
    baseUrl: slot.baseUrl || fallback.baseUrl,
    model: slot.model || fallback.model,
    baseUrlDefault: fallback.baseUrl,
    modelDefault: fallback.model,
    baseUrlInherited: slot.baseUrl === "",
    modelInherited: slot.model === "",
  };
}

export function publicSettings(settings: SpriteSettings, stored?: unknown): PublicSettings {
  return {
    providers: [...settings.providers],
    qwen: publicProvider(settings, stored, "qwen", settings.qwen),
    doubao: publicProvider(settings, stored, "doubao", settings.doubao),
    openaiCompatible: publicProvider(settings, stored, "openai-compatible", settings.openaiCompatible),
    outputDir: settings.outputDir,
    timeoutMs: settings.timeoutMs,
    sheet: { ...settings.sheet },
    cli: { ...settings.cli },
    keySource: {
      qwen: keySource(settings, stored, "qwen"),
      doubao: keySource(settings, stored, "doubao"),
      "openai-compatible": keySource(settings, stored, "openai-compatible"),
    },
    path: settingsPath(),
  };
}
