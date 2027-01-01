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
import Schema from "@deepseek-ai/schemastery";

import { ProviderError } from "../../core/errors.js";
import { bootstrap } from "../../core/index.js";
import { defineTool, type ToolDefinition, type ToolExec } from "../../core/tool-def.js";
import { ACTION_POSES, type ActionName } from "../../core/sheet.js";
import { generateSpriteSheet } from "../../core/sheet-run.js";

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
}
import { list, resolve } from "../../core/registry.js";

/** The providers this build ships. Named once, so a config choice and a registry name cannot drift. */
export const PROVIDER_NAMES = ["qwen", "doubao", "openai-compatible"] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface Config {
  /** Which providers to register. All three by default; registering never needs a key. */
  providers: ProviderName[];
  /** DashScope key for `qwen`. Empty: `DASHSCOPE_API_KEY` is read instead. */
  dashscopeApiKey: string;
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
export function registerProviders(config: Partial<Config>): void {
  const wanted = (config.providers ?? [...PROVIDER_NAMES]).filter((one): one is ProviderName =>
    (PROVIDER_NAMES as readonly string[]).includes(one),
  );
  if (wanted.length === 0) {
    throw new Error(`dsh-sprite-provider: no usable provider in config.providers; expected some of ${PROVIDER_NAMES.join(", ")}`);
  }
  const timeoutMs = config.timeoutMs && config.timeoutMs > 0 ? config.timeoutMs : undefined;
  bootstrap({
    providers: wanted,
    qwen: { apiKey: orUndefined(config.dashscopeApiKey ?? ""), timeoutMs },
    doubao: { apiKey: orUndefined(config.doubaoApiKey ?? ""), timeoutMs },
    openaiCompatible: {
      apiKey: orUndefined(config.openaiCompatibleApiKey ?? ""),
      baseUrl: orUndefined(config.openaiCompatibleBaseUrl ?? ""),
      model: orUndefined(config.openaiCompatibleModel ?? ""),
      timeoutMs,
    },
  });
}

/** The directory a tool call writes into: the call's own, else the plugin's, else `<cwd>/output`. */
function outputDirFor(call: string | undefined, config: Config): string | undefined {
  return orUndefined(call ?? "") ?? orUndefined(config.outputDir ?? "");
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
  warnings: string[];
}

/** One row of `list_image_providers`: a registry provider's declared capabilities. */
interface ProviderCapability {
  name: string;
  transparent: string;
  imageToImage: boolean;
  seed: boolean;
  batch: boolean;
}

export function apply(ctx: Context, config: Config): void {
  registerProviders(config);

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
          const provider = resolve(args.provider);
          try {
            const result = await provider.generate({
              provider: args.provider,
              prompt: args.prompt,
              ...(args.transparent === undefined ? {} : { transparent: args.transparent }),
              ...(args.size === undefined ? {} : { size: args.size }),
              ...(args.model === undefined ? {} : { model: args.model }),
              ...(args.referenceImage === undefined ? {} : { referenceImage: args.referenceImage }),
              ...(outputDirFor(args.outputDir, config) === undefined
                ? {}
                : { outputDir: outputDirFor(args.outputDir, config) }),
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
          "checkerboard contact sheet. Every number in the result (empty or clipped cells, baseline drift, " +
          "per-frame scale, overlap between frames) is measured from the pixels: report them, and judge the " +
          "poses by eye on the contact sheet. For animation, pass action for a pose script and set anchor " +
          "(or pass referenceImage) so all frames are drawn from one character. Use generate_image for a " +
          "single picture.",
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
              ...value.frames.map((file) => `  ${file}`),
              ...(value.warnings ?? []).map((warning) => `  warning: ${warning}`),
            ];
            return [{ type: "text", text: lines.join("\n") }];
          },
        },
        async execute(args) {
          try {
            const result = await generateSpriteSheet({
              prompt: args.prompt,
              provider: args.provider,
              ...(args.frames === undefined ? {} : { frames: args.frames }),
              ...(args.layout === undefined ? {} : { layout: args.layout }),
              ...(args.cols === undefined ? {} : { cols: args.cols }),
              ...(args.rows === undefined ? {} : { rows: args.rows }),
              ...(args.frameSize === undefined ? {} : { frameSize: args.frameSize }),
              ...(args.margin === undefined ? {} : { margin: args.margin }),
              ...(args.align === undefined ? {} : { align: args.align }),
              ...(args.action === undefined ? {} : { action: args.action }),
              ...(args.poses === undefined ? {} : { poses: args.poses }),
              ...(args.anchor === undefined ? {} : { anchor: args.anchor }),
              ...(args.normalize === undefined ? {} : { normalize: args.normalize }),
              ...(args.alphaFloor === undefined ? {} : { alphaFloor: args.alphaFloor }),
              ...(args.defringe === undefined ? {} : { defringe: args.defringe }),
              ...(args.size === undefined ? {} : { size: args.size }),
              ...(args.model === undefined ? {} : { model: args.model }),
              ...(args.referenceImage === undefined ? {} : { referenceImage: args.referenceImage }),
              ...(args.contact === undefined ? {} : { contact: args.contact }),
              ...(outputDirFor(args.outputDir, config) === undefined
                ? {}
                : { outputDir: outputDirFor(args.outputDir, config) }),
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
              warnings: result.warnings,
            };
          } catch (err) {
            throw new Error(`generate_sprite_sheet failed — ${describe(err)}`);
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
