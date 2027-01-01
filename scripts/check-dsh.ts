/**
 * Offline check for the DSH plugin — no DSH process, no key, no network beyond loopback.
 *
 * The plugin's job is narrow (read config, register tools, hand every request to `src/core`), so it is
 * checked narrowly: a fake `ctx.tools` records what was registered, a loopback endpoint answers the
 * OpenAI-compatible provider with a real transparent PNG, and the tool is driven through its own
 * `execute` as a model call would be. Nothing here substitutes for loading the plugin in a real DSH
 * (`pnpm dsh web --patch`) and seeing `generate_image` in the tool list — that step needs a DSH install
 * this repository does not carry.
 *
 * `npm run check:dsh`
 */
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import type { Context } from "@deepseek-ai/cordis";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";

import dshSpriteProvider, {
  Config,
  apply,
  name as pluginName,
  registerProviders,
  type Config as PluginConfig,
} from "../src/hosts/dsh/index.js";
import { clear, list } from "../src/core/registry.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

interface Registered {
  definition: ToolDefinition;
  disposed: boolean;
}

/** The smallest `ctx` the plugin touches: `tools.register` and `effect`. */
function fakeContext(registered: Registered[]): Context {
  const tools = {
    register(definition: ToolDefinition): () => void {
      const entry: Registered = { definition, disposed: false };
      registered.push(entry);
      return () => {
        entry.disposed = true;
      };
    },
  };
  return {
    tools,
    effect(execute: () => unknown) {
      return execute();
    },
  } as unknown as Context;
}

async function transparentPng(): Promise<Buffer> {
  const width = 24;
  const height = 24;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const subject = x >= 6 && x < 18 && y >= 6 && y < 18;
      raw[i] = 200;
      raw[i + 1] = 60;
      raw[i + 2] = 60;
      raw[i + 3] = subject ? 255 : 0;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** A config as a loader hands it in: a partial map, filled by the schema's defaults. */
function config(partial: Record<string, unknown>): PluginConfig {
  return Config(partial as never) as PluginConfig;
}

const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
function check(name: string, ok: boolean, detail?: string): void {
  checks.push(detail === undefined ? { name, ok } : { name, ok, detail });
}

async function main(): Promise<number> {
  const png = await transparentPng();
  let calls = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      await readBody(req);
      calls += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ created: 1, data: [{ b64_json: png.toString("base64") }] }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const workDir = await mkdtemp(path.join(os.tmpdir(), "dsh-sprite-provider-"));

  try {
    // 0. The plugin name is what a host's config has to say to load it, so it is pinned here.
    check("plugin name", pluginName === "dsh-sprite-provider", pluginName);
    check("default export carries the same name", dshSpriteProvider.name === pluginName, dshSpriteProvider.name);
    check("default export injects tools", JSON.stringify(dshSpriteProvider.inject) === '["tools"]');
    check("default export is the same apply", dshSpriteProvider.apply === apply && dshSpriteProvider.Config === Config);

    // 1. The config schema fills the defaults a loader would not spell out, and rejects a bad provider.
    const settings = config({
      openaiCompatibleBaseUrl: baseUrl,
      openaiCompatibleApiKey: "compat-key",
      outputDir: workDir,
    });
    check("config: all three providers by default", settings.providers.length === 3, settings.providers.join(","));
    let badProviderRefused = false;
    try {
      config({ providers: ["nope"] });
    } catch {
      badProviderRefused = true;
    }
    check("config: an unknown provider is refused", badProviderRefused);

    // 2. apply registers the tools a model would see.
    clear();
    const registered: Registered[] = [];
    apply(fakeContext(registered), settings);
    const byName = new Map(registered.map((entry) => [entry.definition.name, entry.definition]));
    check("registers generate_image", byName.has("generate_image"), [...byName.keys()].join(","));
    check("registers list_image_providers", byName.has("list_image_providers"));
    check("providers bootstrapped into the registry", list().join(",") === "doubao,openai-compatible,qwen", list().join(","));

    const generate = byName.get("generate_image");
    // `definition.parameters` is the model-facing JSON Schema the author DSL compiled to.
    const parameters = (generate?.parameters ?? {}) as {
      required?: string[];
      properties?: Record<string, { enum?: string[] }>;
    };
    check("prompt is required", parameters.required?.includes("prompt") === true, JSON.stringify(parameters.required));
    check("provider is required", parameters.required?.includes("provider") === true);
    check(
      "provider enum covers the three",
      JSON.stringify(parameters.properties?.["provider"]?.enum ?? []) ===
        JSON.stringify(["qwen", "doubao", "openai-compatible"]),
      JSON.stringify(parameters.properties?.["provider"]?.enum),
    );

    // 3. A model call, end to end through the tool's own execute.
    if (!generate) throw new Error("generate_image was not registered");
    const exec = { signal: new AbortController().signal } as never;
    const value = (await generate.execute(
      {
        prompt: "一个红色药水图标",
        provider: "openai-compatible",
        transparent: true,
        size: "1024x1024",
      },
      exec,
    )) as { files: string[]; provider: string; model: string; transparent: boolean; warnings: string[] };

    check("execute: one image written", value.files.length === 1, JSON.stringify(value.files));
    check("execute: provider named", value.provider === "openai-compatible", value.provider);
    check("execute: transparency measured", value.transparent === true);
    check("execute: written under the plugin's outputDir", value.files[0]?.startsWith(workDir) === true, value.files[0]);
    check("execute: one request made", calls === 1, String(calls));
    if (value.files[0] !== undefined) {
      const meta = await sharp(value.files[0]).metadata();
      check("execute: the file is a real RGBA PNG", meta.hasAlpha === true && meta.format === "png");
      check("execute: the file is not empty", (await stat(value.files[0])).size > 0);
    }

    // 4. The canonical value matches the schema the tool declared, so the model's render cannot drift from it.
    const rendered = generate.output.render({ prompt: "x", provider: "openai-compatible" }, value) as Array<{
      type: string;
      text?: string;
    }>;
    const text = rendered[0]?.text ?? "";
    check("render: names the file", text.includes(String(value.files[0])), text);
    check("render: says transparency", text.includes("transparent: yes"));

    // 5. The capability list is what the registry says, not a second table.
    const listTool = byName.get("list_image_providers");
    if (!listTool) throw new Error("list_image_providers was not registered");
    const capabilities = (await listTool.execute({}, exec)) as Array<{ name: string; transparent: string }>;
    check("list: three providers", capabilities.length === 3, capabilities.map((one) => one.name).join(","));
    check(
      "list: transparency per provider",
      capabilities.every((one) => one.transparent === "native"),
      JSON.stringify(capabilities),
    );

    // 6. A missing credential is the provider's loud failure, said as one line, and no request is sent.
    const before = calls;
    clear();
    registerProviders({ providers: ["qwen"], dashscopeApiKey: "" });
    const qwenOnly: Registered[] = [];
    apply(fakeContext(qwenOnly), config({ providers: ["qwen"] }));
    const qwenGenerate = qwenOnly.find((entry) => entry.definition.name === "generate_image")?.definition;
    if (!qwenGenerate) throw new Error("generate_image was not registered for qwen");
    let said = "";
    try {
      await qwenGenerate.execute({ prompt: "x", provider: "qwen" }, exec);
    } catch (err) {
      said = (err as Error).message;
    }
    check("missing key: the tool fails with the provider's own code", said.includes("missing-credential"), said);
    check("missing key: no request made", calls === before, String(calls));

    // 7. The host file never builds a request: no fetch, no vendor call, no provider transport import.
    const host = await readFile(path.join(HERE, "..", "src", "hosts", "dsh", "index.ts"), "utf8");
    check("host: no fetch(", !/\bfetch\s*\(/.test(host));
    check("host: no vendor address", !/https?:\/\/(?!127\.0\.0\.1)/.test(host));
    check("host: no provider transport import", !/from ".*(http|providers)/.test(host));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workDir, { recursive: true, force: true });
    clear();
  }

  const failed = checks.filter((one) => !one.ok);
  for (const one of checks) {
    console.log(`${one.ok ? "PASS" : "FAIL"}  ${one.name}${one.detail ? `  (${one.detail})` : ""}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
