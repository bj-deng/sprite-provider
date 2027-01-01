/**
 * UniImage in the DeepSeek Harness: `generate_image` as a DSH tool.
 *
 * This file is a *host*, so it does exactly two things: it reads the credentials a DSH config gives it,
 * and it registers tools that call `src/core`. It never builds a vendor request and never calls `fetch` —
 * everything about endpoints, field names, sizes and transparency lives in the providers behind
 * `ctx.tools` → `core/registry`.
 *
 * Load it as a cordis plugin (`name` / `inject` / `Config` / `apply` are also exported as a default
 * object, so `ctx.plugin(uniimage)` works too):
 *
 * ```yaml
 * - name: uniimage-dsh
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
import type { Context } from "@deepseek-ai/cordis";
import { defineTool } from "@deepseek-ai/dsh-tools";
import Schema from "@deepseek-ai/schemastery";

import { ProviderError } from "../../core/errors.js";
import { bootstrap } from "../../core/index.js";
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

export const name = "uniimage-dsh";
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
    throw new Error(`uniimage-dsh: no usable provider in config.providers; expected some of ${PROVIDER_NAMES.join(", ")}`);
  }
  const timeoutMs = config.timeoutMs && config.timeoutMs > 0 ? config.timeoutMs : undefined;
  const outputDir = orUndefined(config.outputDir ?? "");
  if (outputDir !== undefined) {
    // One place decides where files go, and every provider reads it.
    process.env["UNIIMAGE_OUTPUT_DIR"] = outputDir;
  }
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

export function apply(ctx: Context, config: Config): void {
  registerProviders(config);

  ctx.effect(() =>
    ctx.tools.register(
      defineTool({
        name: "generate_image",
        description:
          "Generate an image with a configured provider (qwen, doubao, openai-compatible). Use " +
          "openai-compatible for a local endpoint (it costs nothing), qwen or doubao for their hosted " +
          "APIs (billed per call). Returns the absolute paths of the files it wrote.",
        parameters: {
          prompt: { type: "string", required: true, description: "What to draw." },
          provider: {
            type: "string",
            required: true,
            enum: [...PROVIDER_NAMES],
            description: "Which provider serves the request.",
          },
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
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              // `required: true` on every member: the canonical value always carries all five, so a render
              // callback never has to defend against a missing field.
              files: { type: "array", required: true, items: { type: "string" } },
              provider: { type: "string", required: true },
              model: { type: "string", required: true },
              transparent: { type: "boolean", required: true },
              warnings: { type: "array", required: true, items: { type: "string" } },
            },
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
        async execute(args) {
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
      defineTool({
        name: "list_image_providers",
        description:
          "List the image providers this session registered, with what each can do (transparency, " +
          "image-to-image, seed, batch). Call it before choosing a provider.",
        parameters: {},
        output: {
          schema: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: { type: "string", required: true },
                transparent: { type: "string", required: true },
                imageToImage: { type: "boolean", required: true },
                seed: { type: "boolean", required: true },
                batch: { type: "boolean", required: true },
              },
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

/** `ctx.plugin(uniimage)` — the same plugin as an object, for a host that does not load named exports. */
export default { name, inject, Config, apply } satisfies {
  name: string;
  inject: string[];
  Config: Schema<Config>;
  apply: (ctx: Context, config: Config) => void;
};
