/**
 * UniImage in the DeepSeek Harness: `generate_image` as a DSH tool.
 *
 * This file is a *host*, so it does exactly two things: it reads the credentials a DSH config gives it,
 * and it registers tools that call `src/core`. It never builds a vendor request and never calls `fetch` —
 * everything about endpoints, field names, sizes and transparency lives in the providers behind
 * `ctx.tools` → `core/registry`.
 *
 * Load it as a cordis plugin (`name` / `inject` / `Config` / `apply` are also exported as a default
 * object, so `ctx.plugin(dshSpriteProvider)` works too):
 *
 * ```yaml
 * - name: dsh-sprite-provider
 *   config:
 *     providers: [qwen, doubao, openai-compatible]
 *     dashscopeApiKey: !!js process.env.DASHSCOPE_API_KEY   # or leave empty and set the variable
 *     doubaoApiKey: !!js process.env.ARK_API_KEY
 *     openaiCompatibleBaseUrl: http://127.0.0.1:7861/v1
 *     openaiCompatibleApiKey: local
 * ```
 *
 * Credentials: a config field wins, and an empty one falls back to the vendor's own environment variable
 * (`DASHSCOPE_API_KEY`, `ARK_API_KEY`, `OPENAI_COMPAT_API_KEY`). No key is ever written in this file, and a
 * missing one is the provider's loud `missing-credential`, per call, never a silent fallback.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Schema from "@deepseek-ai/schemastery";

import { ProviderError } from "../../core/errors.js";
import { loadOpenAICompatibleConfig, loadQwenConfig } from "../../core/config.js";
import { probeModels } from "../../core/probe.js";
import { lookup } from "../../core/userenv.js";
import { bootstrap } from "../../core/index.js";
import { defineTool, type ToolDefinition, type ToolExec } from "../../core/tool-def.js";
import { ACTION_POSES, type ActionName } from "../../core/poses.js";
import { generateSpriteSheet } from "../../core/sheet-run.js";
import {
  CLI_PROVIDERS,
  CLI_VERBS,
  CliError,
  PROVIDER_VERBS,
  checkVerbArgs,
  locateCli,
  measureAlphaPng,
  providerArg,
  runSpriteGen,
  snapshotDir,
  type CliVerb,
} from "../../core/cli.js";

/** The actions a sheet's poses can be scripted from. Named once, so the hint and the schema cannot drift. */
export const ACTION_NAMES = Object.keys(ACTION_POSES) as ActionName[];

/**
 * The two host services this plugin touches, declared here rather than imported.
 *
 * A plugin that imports `@deepseek-ai/cordis` for this type only would still need the package at build
 * time, and the harness's own packages are not installable into a profile — so the slice it actually uses
 * is spelled out instead. It is a structural subset: anything wider still works, nothing narrower does.
 */
export interface Context {
  tools: { register(definition: ToolDefinition): () => void };
  effect(execute: () => () => void): () => void;
  /**
   * Optional: the harness's service registry. `connection` is what carries the settings page's
   * routes; a host without it still gets the tools, only without a page.
   */
  get?(name: string): unknown;
  inject?(deps: string[], callback: () => void): void;
}
import { list, resolve } from "../../core/registry.js";
import {
  keySource,
  loadSettings,
  publicSettings,
  providerFingerprint,
  readStoredSettings,
  resolveSettings,
  saveSettings,
  type ProviderName as SettingsProvider,
  type SpriteSettings,
} from "../../core/settings.js";

/** The providers this build ships. Named once, so a config choice and a registry name cannot drift. */
export const PROVIDER_NAMES = ["qwen", "doubao", "openai-compatible"] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface Config {
  /** Which providers to register. All three by default; registering never needs a key. */
  providers: ProviderName[];
  /** DashScope key for `qwen`. Empty: `DASHSCOPE_API_KEY` is read instead. */
  dashscopeApiKey: string;
  /** Qwen endpoint root. Empty: the provider's own default (Beijing compatible mode). */
  qwenBaseUrl: string;
  /** Qwen image model. Empty: the provider's own default (`qwen-image-3.5`). */
  qwenModel: string;
  /** Volcengine Ark key for `doubao`. Empty: `ARK_API_KEY` is read instead. */
  doubaoApiKey: string;
  /** The OpenAI-compatible endpoint's root, e.g. `http://127.0.0.1:7861/v1`. */
  openaiCompatibleBaseUrl: string;
  /** Its key. Empty: `OPENAI_COMPAT_API_KEY` is read instead. */
  openaiCompatibleApiKey: string;
  /** Its model. Empty: the request carries no `model` and the server picks. */
  openaiCompatibleModel: string;
  /** Where files are written. Empty: `<cwd>/output`. */
  outputDir: string;
  /** Per-request timeout in milliseconds; 0 keeps the provider's own default. */
  timeoutMs: number;
}

export const Config: Schema<Config> = Schema.object({
  providers: Schema.array(Schema.union([...PROVIDER_NAMES]))
    .default([...PROVIDER_NAMES])
    .description("Providers to register: qwen, doubao, openai-compatible."),
  dashscopeApiKey: Schema.string()
    .role("secret")
    .default("")
    .description("DashScope API key for qwen. Empty reads DASHSCOPE_API_KEY from the environment."),
  qwenBaseUrl: Schema.string()
    .default("")
    .description("Qwen endpoint root. Empty keeps the provider's default (Beijing compatible mode)."),
  qwenModel: Schema.string()
    .default("")
    .description("Qwen image model. Empty keeps the provider's default (qwen-image-3.5)."),
  doubaoApiKey: Schema.string()
    .role("secret")
    .default("")
    .description("Volcengine Ark API key for doubao. Empty reads ARK_API_KEY."),
  openaiCompatibleBaseUrl: Schema.string()
    .default("")
    .description("Root of an OpenAI-compatible endpoint, e.g. http://127.0.0.1:7861/v1."),
  openaiCompatibleApiKey: Schema.string()
    .role("secret")
    .default("")
    .description("Key for the OpenAI-compatible endpoint. Empty reads OPENAI_COMPAT_API_KEY."),
  openaiCompatibleModel: Schema.string()
    .default("")
    .description("Model for the OpenAI-compatible endpoint. Empty lets the server choose."),
  outputDir: Schema.string().default("").description("Where generated images are written."),
  timeoutMs: Schema.number()
    .min(0)
    .default(0)
    .description("Per-request timeout in milliseconds; 0 keeps the provider default."),
});

/** This file's own directory. The CLI's search starts here, so a packaged plugin finds its own checkout. */
const HERE = path.dirname(fileURLToPath(import.meta.url));

export const name = "dsh-sprite-provider";
/** `ctx.tools` must exist before the tools can be registered. */
export const inject = ["tools"];

/** An empty config field means "read the environment", never "use an empty key". */
function orUndefined(value: string): string | undefined {
  const text = (value ?? "").trim();
  return text ? text : undefined;
}

/** A provider failure as one line a model can act on, without a stack trace or a vendor body dump. */
function describe(err: unknown): string {
  if (err instanceof ProviderError) {
    const status = err.status === undefined ? "" : ` (HTTP ${err.status})`;
    return `${err.code}${status}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Register the providers a config asks for.
 *
 * Exported because a host other than DSH (a CLI shim, a test) wants the same mapping from config to
 * `bootstrap` options without importing the tool definitions.
 */
export function registerSettings(settings: SpriteSettings): void {
  const wanted: SettingsProvider[] = settings.providers.length > 0 ? settings.providers : [...PROVIDER_NAMES];
  const timeoutMs = settings.timeoutMs > 0 ? settings.timeoutMs : undefined;
  bootstrap({
    providers: wanted,
    qwen: {
      apiKey: orUndefined(settings.qwen.apiKey),
      baseUrl: orUndefined(settings.qwen.baseUrl),
      model: orUndefined(settings.qwen.model),
      timeoutMs,
    },
    doubao: {
      apiKey: orUndefined(settings.doubao.apiKey),
      baseUrl: orUndefined(settings.doubao.baseUrl),
      model: orUndefined(settings.doubao.model),
      timeoutMs,
    },
    openaiCompatible: {
      apiKey: orUndefined(settings.openaiCompatible.apiKey),
      baseUrl: orUndefined(settings.openaiCompatible.baseUrl),
      model: orUndefined(settings.openaiCompatible.model),
      timeoutMs,
    },
  });
}

/** The same mapping, straight from a loader config: what a host calls once at startup. */
export function registerProviders(config: Partial<Config>): void {
  registerSettings(resolveSettings(config));
}

/** The directory a tool call writes into: the call's own, else the plugin's, else `<cwd>/output`. */
function outputDirFor(call: string | undefined, settings: SpriteSettings): string | undefined {
  return orUndefined(call ?? "") ?? orUndefined(settings.outputDir ?? "");
}

/**
 * The sheet defaults the settings page owns: a call that says nothing gets the person's choice.
 *
 * `action` is the one field that changes behaviour rather than a number, so an empty setting means
 * "no pose script" and only an explicit choice here overrides the tool's free-form default.
 */
function sheetDefaults(args: SheetArgs, settings: SpriteSettings): {
  frames: number;
  frameSize: number;
  alphaFloor: number;
  defringe: boolean;
  align: "bottom-centroid" | "bbox-center" | "none";
  normalize: "height" | "none";
  anchor: boolean;
  palette: number;
  action?: ActionName;
} {
  return {
    frames: args.frames ?? settings.sheet.frames,
    frameSize: args.frameSize ?? settings.sheet.frameSize,
    alphaFloor: args.alphaFloor ?? settings.sheet.alphaFloor,
    defringe: args.defringe ?? settings.sheet.defringe,
    align: args.align ?? settings.sheet.align,
    normalize: args.normalize ?? settings.sheet.normalize,
    anchor: args.anchor ?? settings.sheet.anchor,
    palette: args.palette ?? settings.sheet.palette,
    ...(args.action !== undefined
      ? { action: args.action }
      : (settings.sheet.action as ActionName | "") !== ""
        ? { action: settings.sheet.action as ActionName }
        : {}),
  };
}

/** What the model passes to `generate_image`. */
interface GenerateArgs {
  prompt: string;
  provider: ProviderName;
  transparent?: boolean;
  size?: string;
  model?: string;
  referenceImage?: string;
  outputDir?: string;
}

/** The canonical value every provider call collapses to — the same fields whatever the vendor. */
interface GeneratedImage {
  files: string[];
  provider: string;
  model: string;
  transparent: boolean;
  warnings: string[];
}

/** What the model passes to `generate_sprite_sheet`. */
interface SheetArgs {
  prompt: string;
  provider: ProviderName;
  frames?: number;
  layout?: "grid" | "strip";
  cols?: number;
  rows?: number;
  frameSize?: number;
  margin?: number;
  align?: "bottom-centroid" | "bbox-center" | "none";
  action?: ActionName;
  poses?: string[];
  anchor?: boolean;
  normalize?: "height" | "none";
  alphaFloor?: number;
  defringe?: boolean;
  size?: string;
  model?: string;
  referenceImage?: string;
  outputDir?: string;
  name?: string;
  contact?: boolean;
  directions?: string[];
  mirrorRight?: boolean;
  fps?: number;
  gif?: boolean;
  report?: boolean;
  engineJson?: boolean;
  harmonize?: boolean;
  repairOutliers?: boolean;
  palette?: number;
}

/** The canonical value `generate_sprite_sheet` answers: files, plus what was measured about them. */
interface SheetValue {
  files: string[];
  sheet: string;
  frames: string[];
  atlas: string;
  atlasJson: string;
  frameSize: number;
  provider: string;
  model: string;
  grid: { cols: number; rows: number; frames: number };
  cellsWithArt: number;
  /** Each frame's bottom ink row: one distinct value means one ground line. */
  bottoms: number[];
  /** Frame-to-frame silhouette overlap, written as "0.33 worst, 0.60 mean". */
  overlap: string;
  emptyCells: number[];
  clippedCells: number[];
  scale: number;
  baselineSpread: number;
  veilFraction: number;
  /** One entry per facing drawn (or `single`): what each one measured, and its preview. */
  directions: Array<{ direction: string; label: string; mirrored: boolean; frames: string[]; gif: string | null; closure: number }>;
  gifs: string[];
  /** Set when every facing was normalized onto one ink height. */
  batch: string;
  /** Set when the run was mapped onto one palette, written as "24 colours for 32 frames, ...". */
  palette: string;
  /** Frames that did not measure like their own facing, written as "walk_3(narrow)". */
  outlierFrames: string[];
  report: string;
  engineJson: string;
  /** Billed generation calls this sheet cost. */
  calls: number;
  warnings: string[];
}

/** What the model passes to `sprite_gen_cli`. */
interface CliArgs {
  verb: CliVerb;
  args?: string[];
  out?: string;
  timeoutMs?: number;
}

/** What `sprite_gen_cli` answers: the CLI's own result, plus what appeared and whether it has alpha. */
interface CliValue {
  verb: string;
  command: string;
  cwd: string;
  exitCode: number;
  files: string[];
  out: string;
  transparent: boolean;
  alphaRatio: string;
  stdout: string;
  stderr: string;
  durationMs: number;
}

/** One row of `list_image_providers`: a registry provider's declared capabilities. */
interface ProviderCapability {
  name: string;
  transparent: string;
  imageToImage: boolean;
  seed: boolean;
  batch: boolean;
}

/** One route, as the harness's `connection.fetch` registry takes it. */
interface SettingsRoute {
  path: string;
  methods: string[];
  requestBody: "buffered";
  fetch: (request: { method?: string; json(): Promise<unknown> }) => Promise<unknown>;
}

/** The variable each provider falls back to, named the way the page names it. */
const KEY_ENV_NAME: Record<ProviderName, string> = {
  qwen: "DASHSCOPE_API_KEY",
  doubao: "ARK_API_KEY",
  "openai-compatible": "OPENAI_COMPAT_API_KEY",
};

/**
 * Half of "测试连接": is there a key at all, and where did it come from.
 *
 * The button exists to answer one question — would a call work — and a call needs a key. So the answer
 * leads with the key: read from this page, from the profile, or from the variable (which on Windows is
 * read live, so a variable set a second ago counts). Only then does it go on to say whether the
 * endpoint answered.
 */
function keyNote(settings: SpriteSettings, stored: unknown, provider: ProviderName): { found: boolean; note: string } {
  const source = keySource(settings, stored, provider);
  const env = KEY_ENV_NAME[provider];
  if (source === "file") return { found: true, note: "Key 已读到（设置文件里填的）" };
  if (source === "patch") return { found: true, note: "Key 已读到（profile 的配置里）" };
  if (source === "environment") return { found: true, note: `Key 已读到（环境变量 ${env}）` };
  // Nothing anywhere: say so, and say why the user environment could not be read if that is the reason.
  const looked = lookup(env);
  const why = looked.error ? `（读不到用户环境：${looked.error}）` : "";
  return { found: false, note: `读不到 Key：设置页没填、profile 没配、环境变量 ${env} 也没有${why}` };
}

/**
 * The routes the settings page talks to: read the settings, save a patch of them, and ask a provider
 * whether its endpoint and key answer at all.
 *
 * The reachability test is a `GET /models`, never a generation: a page that costs money to open is a
 * page you stop opening. A harness without a `connection` service is not an error — it just has no page.
 */
function installSettingsRoutes(
  ctx: Context,
  current: () => SpriteSettings,
  refresh: () => Promise<SpriteSettings>,
  stored: () => unknown,
  commitRaw: (raw: unknown) => SpriteSettings,
) {
  const connect = (): (() => void) | undefined => {
    let conn: unknown;
    try {
      conn = ctx.get?.("connection");
    } catch {
      conn = undefined;
    }
    const registry = (conn as { fetch?: { register?: (route: SettingsRoute) => unknown } } | undefined)?.fetch;
    const register = registry?.register;
    if (typeof register !== "function") return undefined;

    const json = (status: number, body: unknown): unknown =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

    const disposers: Array<() => void> = [];
    const add = (route: SettingsRoute): void => {
      try {
        const dispose = register.call(registry, route);
        if (typeof dispose === "function") disposers.push(dispose as () => void);
      } catch {
        // One refused route must not cost the rest of the page.
      }
    };

    add({
      // One path, one registration, both methods: registering the same path twice is refused by the
      // harness (the second call throws), and that refusal used to leave POST silently unrouted — the
      // page's save got the router's "not found" and nothing was ever written.
      path: "/api/sprite-provider/config",
      methods: ["GET", "POST"],
      requestBody: "buffered",
      fetch: async (request) => {
        if (request.method !== "POST") {
          return json(200, { ok: true, config: publicSettings(current(), stored()) });
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json(400, { ok: false, error: "请求体不是 JSON" });
        }
        const patch = (body as { patch?: unknown } | null)?.patch;
        if (!patch || typeof patch !== "object") return json(400, { ok: false, error: "缺少 patch" });
        try {
          await saveSettings(patch);
          const raw = await readStoredSettings();
          const next = commitRaw(raw);
          // The reply is built from the file just written, before any reload the harness may do.
          return json(200, { ok: true, config: publicSettings(next, raw) });
        } catch (err) {
          return json(500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      },
    });

    add({
      path: "/api/sprite-provider/test",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: async (request) => {
        let body: unknown = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }
        const wanted = String((body as { provider?: unknown } | null)?.provider ?? "qwen");
        const now = current();
        // The key half of the answer, decided before any network call: a probe without a key could only
        // report a 401 and leave the person guessing which of three places the key was supposed to be in.
        const keyOf = (one: ProviderName) => keyNote(now, stored(), one);
        // Every answer carries the config too, so the key line in the card repaints from the same read
        // that produced the verdict: a variable set a minute ago shows up on this click, not on a reload.
        const answer = (body: Record<string, unknown>): unknown => json(200, { ...body, config: publicSettings(now, stored()) });
        try {
          if (wanted === "qwen") {
            const key = keyOf("qwen");
            if (!key.found) return answer({ ok: false, provider: wanted, status: 0, detail: `${key.note}。` });
            const config = loadQwenConfig({
              apiKey: orUndefined(now.qwen.apiKey),
              baseUrl: orUndefined(now.qwen.baseUrl),
              model: orUndefined(now.qwen.model),
            });
            const probe = await probeModels(`${config.baseUrl}/models`, config.apiKey, wanted, config.model);
            return answer({ ...probe, detail: `${key.note}；${probe.detail}` });
          }
          if (wanted === "openai-compatible") {
            const base = orUndefined(now.openaiCompatible.baseUrl);
            if (!base) return answer({ ok: false, provider: wanted, detail: "先填 Base URL，例如 http://127.0.0.1:7861/v1" });
            const config = loadOpenAICompatibleConfig({
              apiKey: orUndefined(now.openaiCompatible.apiKey),
              baseUrl: base,
              model: orUndefined(now.openaiCompatible.model),
              allowNoKey: true,
            });
            // This endpoint may take no key at all, so "no key" is a fact to report, not a reason to stop.
            const key = keyOf("openai-compatible");
            const probe = await probeModels(`${config.baseUrl}/models`, config.apiKey, wanted, config.model, true);
            const lead = key.found ? key.note : `${key.note}（该端点可以不填）`;
            return answer({ ...probe, detail: `${lead}；${probe.detail}` });
          }
          if (wanted === "cli") {
            // Free by construction: finding the CLI imports its package and stops. Nothing is generated,
            // so the button on the page can be pressed as often as someone wants.
            try {
              const location = await locateCli(now.cli, [HERE]);
              return answer({
                ok: true,
                provider: wanted,
                detail: `找到了：${location.how}（工作目录 ${location.cwd}）。`,
              });
            } catch (err) {
              return answer({
                ok: false,
                provider: wanted,
                detail: err instanceof CliError ? `${err.message} ${err.hint}` : err instanceof Error ? err.message : String(err),
              });
            }
          }
          // Whatever is left is the doubao card: report the key, then be honest about the provider.
          const other = keyOf("doubao");
          return answer({
            ok: false,
            provider: wanted,
            detail: `${other.note}；豆包 Provider 只写了代码，未在真机验证，不提供连接测试。`,
          });
        } catch (err) {
          return json(200, {
            ok: false,
            provider: wanted,
            detail: err instanceof ProviderError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err),
          });
        }
      },
    });

    if (disposers.length === 0) return undefined;
    return () => {
      for (const dispose of disposers) {
        try {
          dispose();
        } catch {
          // Nothing to do about a route that already went away.
        }
      }
    };
  };

  let dispose = connect();
  if (!dispose) {
    // `connection` may be created after this plugin: wait for it rather than ship no page at all.
    try {
      ctx.inject?.(["connection"], () => {
        if (!dispose) dispose = connect();
      });
    } catch {
      // A host without optional injection simply has no settings page.
    }
  }
  const stop = dispose;
  if (stop) ctx.effect(() => stop);
}

export function apply(ctx: Context, config: Config): void {
  // Seed synchronously from the loader config, then let `~/.dsh/sprite-provider.config.json` win:
  // the settings page writes that file, and every call re-reads it, so a save needs no restart.
  let raw: unknown = {};
  let settings: SpriteSettings = resolveSettings(config, raw);
  registerSettings(settings);

  /**
   * Adopt settings that were just written.
   *
   * Two different needs share this: the page needs the new numbers immediately, while the provider
   * registry only has to know when something that decides *which providers are usable* changed. A
   * frame count costs nothing; a key costs one re-registration, pushed past the reply so the reply
   * cannot be lost to the reload it causes.
   */
  const commitRaw = (nextRaw: unknown): SpriteSettings => {
    const next = resolveSettings(config, nextRaw);
    const changed = providerFingerprint(next) !== providerFingerprint(settings);
    raw = nextRaw;
    settings = next;
    if (changed) {
      const timer = setTimeout(() => {
        void (async () => {
          try {
            registerSettings(await loadSettings(config));
            settings = resolveSettings(config, await readStoredSettings());
            raw = await readStoredSettings();
          } catch {
            // A reload that fails leaves the settings already adopted above in place.
          }
        })();
      }, 400);
      if (typeof timer === "object" && timer && "unref" in timer) (timer as { unref: () => void }).unref();
    }
    return settings;
  };

  const refresh = async (): Promise<SpriteSettings> => {
    try {
      raw = await readStoredSettings();
      settings = resolveSettings(config, raw);
      registerSettings(settings);
    } catch {
      // An unreadable, hand-edited file must not take the tools down: keep the last good settings.
    }
    return settings;
  };
  void refresh();

  installSettingsRoutes(ctx, () => settings, refresh, () => raw, commitRaw);

  ctx.effect(() =>
    ctx.tools.register(
      defineTool<GenerateArgs, GeneratedImage>({
        name: "generate_image",
        description:
          "Generate an image with a configured provider (qwen, doubao, openai-compatible). Use " +
          "openai-compatible for a local endpoint (it costs nothing), qwen or doubao for their hosted " +
          "APIs (billed per call). Returns the absolute paths of the files it wrote.",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            prompt: { type: "string", description: "What to draw." },
            provider: { type: "string", enum: [...PROVIDER_NAMES], description: "Which provider serves the request." },
            transparent: {
              type: "boolean",
              description:
                "Ask for a genuinely transparent PNG. The file is measured, and the result says whether the " +
                "alpha really arrived.",
            },
            size: {
              type: "string",
              description:
                "Output size: pixels (e.g. 1024x1024) or, on doubao, a tier (1K, 1.5K, 2K). Omitted: the " +
                "provider's default.",
            },
            model: {
              type: "string",
              description: "Override the provider's model. Omitted: the provider's configured default.",
            },
            referenceImage: {
              type: "string",
              description: "Local path, http(s) URL or data URL of a reference, for image-to-image.",
            },
            outputDir: {
              type: "string",
              description: "Where to write the file. Omitted: the plugin's outputDir, else <cwd>/output.",
            },
          },
          required: ["prompt", "provider"],
        },
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              files: { type: "array", items: { type: "string" } },
              provider: { type: "string" },
              model: { type: "string" },
              transparent: { type: "boolean" },
              warnings: { type: "array", items: { type: "string" } },
            },
            // Every member is required: the canonical value always carries all five, so a render callback
            // never has to defend against a missing field.
            required: ["files", "provider", "model", "transparent", "warnings"],
          },
          render: (_args, value) => {
            const lines = [
              `${value.files.length} image(s) written by ${value.provider} (${value.model})`,
              ...value.files.map((file) => `  ${file}`),
              value.transparent ? "  transparent: yes (measured)" : "  transparent: no",
              ...(value.warnings ?? []).map((warning) => `  warning: ${warning}`),
            ];
            return [{ type: "text", text: lines.join("\n") }];
          },
        },
        async execute(args, _exec: ToolExec) {
          const current = await refresh();
          const provider = resolve(args.provider);
          try {
            const result = await provider.generate({
              provider: args.provider,
              prompt: args.prompt,
              ...(args.transparent === undefined ? {} : { transparent: args.transparent }),
              ...(args.size === undefined ? {} : { size: args.size }),
              ...(args.model === undefined ? {} : { model: args.model }),
              ...(args.referenceImage === undefined ? {} : { referenceImage: args.referenceImage }),
              ...(outputDirFor(args.outputDir, current) === undefined
                ? {}
                : { outputDir: outputDirFor(args.outputDir, current) }),
            });
            return {
              files: result.files,
              provider: result.provider,
              model: result.model,
              transparent: result.transparent,
              warnings: result.warnings ?? [],
            };
          } catch (err) {
            // The tool result is what the model reads: the provider's own code and message, nothing invented.
            throw new Error(`generate_image failed — ${describe(err)}`);
          }
        },
      }),
    ),
  );

  ctx.effect(() =>
    ctx.tools.register(
      defineTool<SheetArgs, SheetValue>({
        name: "generate_sprite_sheet",
        description:
          "Generate a sprite sheet (an animation grid of one character) and cut it into frames. Draws " +
          "cols x rows cells with the provider, then repairs what image models get wrong: the " +
          "near-transparent veil is floored to alpha 0, every frame is cropped to its ink, frames drawn at " +
          "uneven sizes are scaled toward the sheet's median height, and all frames are put on one ground " +
          "line. The result is one PNG per frame plus a one-row atlas, its JSON rect table and a " +
          "checkerboard contact sheet, an animated GIF preview and a measured report. Every number in the " +
          "result (empty or clipped cells, baseline drift, per-frame scale, overlap between frames, loop " +
          "closure) is measured from the pixels: report them, and judge the poses by eye on the contact sheet " +
          "or the GIF. For animation, pass action for a pose script and set anchor (or pass referenceImage) so " +
          "all frames are drawn from one character. For a top-down game, pass directions to draw a facing per " +
          "sheet (a four-way set is often what is wanted); right is mirrored from left instead of being drawn. " +
          "Use generate_image for a single picture.",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            prompt: {
              type: "string",
              description:
                "The character and the action, e.g. a grey knight's walk cycle seen from the side. The " +
                "mechanical grid/transparency constraints are added by the tool.",
            },
            provider: { type: "string", enum: [...PROVIDER_NAMES], description: "Which provider draws the sheet." },
            frames: {
              type: "number",
              description: "How many frames to cut. Default 8; the grid is chosen to fit them exactly.",
            },
            layout: {
              type: "string",
              enum: ["grid", "strip"],
              description: "grid (default): as square as the frame count allows. strip: one row.",
            },
            cols: { type: "number", description: "Force the column count instead of deriving it." },
            rows: { type: "number", description: "Force the row count instead of deriving it." },
            frameSize: {
              type: "number",
              description: "Export canvas per frame in pixels, square. Default 128; 64 for small tiles, 256 for large sprites.",
            },
            margin: { type: "number", description: "Transparent border inside each export canvas. Default 0." },
            align: {
              type: "string",
              enum: ["bottom-centroid", "bbox-center", "none"],
              description:
                "How frames are anchored horizontally. bottom-centroid (default) keeps a walk from wobbling; " +
                "bbox-center centres the whole silhouette; none keeps where the model drew it.",
            },
            action: {
              type: "string",
              enum: [...ACTION_NAMES],
              description:
                "Name every cell's pose from a canned script (walk, run, idle, attack, jump, cast), stretched to " +
                "the frame count. This is what turns a grid of drawings into a cycle; omit for a free-form sheet.",
            },
            poses: {
              type: "array",
              items: { type: "string" },
              description: "Per-frame poses in cell order, entry 1 is the top-left cell. Overrides action.",
            },
            anchor: {
              type: "boolean",
              description:
                "Draw one character first, then use it as the sheet's reference (two billed calls). The one lever " +
                "that measurably keeps the character identical across cells.",
            },
            normalize: {
              type: "string",
              enum: ["height", "none"],
              description:
                "height (default) scales frames drawn at different sizes toward the sheet's median height; none keeps " +
                "one factor for all frames.",
            },
            alphaFloor: {
              type: "number",
              description: "Alpha at or below this counts as background and is zeroed. Default 16.",
            },
            defringe: {
              type: "boolean",
              description:
                "Also drop nearly-white, nearly-transparent edge pixels the model left behind. Off by default: " +
                "a light-coloured sprite has them too.",
            },
            size: {
              type: "string",
              description: "The sheet request's own size (WxH). Omitted: the largest the provider takes.",
            },
            model: { type: "string", description: "Override the provider's model." },
            referenceImage: {
              type: "string",
              description: "Local path, URL or data URL: draw the sheet from this character reference.",
            },
            outputDir: { type: "string", description: "Where the sheet folder goes. Omitted: the plugin's outputDir." },
            name: { type: "string", description: "Folder and file stem, e.g. knight-walk. Omitted: sheet-<time>." },
            contact: {
              type: "boolean",
              description: "Write a checkerboard contact sheet of the frames on transparency. Default true.",
            },
            directions: {
              type: "array",
              items: { type: "string", enum: ["down", "up", "left", "right"] },
              description:
                "The facings to draw, one sheet each: [\"down\",\"left\",\"right\",\"up\"] is a four-way set. " +
                "Each facing is its own billed call; right is mirrored from left by default. Omit for one free-form sheet.",
            },
            mirrorRight: {
              type: "boolean",
              description:
                "Derive right by mirroring left instead of drawing it. Default true — same silhouette, no extra call. " +
                "Set false only for a character whose right side really differs (a one-handed weapon, readable text).",
            },
            fps: { type: "number", description: "Playback rate of the animated GIF preview. Default 12." },
            gif: {
              type: "boolean",
              description: "Write one animated GIF per facing, so the cycle can be judged by eye. Default true.",
            },
            report: {
              type: "boolean",
              description: "Write a Markdown report of every measured number. Default true.",
            },
            engineJson: {
              type: "boolean",
              description: "Write the TexturePacker/Phaser (JSON Hash) rect table. Default true.",
            },
            harmonize: {
              type: "boolean",
              description:
                "Normalize every facing onto the first drawn facing's ink height, so a four-way set is one character at " +
                "one size instead of four sizes. Default true whenever more than one facing is drawn.",
            },
            repairOutliers: {
              type: "boolean",
              description:
                "Replace a frame that measures as an outlier (a sliver drawn at the wrong angle, or another size) with " +
                "the frame closest to the sheet's own median, and name every replacement in the report. Default false: " +
                "the measurement is reported either way, pixels change only when asked.",
            },
            palette: {
              type: "number",
              description:
                "Cap colours in the whole run. Every drawn frame of every facing is mapped onto one palette derived " +
                "from all of them, alpha untouched, so the facings keep the same shades. 16–32 suits pixel art. " +
                "Omitted, the panel's 颜色数上限 applies (default 0, which keeps the model's gradients).",
            },
          },
          required: ["prompt", "provider"],
        },
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              files: { type: "array", items: { type: "string" } },
              sheet: { type: "string" },
              frames: { type: "array", items: { type: "string" } },
              atlas: { type: "string" },
              atlasJson: { type: "string" },
              frameSize: { type: "number" },
              provider: { type: "string" },
              model: { type: "string" },
              grid: {
                type: "object",
                additionalProperties: false,
                properties: {
                  cols: { type: "number" },
                  rows: { type: "number" },
                  frames: { type: "number" },
                },
                required: ["cols", "rows", "frames"],
              },
              cellsWithArt: { type: "number" },
              bottoms: { type: "array", items: { type: "number" } },
              overlap: { type: "string" },
              emptyCells: { type: "array", items: { type: "number" } },
              clippedCells: { type: "array", items: { type: "number" } },
              scale: { type: "number" },
              baselineSpread: { type: "number" },
              veilFraction: { type: "number" },
              directions: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    direction: { type: "string" },
                    label: { type: "string" },
                    mirrored: { type: "boolean" },
                    frames: { type: "array", items: { type: "string" } },
                    gif: { type: "string" },
                    closure: { type: "number" },
                  },
                  required: ["direction", "label", "mirrored", "frames", "gif", "closure"],
                },
              },
              gifs: { type: "array", items: { type: "string" } },
              batch: { type: "string" },
              palette: { type: "string" },
              outlierFrames: { type: "array", items: { type: "string" } },
              report: { type: "string" },
              engineJson: { type: "string" },
              calls: { type: "number" },
              warnings: { type: "array", items: { type: "string" } },
            },
            required: [
              "files",
              "sheet",
              "frames",
              "atlas",
              "atlasJson",
              "frameSize",
              "provider",
              "model",
              "grid",
              "cellsWithArt",
              "bottoms",
              "overlap",
              "emptyCells",
              "clippedCells",
              "scale",
              "baselineSpread",
              "veilFraction",
              "directions",
              "gifs",
              "batch",
              "palette",
              "outlierFrames",
              "report",
              "engineJson",
              "calls",
              "warnings",
            ],
          },
          render: (_args, value) => {
            const lines = [
              `${value.grid.frames} frames cut from a ${value.grid.cols}x${value.grid.rows} sheet by ${value.provider} (${value.model})`,
              `  frames with art: ${value.cellsWithArt}/${value.grid.frames}` +
                (value.emptyCells.length > 0 ? `, EMPTY: ${value.emptyCells.join(", ")}` : ""),
              `  ground line: ${[...new Set(value.bottoms)].join(",") || "-"} (one value means aligned), ` +
                `overlap between frames ${value.overlap}` +
                (value.veilFraction > 0 ? `, veil floored: ${(value.veilFraction * 100).toFixed(1)}%` : ""),
              `  atlas: ${value.atlas}  (+ ${value.atlasJson})`,
              ...(value.directions.length > 1
                ? [
                    `  directions: ${value.directions
                      .map((one) => `${one.direction}${one.mirrored ? "(mirrored)" : ""} ${(one.closure * 100).toFixed(0)}% closure`)
                      .join(", ")} — ${value.calls} billed call(s)`,
                  ]
                : []),
              ...(value.batch === "" ? [] : [`  size: ${value.batch}`]),
              ...(value.palette === "" ? [] : [`  palette: ${value.palette}`]),
              ...(value.outlierFrames.length === 0
                ? []
                : [`  outlier frames: ${value.outlierFrames.join(", ")} — a sliver mid-cycle; set repairOutliers to hold a neighbour`]),
              ...(value.report !== "" ? [`  report: ${value.report}`] : []),
              ...(value.engineJson !== "" ? [`  engine JSON: ${value.engineJson}`] : []),
              ...value.gifs.map((file) => `  preview: ${file}`),
              ...value.frames.map((file) => `  ${file}`),
              ...(value.warnings ?? []).map((warning) => `  warning: ${warning}`),
            ];
            return [{ type: "text", text: lines.join("\n") }];
          },
        },
        async execute(args) {
          const current = await refresh();
          try {
            const result = await generateSpriteSheet({
              prompt: args.prompt,
              provider: args.provider,
              ...sheetDefaults(args, current),
              ...(args.layout === undefined ? {} : { layout: args.layout }),
              ...(args.cols === undefined ? {} : { cols: args.cols }),
              ...(args.rows === undefined ? {} : { rows: args.rows }),
              ...(args.margin === undefined ? {} : { margin: args.margin }),
              ...(args.poses === undefined ? {} : { poses: args.poses }),
              ...(args.size === undefined ? {} : { size: args.size }),
              ...(args.model === undefined ? {} : { model: args.model }),
              ...(args.referenceImage === undefined ? {} : { referenceImage: args.referenceImage }),
              ...(args.contact === undefined ? {} : { contact: args.contact }),
              ...(args.directions === undefined ? {} : { directions: args.directions }),
              ...(args.mirrorRight === undefined ? {} : { mirrorRight: args.mirrorRight }),
              ...(args.fps === undefined ? {} : { fps: args.fps }),
              ...(args.gif === undefined ? {} : { gif: args.gif }),
              ...(args.report === undefined ? {} : { report: args.report }),
              ...(args.engineJson === undefined ? {} : { engineJson: args.engineJson }),
              ...(args.harmonize === undefined ? {} : { harmonize: args.harmonize }),
              ...(args.repairOutliers === undefined ? {} : { repairOutliers: args.repairOutliers }),
              ...(outputDirFor(args.outputDir, current) === undefined
                ? {}
                : { outputDir: outputDirFor(args.outputDir, current) }),
              ...(args.name === undefined ? {} : { name: args.name }),
            });
            return {
              files: result.files,
              sheet: result.sheet,
              frames: result.frames,
              atlas: result.atlas,
              atlasJson: result.atlasJson,
              frameSize: result.frameSize,
              provider: result.provider,
              model: result.model,
              grid: result.measurements.grid,
              cellsWithArt: result.measurements.grid.frames - result.measurements.empty.length,
              bottoms: result.measurements.bottoms,
              overlap:
                `${result.measurements.consistency.min.toFixed(2)} worst, ` +
                `${result.measurements.consistency.mean.toFixed(2)} mean`,
              emptyCells: result.measurements.empty,
              clippedCells: result.measurements.clipped,
              scale: result.measurements.scale,
              baselineSpread: result.measurements.baselineSpread,
              veilFraction: result.measurements.veil.fraction,
              directions: result.directions.map((one) => ({
                direction: one.direction,
                label: one.label,
                mirrored: one.mirrored,
                frames: one.frames,
                gif: one.gif ?? "",
                closure: one.loop.closure,
              })),
              gifs: result.gifs,
              batch: result.measurements.batch.harmonize
                ? `${result.measurements.batch.targetHeight}px ink height on every facing, taken from ${result.measurements.batch.source ?? "the first facing"}`
                : "",
              outlierFrames: result.measurements.outliers.map((one) =>
                one.direction === "single" ? `frame ${one.index}(${one.kind})` : `${one.direction}_${one.index}(${one.kind})`,
              ),
              palette: result.measurements.palette === null
                ? ""
                : `${result.measurements.palette.colors} colours for ${result.measurements.palette.frames} frames, from ${result.measurements.palette.before} down; ${(result.measurements.palette.movedFraction * 100).toFixed(1)}% of pixels moved, at most ${result.measurements.palette.maxShift}/255`,
              report: result.report ?? "",
              engineJson: result.engineJson ?? "",
              calls: result.measurements.calls,
              warnings: result.warnings,
            };
          } catch (err) {
            throw new Error(`generate_sprite_sheet failed — ${describe(err)}`);
          }
        },
      }),
    ),
  );

  // The optional Python door (task book 阶段五): the vendored `sprite-gen` CLI as a subprocess, for the
  // verbs this plugin's own core does not implement. It is registered unconditionally — registering
  // costs nothing and finds nothing until a call asks — and a call that cannot find the CLI says so in
  // one sentence instead of failing later.
  ctx.effect(() =>
    ctx.tools.register(
      defineTool<CliArgs, CliValue>({
        name: "sprite_gen_cli",
        description:
          "Advanced, optional: run the vendored sprite-gen Python CLI (a subprocess) for what the native " +
          "tools do not cover — chroma-key transparency (--alpha-mode chroma), --facing/--handed checks, " +
          "or its own verbs (prepare, extract, slice-sheet, compose-atlas, preview, inspect, score). For " +
          "a normal sprite sheet use generate_sprite_sheet instead: it draws, cuts and measures in this " +
          "plugin, needs no Python, and is the tested path. Verbs that sign in, log out or spend cloud " +
          "credits are refused by name. `gen` bills one provider call per image, like the native tools. " +
          `The CLI's own providers are ${CLI_PROVIDERS.join(", ")}: gen / gen-set / logo take ` +
          "`--provider <one of them>`, and the Qwen key already saved on this plugin's settings page is " +
          "passed as DASHSCOPE_API_KEY, so `--provider qwen` runs here too (it is the same qwen-image " +
          "model the native tool calls, only slower because it is a subprocess). " +
          "The result is the CLI's own exit code and output plus the files that appeared, and whether the " +
          "named output PNG really carries alpha. Report the exit code and the files; do not invent them.",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            verb: { type: "string", enum: [...CLI_VERBS], description: "The sprite-gen subcommand to run." },
            args: {
              type: "array",
              items: { type: "string" },
              description:
                "The subcommand's own arguments, one array element each (never a shell string), e.g. " +
                '["--provider","qwen","--prompt","a grey knight","--out","C:/out/knight.png","--transparent"].',
            },
            out: {
              type: "string",
              description:
                "Absolute path of the PNG this call should produce (the same value as --out). Used to " +
                "measure transparency and to list the files that appeared beside it.",
            },
            timeoutMs: {
              type: "number",
              description: "How long this call may take. Default: the CLI setting on the page, else 180000.",
            },
          },
          required: ["verb"],
        },
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              verb: { type: "string" },
              command: { type: "string", description: "How the CLI was invoked, for the report." },
              cwd: { type: "string" },
              exitCode: { type: "number" },
              files: { type: "array", items: { type: "string" } },
              out: { type: "string", description: "The output PNG, or an empty string when none was asked for." },
              transparent: { type: "boolean" },
              alphaRatio: { type: "string", description: "How the canvas divides into alpha 0, near-transparent and opaque." },
              stdout: { type: "string" },
              stderr: { type: "string" },
              durationMs: { type: "number" },
            },
            required: ["verb", "command", "cwd", "exitCode", "files", "out", "transparent", "alphaRatio", "stdout", "stderr", "durationMs"],
          },
          render: (_args, value) => {
            const lines = [
              `sprite-gen ${value.verb}: exit ${value.exitCode} in ${(value.durationMs / 1000).toFixed(1)}s (${value.command})`,
            ];
            if (value.out !== "") {
              lines.push(
                `output: ${value.out} — alpha ${value.transparent ? "yes" : "no"}` +
                  (value.alphaRatio === "" ? "" : ` — ${value.alphaRatio}`),
              );
            }
            lines.push(value.files.length === 0 ? "files: none appeared" : `files: ${value.files.length} written beside the output`);
            for (const file of value.files.slice(0, 8)) lines.push(`  ${file}`);
            if (value.stdout !== "") lines.push(`stdout: ${value.stdout.split("\n").slice(-6).join(" | ")}`);
            if (value.stderr !== "") lines.push(`stderr: ${value.stderr.split("\n").slice(-6).join(" | ")}`);
            return [{ type: "text", text: lines.join("\n") }];
          },
        },
        async execute(args, exec) {
          const violations = checkVerbArgs(args.args);
          if (!(CLI_VERBS as readonly string[]).includes(args.verb)) {
            violations.unshift(`verb 必须是 ${CLI_VERBS.join("/")} 之一`);
          }
          // A provider the CLI does not have would only end in argparse's usage dump, which reads to a model
          // as "this tool cannot draw with that vendor" — the one wrong lesson of 2026-01. Refused here with
          // the names that do work, before anything is spawned or billed.
          const wanted = providerArg(args.args);
          if (wanted !== "" && (PROVIDER_VERBS as readonly string[]).includes(args.verb) &&
              !(CLI_PROVIDERS as readonly string[]).includes(wanted)) {
            violations.push(
              `--provider ${wanted} 不是这台 CLI 的 provider；可用：${CLI_PROVIDERS.join("/")}` +
                "（千问是 qwen，Key 由插件自动注入，也可以改用 generate_image）",
            );
          }
          if (violations.length > 0) throw new Error(`sprite_gen_cli refused — ${violations.join("; ")}`);

          const now = await refresh();
          const out = (args.out ?? "").trim();
          const outFile = out === "" ? "" : path.resolve(out);
          const watch = outFile !== "" ? path.dirname(outFile) : (orUndefined(now.outputDir) ?? "");
          const before = watch === "" ? [] : snapshotDir(watch);
          try {
            const location = await locateCli(now.cli, [HERE]);
            const outcome = await runSpriteGen(location, args.verb, args.args ?? [], {
              apiKey: now.qwen.apiKey,
              timeoutMs: args.timeoutMs ?? now.cli.timeoutMs,
            });
            const after = watch === "" ? [] : snapshotDir(watch);
            const files = after.filter((one) => !before.includes(one));
            const measured = outFile !== "" && existsSync(outFile) ? await measureAlphaPng(outFile, now.sheet.alphaFloor) : null;
            if (outcome.timedOut) {
              throw new Error(`sprite_gen_cli timed out after ${(outcome.durationMs / 1000).toFixed(0)}s — raise timeoutMs or narrow the call`);
            }
            return {
              verb: args.verb,
              command: `${location.command} ${[...location.prefix, args.verb].join(" ")}`.trim(),
              cwd: location.cwd,
              exitCode: outcome.exitCode,
              files,
              out: measured === null ? "" : outFile,
              transparent: measured?.hasAlpha ?? false,
              // Three numbers, because a still that is 90% veil is not "opaque" and not alpha 0 either.
              alphaRatio:
                measured === null || !measured.hasAlpha
                  ? ""
                  : `${(measured.fullyTransparent * 100).toFixed(1)}% at alpha 0, ` +
                    `${(measured.nearTransparent * 100).toFixed(1)}% near-transparent, ` +
                    `${(measured.opaque * 100).toFixed(1)}% opaque`,
              stdout: outcome.stdout,
              stderr: outcome.stderr,
              durationMs: outcome.durationMs,
            };
          } catch (err) {
            if (err instanceof CliError && err.code === "not-found") {
              throw new Error(`sprite_gen_cli: ${err.message} ${err.hint}`);
            }
            throw new Error(`sprite_gen_cli failed — ${describe(err)}`);
          }
        },
      }),
    ),
  );

  ctx.effect(() =>
    ctx.tools.register(
      defineTool<Record<string, never>, ProviderCapability[]>({
        name: "list_image_providers",
        description:
          "List the image providers this session registered, with what each can do (transparency, " +
          "image-to-image, seed, batch). Call it before choosing a provider.",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        output: {
          schema: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: { type: "string" },
                transparent: { type: "string" },
                imageToImage: { type: "boolean" },
                seed: { type: "boolean" },
                batch: { type: "boolean" },
              },
              required: ["name", "transparent", "imageToImage", "seed", "batch"],
            },
          },
          render: (_args, value) => [
            {
              type: "text",
              text: value
                .map(
                  (one) =>
                    `${one.name}: transparency ${one.transparent}, image-to-image ${one.imageToImage ? "yes" : "no"}, ` +
                    `seed ${one.seed ? "yes" : "no"}, batch ${one.batch ? "yes" : "no"}`,
                )
                .join("\n"),
            },
          ],
        },
        async execute() {
          return list().map((one) => {
            const provider = resolve(one);
            return {
              name: provider.name,
              transparent: provider.capabilities.transparent,
              imageToImage: provider.capabilities.imageToImage,
              seed: provider.capabilities.seed,
              batch: provider.capabilities.batch,
            };
          });
        },
      }),
    ),
  );
}

/** `ctx.plugin(dshSpriteProvider)` — the same plugin as an object, for a host that does not load named exports. */
export default { name, inject, Config, apply } satisfies {
  name: string;
  inject: string[];
  Config: Schema<Config>;
  apply: (ctx: Context, config: Config) => void;
};
