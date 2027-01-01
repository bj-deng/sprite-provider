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
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import type { ToolDefinition as HostToolDefinition } from "@deepseek-ai/dsh-tools";

import type { ToolDefinition } from "../src/core/tool-def.js";

/**
 * Compile-time only: what this package hands `ctx.tools.register` must still be the shape the host's
 * registry declares. Deleting `dsh-tools` from devDependencies makes this line fail rather than silently
 * letting the two drift; the package itself never imports it at runtime.
 */
const assertStillHostShaped: (ours: ToolDefinition) => HostToolDefinition = (ours) => ours;
void assertStillHostShaped;

import dshSpriteProvider, {
  apply,
  withDefaults,
  name as pluginName,
  registerProviders,
  type Config as PluginConfig,
  type Context,
} from "../src/hosts/dsh/index.js";
import { clear, list } from "../src/core/registry.js";
import { CLI_VERBS } from "../src/core/cli.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Every file under `dir`, recursively. */
async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

interface Registered {
  definition: ToolDefinition;
  disposed: boolean;
}

interface Route {
  path: string;
  methods: string[];
  requestBody: string;
  fetch: (request: { method?: string; json?: () => Promise<unknown> }) => Promise<unknown>;
}

/**
 * A `connection.fetch` registry that behaves like the harness: one registration per path+method, and a
 * second one on the same pair throws. That refusal is exactly what used to leave POST unrouted while GET
 * kept working, so the fake has to reproduce it rather than happily accept duplicates.
 */
function fakeConnection(): { routes: Map<string, Route>; registry: unknown } {
  const routes = new Map<string, Route>();
  const fetch = {
    register(route: Route): () => void {
      for (const method of route.methods) {
        const key = `${method} ${route.path}`;
        if (routes.has(key)) throw new Error(`duplicate route ${key}`);
        routes.set(key, route);
      }
      return () => {
        for (const method of route.methods) routes.delete(`${method} ${route.path}`);
      };
    },
  };
  return { routes, registry: { fetch } as unknown };
}

/** The smallest `ctx` the plugin touches: `tools.register`, `effect`, and `get("connection")`. */
function fakeContext(registered: Registered[], connection?: unknown): Context {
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
    get(name: string) {
      return name === "connection" ? connection : undefined;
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

/**
 * A sheet the way the live model answers it: one figure per cell, feet on the cell's bottom edge, and
 * a near-transparent veil (alpha 5) over the whole canvas instead of alpha 0 — the two things the
 * sheet pipeline exists to fix. Answering at the requested size lets the tool's own grid maths run.
 */
async function veiledSheet(width: number, height: number, cols: number, rows: number, veil = 5): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4);
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / rows);
  for (let p = 0; p < width * height; p += 1) {
    const i = p * 4;
    raw[i] = 255;
    raw[i + 1] = 255;
    raw[i + 2] = 255;
    raw[i + 3] = veil;
  }
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const w = Math.round(cellW * 0.4);
      const h = Math.round(cellH * 0.5);
      const x0 = col * cellW + Math.round((cellW - w) / 2);
      const y0 = (row + 1) * cellH - Math.round(cellH * 0.1) - h;
      for (let y = y0; y < y0 + h; y += 1) {
        for (let x = x0; x < x0 + w; x += 1) {
          const i = (y * width + x) * 4;
          raw[i] = 70;
          raw[i + 1] = 90;
          raw[i + 2] = 120;
          raw[i + 3] = 255;
        }
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/**
 * A sheet with gradients in it — what a model really draws, and the reason a run gets its own palette.
 * Alpha stays 0 outside the figures so the veil floor has nothing to do here.
 */
async function gradientSheet(width: number, height: number, cols: number, rows: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4);
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const w = Math.round(cellW * 0.5);
      const h = Math.round(cellH * 0.8);
      const x0 = col * cellW + Math.round((cellW - w) / 2);
      const y0 = (row + 1) * cellH - h;
      for (let y = y0; y < y0 + h; y += 1) {
        for (let x = x0; x < x0 + w; x += 1) {
          const i = (y * width + x) * 4;
          // 每行一个近似色：同一种蓝从深到浅，量化前有几十种。
          raw[i] = 40 + ((y - y0) * 2) % 40;
          raw[i + 1] = 70 + ((y - y0) * 3) % 60;
          raw[i + 2] = 120 + ((y - y0) * 5) % 80;
          raw[i + 3] = 255;
        }
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** The `size` a request asked for, so the fake answers a sheet the tool can actually cut. */
function sizeOf(body: Buffer): { width: number; height: number } {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as { size?: string };
    const match = /^(\d+)x(\d+)$/.exec(parsed.size ?? "");
    if (match !== null) return { width: Number(match[1]), height: Number(match[2]) };
  } catch {
    // fall through to the plain answer
  }
  return { width: 24, height: 24 };
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** A config as a loader hands it in: a partial map, filled by the plugin's own defaults. */
function config(partial: Record<string, unknown>): PluginConfig {
  return withDefaults(partial as Partial<PluginConfig>);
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
      const body = await readBody(req);
      calls += 1;
      const wanted = sizeOf(body);
      // Only the sheet check asks for 96x96; every other request gets the plain transparent icon, so the
      // generate_image assertions keep testing transparency rather than the sheet fixture.
      const answer =
        wanted.width === 96
          ? await veiledSheet(wanted.width, wanted.height, 3, 3)
          : wanted.width === 64
            ? await gradientSheet(wanted.width, wanted.height, 2, 2)
            : png;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ created: 1, data: [{ b64_json: answer.toString("base64") }] }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://${(server.address() as AddressInfo).address}:${(server.address() as AddressInfo).port}/v1`;
  const workDir = await mkdtemp(path.join(os.tmpdir(), "dsh-sprite-provider-"));

  try {
    // 0. The plugin name is what a host's config has to say to load it, so it is pinned here.
    check("plugin name", pluginName === "dsh-sprite-provider", pluginName);
    check("default export carries the same name", dshSpriteProvider.name === pluginName, dshSpriteProvider.name);
    check("default export injects tools", JSON.stringify(dshSpriteProvider.inject) === '["tools"]');
    check(
      "default export is the same apply, and carries no config schema",
      dshSpriteProvider.apply === apply && !("Config" in dshSpriteProvider),
    );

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
    // A name the plugin cannot answer for never reaches the registry: withDefaults drops it and falls
    // back to the providers it does know, because an empty list would be read as "none". Nothing throws —
    // a hand-edited profile must not be able to stop a tool call.
    const unknownProvider = config({ providers: ["nope"] });
    check(
      "config: an unknown provider cannot reach the registry",
      !badProviderRefused && !(unknownProvider.providers as string[]).includes("nope") && unknownProvider.providers.length === 3,
      unknownProvider.providers.join(","),
    );

    // 2. apply registers the tools a model would see.
    clear();
    const registered: Registered[] = [];
    apply(fakeContext(registered), settings);
    const byName = new Map(registered.map((entry) => [entry.definition.name, entry.definition]));
    check("registers generate_image", byName.has("generate_image"), [...byName.keys()].join(","));
    check("registers list_image_providers", byName.has("list_image_providers"));
    check("registers sprite_gen_cli (the optional Python door)", byName.has("sprite_gen_cli"), [...byName.keys()].join(","));
    check("providers bootstrapped into the registry", list().join(",") === "doubao,openai-compatible,qwen", list().join(","));

    // The panel can only offer a vendor it can actually call. Read the card table out of the client
    // bundle and compare it with the registry, so a UI card and an adapter cannot drift apart.
    const clientSource = await readFile(path.join(HERE, "..", "src", "hosts", "dsh", "client.js"), "utf8");
    const offered = [...clientSource.matchAll(/^\s{8}id: "([a-z-]+)",$/gm)].map((match) => match[1]).sort();
    check(
      "client panel offers exactly the implemented providers",
      offered.join(",") === list().join(","),
      "panel: " + offered.join(","),
    );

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

    // The optional CLI tool: its verbs are a closed list, and a verb outside it is refused before
    // anything is spawned — a model cannot walk this door into `login` or a cloud spend.
    const cliTool = byName.get("sprite_gen_cli");
    const cliParameters = (cliTool?.parameters ?? {}) as {
      required?: string[];
      properties?: Record<string, { enum?: string[]; items?: { type?: string } }>;
    };
    check(
      "cli tool: verbs are the core's own list",
      JSON.stringify(cliParameters.properties?.["verb"]?.enum ?? []) === JSON.stringify([...CLI_VERBS]),
      JSON.stringify(cliParameters.properties?.["verb"]?.enum),
    );
    check("cli tool: the verb is required", cliParameters.required?.includes("verb") === true);
    check("cli tool: arguments are strings, one per element", cliParameters.properties?.["args"]?.items?.type === "string");
    let badVerbRefused = "";
    try {
      await cliTool?.execute({ verb: "login" }, { signal: new AbortController().signal } as never);
    } catch (err) {
      badVerbRefused = err instanceof Error ? err.message : String(err);
    }
    // Refused by the argument schema before `execute` runs at all — `login` is not merely unwired here.
    check(
      "cli tool: a verb outside the list never reaches the CLI",
      badVerbRefused.includes("expected one of") && badVerbRefused.includes("gen"),
      badVerbRefused,
    );
    let newlineRefused = "";
    try {
      await cliTool?.execute({ verb: "gen", args: ["--out", "a\nb"] }, { signal: new AbortController().signal } as never);
    } catch (err) {
      newlineRefused = err instanceof Error ? err.message : String(err);
    }
    check("cli tool: an argument with a newline is refused", newlineRefused.includes("换行") || newlineRefused.includes("refused"), newlineRefused);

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

    // 4b. generate_sprite_sheet: the fake endpoint draws a veiled 3x3 sheet, the tool has to cut,
    // floor and align it. Every number asserted below came out of the pixels.
    const sheetTool = byName.get("generate_sprite_sheet");
    check("registers generate_sprite_sheet", sheetTool !== undefined, [...byName.keys()].join(","));
    if (!sheetTool) throw new Error("generate_sprite_sheet was not registered");
    const sheetParams = sheetTool.parameters as {
      required?: string[];
      properties?: Record<string, { enum?: string[]; type?: string; items?: { type?: string } }>;
    };
    check("sheet: prompt and provider required",
      sheetParams.required?.includes("prompt") === true && sheetParams.required?.includes("provider") === true);
    check("sheet: the alignment choices are the three declared",
      JSON.stringify(sheetParams.properties?.["align"]?.enum ?? []) ===
        JSON.stringify(["bottom-centroid", "bbox-center", "none"]),
      JSON.stringify(sheetParams.properties?.["align"]?.enum));
    check("sheet: the action scripts are offered as an enum",
      JSON.stringify(sheetParams.properties?.["action"]?.enum ?? []) ===
        JSON.stringify(["walk", "run", "idle", "attack", "jump", "cast"]),
      JSON.stringify(sheetParams.properties?.["action"]?.enum));
    check("sheet: anchor is a boolean", sheetParams.properties?.["anchor"]?.type === "boolean");
    check("sheet: poses is a string array",
      sheetParams.properties?.["poses"]?.type === "array" && sheetParams.properties?.["poses"]?.items?.type === "string");
    check("sheet: normalize offers height or none",
      JSON.stringify(sheetParams.properties?.["normalize"]?.enum ?? []) === JSON.stringify(["height", "none"]));

    const sheetValue = (await sheetTool.execute(
      {
        prompt: "一个骑士的行走循环，正侧面",
        provider: "openai-compatible",
        frames: 9,
        cols: 3,
        rows: 3,
        frameSize: 32,
        size: "96x96",
        name: "knight-walk",
      },
      exec,
    )) as {
      files: string[];
      sheet: string;
      frames: string[];
      atlas: string;
      atlasJson: string;
      frameSize: number;
      grid: { cols: number; rows: number; frames: number };
      cellsWithArt: number;
      emptyCells: number[];
      clippedCells: number[];
      scale: number;
      baselineSpread: number;
      veilFraction: number;
      warnings: string[];
    };
    check("sheet: 3x3 cut into nine frames",
      sheetValue.grid.cols === 3 && sheetValue.grid.rows === 3 && sheetValue.frames.length === 9,
      JSON.stringify(sheetValue.grid));
    check("sheet: every cell has art", sheetValue.cellsWithArt === 9 && sheetValue.emptyCells.length === 0,
      `${sheetValue.cellsWithArt} art, empty ${sheetValue.emptyCells.join(",") || "-"}`);
    check("sheet: the veil is measured and floored", sheetValue.veilFraction > 0.5,
      `${(sheetValue.veilFraction * 100).toFixed(1)}%`);
    check("sheet: the frames land on one ground line", sheetValue.baselineSpread === 0, String(sheetValue.baselineSpread));
    check("sheet: a sheet folder is written, frames included",
      sheetValue.files.length === 16, `${sheetValue.files.length} files`);
    check("sheet: the folder holds a preview and a report, not just PNGs",
      sheetValue.files.some((file) => file.endsWith("-anim.gif")) &&
        sheetValue.files.some((file) => file.endsWith("-report.md")) &&
        sheetValue.files.some((file) => file.endsWith("-phaser.json")),
      sheetValue.files.map((file) => path.extname(file)).join(","));
    check("sheet: the atlas JSON sits beside the atlas",
      sheetValue.atlasJson.endsWith("-atlas.json") &&
        sheetValue.atlasJson.replace(/-atlas\.json$/, "-atlas.png") === sheetValue.atlas);
    check("sheet: named by the caller", sheetValue.sheet.includes("knight-walk"), sheetValue.sheet);

    const cleaned = await sharp(sheetValue.sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    check("sheet: the cleaned file's background is really alpha 0", cleaned.data[3] === 0, String(cleaned.data[3]));
    const cleanedMeta = await sharp(sheetValue.sheet).metadata();
    check("sheet: the request asked for the size the plan chose",
      cleanedMeta.width === 96 && cleanedMeta.height === 96, `${cleanedMeta.width}x${cleanedMeta.height}`);
    const frameMeta = await sharp(sheetValue.frames[0] ?? "").metadata();
    check("sheet: each frame is the export canvas", frameMeta.width === 32 && frameMeta.height === 32,
      `${frameMeta.width}x${frameMeta.height}`);
    const atlasMeta = await sharp(sheetValue.atlas).metadata();
    check("sheet: the atlas is one row of frames", atlasMeta.width === 32 * 9 && atlasMeta.height === 32,
      `${atlasMeta.width}x${atlasMeta.height}`);
    const atlasJson = JSON.parse(await readFile(sheetValue.atlasJson, "utf8")) as {
      frames: Array<{ name: string; x: number; width: number; ok: boolean }>;
      generator: { provider: string; prompt: string };
      sheet: { cols: number; rows: number; frames: number };
    };
    check("sheet: the rect table lists every frame with a stride of one canvas",
      atlasJson.frames.length === 9 && atlasJson.frames[1]?.x === 32 && atlasJson.frames.every((one) => one.ok),
      JSON.stringify(atlasJson.frames.slice(0, 2)));
    check("sheet: the rect table records what drew it",
      atlasJson.generator.provider === "openai-compatible" && atlasJson.generator.prompt.includes("3 列"));
    check("sheet: the grid it was asked for is recorded",
      atlasJson.sheet.cols === 3 && atlasJson.sheet.rows === 3 && atlasJson.sheet.frames === 9);

    const sheetRendered = sheetTool.output.render({ prompt: "x", provider: "openai-compatible" }, sheetValue) as Array<{
      type: string;
      text?: string;
    }>;
    const sheetText = sheetRendered[0]?.text ?? "";
    check("sheet render: names the grid and the frames", /9 frames cut from a 3x3 sheet/.test(sheetText), sheetText);
    check("sheet render: says the frames with art", sheetText.includes("frames with art: 9/9"), sheetText);
    check("sheet render: states the ground line it achieved", sheetText.includes("ground line: 31"), sheetText);

    // 4c. A four-way set: one drawing call per facing, right mirrored, everything in one atlas.
    const before4 = calls;
    const setValue = (await sheetTool.execute(
      {
        prompt: "一个骑士的行走循环",
        provider: "openai-compatible",
        frames: 9,
        cols: 3,
        rows: 3,
        frameSize: 32,
        size: "96x96",
        action: "walk",
        directions: ["down", "left", "right", "up"],
        name: "knight-4way",
      },
      exec,
    )) as {
      directions: Array<{ direction: string; label: string; mirrored: boolean; frames: string[]; gif: string; closure: number }>;
      gifs: string[];
      batch: string;
      outlierFrames: string[];
      report: string;
      engineJson: string;
      calls: number;
      atlas: string;
      files: string[];
      warnings: string[];
    };
    check("4-way: every facing is in the result, in the canonical order",
      setValue.directions.map((one) => one.direction).join(",") === "down,left,right,up",
      setValue.directions.map((one) => one.direction).join(","));
    check("4-way: right is a mirror, not a fourth drawing",
      setValue.directions.find((one) => one.direction === "right")?.mirrored === true,
      JSON.stringify(setValue.directions.map((one) => [one.direction, one.mirrored])));
    check("4-way: four facings cost three calls", setValue.calls === 3 && calls - before4 === 3,
      `${setValue.calls} reported, ${calls - before4} requests`);
    check("4-way: each facing has its own frames", setValue.directions.every((one) => one.frames.length === 9),
      setValue.directions.map((one) => one.frames.length).join(","));
    const setAtlas = await sharp(setValue.atlas).metadata();
    check("4-way: the atlas stacks one row per facing", setAtlas.width === 32 * 9 && setAtlas.height === 32 * 4,
      `${setAtlas.width}x${setAtlas.height}`);
    check("4-way: one animated preview per facing", setValue.gifs.length === 4, String(setValue.gifs.length));
    const gifBytes = await readFile(setValue.gifs[0] ?? "");
    check("4-way: the preview really is a GIF", gifBytes.subarray(0, 6).toString("latin1") === "GIF89a",
      `${gifBytes.length} bytes, head ${gifBytes.subarray(0, 6).toString("latin1")}`);
    const setReport = await readFile(setValue.report, "utf8");
    check("4-way: the report names every facing and says which one was mirrored",
      ["## 方向 down", "## 方向 left", "## 方向 right", "## 方向 up"].every((line) => setReport.includes(line)) &&
        /由另一方向水平镜像得到/.test(setReport),
      setReport.split("\n").length + " lines");
    const engine = JSON.parse(await readFile(setValue.engineJson, "utf8")) as {
      frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>;
      meta: { frameTags: Array<{ name: string; from: number; to: number }>; size: { w: number; h: number } };
    };
    check("4-way: the engine table carries one animation per facing",
      engine.meta.frameTags.map((one) => one.name).join(",") === "walk_down,walk_left,walk_right,walk_up",
      engine.meta.frameTags.map((one) => one.name).join(","));
    check("4-way: the engine table's rects are the packed ones",
      Object.keys(engine.frames).length === 36 &&
        engine.frames["walk_right_01"]?.frame.y === 32 * 2 &&
        engine.frames["walk_right_01"]?.frame.x === 0,
      JSON.stringify(engine.frames["walk_right_01"]?.frame));
    check("4-way: every file it reports exists",
      (await Promise.all(setValue.files.map((file) => readFile(file).then(() => true).catch(() => false)))).every(Boolean),
      `${setValue.files.length} files`);

    const inkHeightOf = async (file: string): Promise<number> => {
      const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let top = -1;
      let bottom = -1;
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          if ((data[(y * info.width + x) * 4 + 3] ?? 0) === 0) continue;
          if (top === -1) top = y;
          bottom = y;
          break;
        }
      }
      return top === -1 ? 0 : bottom - top + 1;
    };
    const medianOf = (values: number[]): number => {
      const sorted = [...values].filter((one) => one > 0).sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] ?? 0;
    };
    const facingHeights: number[] = [];
    for (const one of setValue.directions) {
      const heights = await Promise.all(one.frames.map((file) => inkHeightOf(file)));
      facingHeights.push(medianOf(heights));
    }
    check("4-way: every facing is the same size (one shared ink height)",
      new Set(facingHeights).size === 1, facingHeights.join(","));
    check("4-way: the shared height is said out loud",
      /\d+px ink height on every facing, taken from down/.test(setValue.batch), setValue.batch);
    check("4-way: outlier frames are reported as a field, even when empty",
      Array.isArray(setValue.outlierFrames), JSON.stringify(setValue.outlierFrames));
    check("4-way: the report carries the cross-facing table",
      /## 跨方向一致性/.test(setReport) && /统一归一身高/.test(setReport) && /\| 方向 \| 帧高中位 \| 帧宽中位 \|/.test(setReport),
      setReport.split("\n").filter((line) => /^\| (down|left|right|up) \|/.test(line)).join(" / "));

    // 4d. A palette run: the cap is a request argument, and what comes out is capped.
    const palValue = (await sheetTool.execute(
      {
        prompt: "一个骑士的站立",
        provider: "openai-compatible",
        frames: 4,
        cols: 2,
        rows: 2,
        frameSize: 32,
        size: "64x64",
        palette: 6,
        name: "pal-6",
      },
      exec,
    )) as { palette: string; atlas: string; frames: string[]; files: string[] };
    const atlasRaw = await sharp(palValue.atlas).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const distinct = new Set<number>();
    for (let i = 0; i < atlasRaw.data.length; i += 4) {
      if ((atlasRaw.data[i + 3] ?? 0) === 0) continue;
      distinct.add(((atlasRaw.data[i] ?? 0) << 16) | ((atlasRaw.data[i + 1] ?? 0) << 8) | (atlasRaw.data[i + 2] ?? 0));
    }
    check("palette: the run is capped at the colours asked for", distinct.size <= 6, `${distinct.size} colours, cap 6`);
    check("palette: the colours went in as more than that", /\d+ colours for 4 frames, from (?:[7-9]|\d{2,}) down/.test(palValue.palette),
      palValue.palette);
    check("palette: one palette for every frame of the run, not one per frame",
      distinct.size <= 6 && new Set(palValue.frames).size === palValue.frames.length,
      `${distinct.size} colours across ${palValue.frames.length} frames`);

    // 4e. The grid that came back is not always the grid that was asked for: the fixture draws three
    // figures per row, the request says two, and the slicer has to follow the drawing.
    const misgrid = (await sheetTool.execute(
      {
        prompt: "一个骑士的站立",
        provider: "openai-compatible",
        frames: 4,
        cols: 2,
        rows: 2,
        frameSize: 32,
        size: "96x96",
        name: "misgrid",
      },
      exec,
    )) as { frames: string[]; warnings: string[]; atlas: string; palette: string };
    check("palette: a call that asks for no cap leaves the colours alone", misgrid.palette === "", JSON.stringify(misgrid.palette));
    check("grid: a sheet drawn three across is sliced three across, not two",
      misgrid.frames.length === 6, String(misgrid.frames.length));
    check("grid: the disagreement is said out loud rather than silently reinterpreted",
      misgrid.warnings.some((line) => /the sheet holds 3 figures per row \(3\/3\), not the 2 asked for/.test(line)),
      misgrid.warnings.filter((line) => line.startsWith("grid:")).join(" / "));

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

    // 6b. The settings page's routes: one registration per path (a second one is refused by the
    //     harness and used to leave POST silently unrouted), and a save that really reaches the disk.
    const conn = fakeConnection();
    const routeDir = await mkdtemp(path.join(os.tmpdir(), "sprite-provider-routes-"));
    const routeFile = path.join(routeDir, "settings.json");
    process.env.SPRITE_PROVIDER_CONFIG = routeFile;
    clear();
    apply(fakeContext([], conn.registry), config({ providers: ["qwen"], sheet: { frames: 8 } }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const keys = [...conn.routes.keys()].sort();
    check(
      "routes: config read+write and the key test, each registered once",
      keys.join(",") === "GET /api/sprite-provider/config,POST /api/sprite-provider/config,POST /api/sprite-provider/test",
      keys.join(","),
    );
    const configRoute = conn.routes.get("POST /api/sprite-provider/config");
    const readRoute = conn.routes.get("GET /api/sprite-provider/config");
    const read = (await readRoute?.fetch({ method: "GET" })) as Response;
    const readBody = (await read.json()) as { ok?: boolean; config?: { sheet?: { frames?: number; palette?: number } } };
    check("routes: GET answers with settings", readBody.ok === true && readBody.config?.sheet?.frames === 8);
    check("routes: GET answers with the palette too, default 0",
      readBody.config?.sheet?.palette === 0, String(readBody.config?.sheet?.palette));
    const saved = (await configRoute?.fetch({
      method: "POST",
      json: async () => ({ patch: { sheet: { frames: 6, palette: 24 } } }),
    })) as Response;
    const savedBody = (await saved.json()) as { ok?: boolean; config?: { sheet?: { frames?: number; palette?: number } } };
    check("routes: POST replies with the saved settings", savedBody.ok === true && savedBody.config?.sheet?.frames === 6);
    check("routes: a palette saved by the panel comes back as saved", savedBody.config?.sheet?.palette === 24,
      String(savedBody.config?.sheet?.palette));
    const onDisk = JSON.parse(await readFile(routeFile, "utf8")) as { sheet?: { frames?: number; palette?: number } };
    check("routes: POST wrote the file", onDisk.sheet?.frames === 6, JSON.stringify(onDisk));
    check("routes: the palette is on disk, so a fresh process reads the same cap", onDisk.sheet?.palette === 24,
      JSON.stringify(onDisk.sheet));
    // The page's "检测 CLI" button: an explicit command is resolved without spawning anything, so this
    // asserts the whole hop (route → locateCli → how it was found) on a machine with no Python.
    const stubPath = path.join(routeDir, "stub.mjs");
    await writeFile(stubPath, "process.exit(0);\n", "utf8");
    await configRoute?.fetch({
      method: "POST",
      json: async () => ({ patch: { cli: { command: `"${process.execPath}" "${stubPath}"`, timeoutMs: 5000 } } }),
    });
    const cliTested = (await conn.routes.get("POST /api/sprite-provider/test")?.fetch({
      method: "POST",
      json: async () => ({ provider: "cli" }),
    })) as Response;
    const cliTestBody = (await cliTested.json()) as { ok?: boolean; provider?: string; detail?: string };
    check(
      "routes: the CLI test answers with how it was found",
      cliTestBody.ok === true && cliTestBody.provider === "cli" && /设置里指定/.test(cliTestBody.detail ?? ""),
      cliTestBody.detail,
    );
    delete process.env.SPRITE_PROVIDER_CONFIG;
    await rm(routeDir, { recursive: true, force: true });

    // 7. The package itself is loadable by a profile: a `main`, a bundle patch, and a patch that inserts
    //    this very package under the plugin's own id. A DSH profile reads exactly these three fields.
    const manifest = JSON.parse(await readFile(path.join(HERE, "..", "package.json"), "utf8")) as {
      name: string;
      main?: string;
      exports?: Record<string, string>;
      files?: string[];
      dsh?: { bundle?: { patch?: string } };
      dependencies?: Record<string, string>;
    };
    const patchText = await readFile(path.join(HERE, "..", "cordis.patch.yml"), "utf8");
    check("package: main is the built plugin", manifest.main === "./dist/hosts/dsh/index.js", manifest.main);
    check("package: exports the plugin entry", manifest.exports?.["."] === manifest.main);
    check("package: ships its bundle patch", manifest.dsh?.bundle?.patch === "./cordis.patch.yml");
    check("package: the patch is packaged", manifest.files?.includes("cordis.patch.yml") === true);
    check("package: the build is packaged", manifest.files?.includes("dist") === true);
    check("patch: inserts this package under the plugin id",
      new RegExp(`id:\\s*${pluginName}\\n\\s*name:\\s*${manifest.name}`).test(patchText));
    check("patch: carries no credential",
      !/sk-|api[_-]?key:\s*["']?[A-Za-z0-9]/.test(patchText.replace(/ApiKey: ""/g, "")));

    // 8. Nothing this package ships imports a host package at runtime. A plugin is mounted out of the
    //    profile's node_modules, where `@deepseek-ai/*` does not resolve; only npm-published leaves do.
    // The rule is "npm-published leaves only", so the allowlist IS the manifest's runtime dependencies:
    // a package this plugin declares is installable into the profile; a host-only one is not.
    // `gifenc` is the exception: it is a devDependency because `scripts/bundle-dsh.mjs` compiles it into
    // the entry point, so nothing of it is resolved from a node_modules at runtime.
    const allowedBare = new Set([...Object.keys(manifest.dependencies ?? {}), "gifenc"]);
    const offenders: string[] = [];
    for (const dir of ["core", "hosts"]) {
      for (const file of await walk(path.join(HERE, "..", "src", dir))) {
        if (!file.endsWith(".ts")) continue;
        // `import type` is erased by the compiler, so it never reaches the profile's module graph.
        const text = (await readFile(file, "utf8")).replace(/import\s+type\s+\{[^}]*\}\s+from\s+"[^"]+";?/g, "");
        for (const match of text.matchAll(/from\s+"([^"]+)"/g)) {
          const specifier = match[1] ?? "";
          if (specifier.startsWith(".") || specifier.startsWith("node:")) continue;
          if (allowedBare.has(specifier)) continue;
          offenders.push(`${path.relative(path.join(HERE, ".."), file)}: ${specifier}`);
        }
      }
    }
    check("runtime imports: npm-published leaves only", offenders.length === 0, offenders.join(", "));
    const manifestDeps = Object.keys((JSON.parse(await readFile(path.join(HERE, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies);
    check(
      "runtime imports: every bare import is a declared dependency",
      // `gifenc` is compiled into the bundle, so it is deliberately absent from `dependencies`.
      [...allowedBare].filter((one) => one !== "gifenc").every((one) => manifestDeps.includes(one)),
      manifestDeps.join(","),
    );

    // 9. The host file never builds a request: no fetch, no vendor call, no provider transport import.
    const host = await readFile(path.join(HERE, "..", "src", "hosts", "dsh", "index.ts"), "utf8");
    check("host: no fetch(", !/\bfetch\s*\(/.test(host));
    check("host: no vendor address", !/https?:\/\/(?!127\.0\.0\.1)/.test(host));
    check("host: no provider transport import", !/from ".*(http|providers)/.test(host));
    // The Python door lives in `core/cli.ts` and nowhere else: the host hands it an argv, and the only
    // spawn in this repository says `shell: false`.
    const cliCore = await readFile(path.join(HERE, "..", "src", "core", "cli.ts"), "utf8");
    check("cli core: spawns without a shell", /shell:\s*false/.test(cliCore));
    check("cli core: the only spawn is in core/cli.ts", !/\bspawn(Sync)?\s*\(/.test(host));
    const panel = await readFile(path.join(HERE, "..", "src", "hosts", "dsh", "client.js"), "utf8");
    check("panel: a card for the optional CLI", /card\("cli"/.test(panel) && /sprite-gen CLI/.test(panel));
    // The CLI box is only real if the same save that writes everything else writes it too: it was left out
    // of the patch until 0.6.2, so a typed repository root was answered with the old one and repainted back.
    const patchBlock = panel.slice(panel.indexOf("const patch = {"), panel.indexOf("// A key box is only sent"));
    check("panel: the save patch carries the CLI section", /cli:\s*\{/.test(patchBlock) && /root:/.test(patchBlock));
    check("panel: CLI edits go through one helper", /editCli\(/.test(panel) && !/next\.cli\.\w+\s*=/.test(panel));
    // The page states what a field does and its default, not how the plugin feels about it: the asides that
    // used to sit under buttons ("（不花钱）", "只导入包…不计费") are gone and must not creep back.
    check(
      "panel: no cost-aside chatter under the controls",
      !/不花钱|不计费|不用重启|随便填|一句话让它/.test(panel),
    );
    // A button's answer is drawn in the card that owns the button. It used to be rendered once, in the
    // footer, which on this page is a full screen below the 测试连接 you just pressed (2026-01).
    check("panel: each probe renders its own result line", /resultOf\(one\.id\)/.test(panel) && /resultOf\("cli"\)/.test(panel));
    const footer = panel.slice(panel.indexOf("style: S.footer"));
    check("panel: the footer does not double-report a probe", !/tested\.provider/.test(footer));
    // Edits happen at the top of a page several screens tall; the save bar has to stay reachable.
    // The style itself lives in the S table, not at the usage site.
    const footerStyle = panel.slice(panel.indexOf("footer: {"), panel.indexOf("footer: {") + 600);
    check(
      "panel: the save bar sticks to the viewport",
      /position:\s*"sticky"/.test(footerStyle) && /bottom:\s*"0"/.test(footerStyle),
    );
    // The palette cap is a per-run default, so it belongs with the other sheet defaults and must be part
    // of the patch — a field with no patch entry is a field the page cannot save.
    check("panel: the sheet card offers the palette cap", /颜色数上限（palette）/.test(panel));
    check("panel: the palette cap is sent on save, 0 included",
      /palette:\s*Number\(draft\.sheet\.palette\)\s*\|\|\s*0/.test(panel));
    // "未设置 · 来源：环境变量" read as a contradiction. The line must name the variable instead.
    check("panel: an environment key is named, not called unset",
      /来源：环境变量/.test(panel) && !/未设置 · 来源/.test(panel));
    // A key that is set has to look set. A password box with nothing in it reads as "no credentials"
    // even when the variable supplies one, so the card shows the mask as text — and as text it can be
    // made unselectable, which an input's value cannot (2026-01).
    check("panel: a set key shows as a mask, not as an empty box",
      /slot\.apiKeySet && !replacing\[one\.id\]/.test(panel) && /S\.keyBox/.test(panel) && /userSelect:\s*"none"/.test(panel));
    check("panel: the masked key is not copyable from the page",
      !/apiKey.*select\(\)/i.test(panel) && /cursor:\s*"default"/.test(panel.slice(panel.indexOf("S.keyValue = {"))));
    // The mask and the input share one box, switched by "更换": stacking the input under the mask read
    // as two separate key fields (2026-01, user report).
    check("panel: one key box, not a mask stacked on an input",
      (panel.match(/slot\.apiKeySet && !replacing\[one\.id\]/g) ?? []).length === 1
        && /setReplacing\(\{ \.\.\.replacing, \[one\.id\]: true \}\)/.test(panel)
        && /children: "更换"/.test(panel));
    // Endpoint and model are filled with what a call would use; the dimmed style marks a value nobody
    // typed. It must be derived from `input`, or the box loses its border and padding and reads as
    // broken instead of as a default (2026-01, user report).
    check("panel: endpoint and model boxes show the default instead of a placeholder",
      /S\.inputDefault = \{ \.\.\.S\.input, color: C\.dim \}/.test(panel)
        && /baseUrlInherited/.test(panel) && /modelInherited/.test(panel));
    // Where the value came from is a chip beside the label, not a third line of explanation.
    check("panel: a field says 默认 or 已保存 beside its label",
      /aside: slot\.modelInherited \? "默认" : slot\.model \? "已保存" : "可选"/.test(panel)
        && /aside: slot\.baseUrlInherited \? "默认" : "已保存"/.test(panel)
        && !/已自定义/.test(panel)
        && !/默认值，改了就按你填的/.test(panel));
    // Showing a default is not the same as storing it: a save sends an endpoint or model only for the
    // boxes someone typed into, or every untouched install would pin today's default into the file.
    check("panel: an untouched endpoint is not written into the file",
      /touched\.current\[id \+ "\.baseUrl"\]/.test(panel) && /touched\.current\[id \+ "\.model"\]/.test(panel));
    const entrySource = await readFile(new URL("../src/hosts/dsh/index.ts", import.meta.url), "utf8");
    // "测试连接" answers one question — would a call work — and a call needs a key, so the verdict leads
    // with whether a key was found and where from, before the endpoint gets a say.
    check("panel: the test answers the key first",
      /const keyOf = \(one: ProviderName\) => keyNote\(now, stored\(\), one\);/.test(entrySource)
        && /Key 已读到（环境变量 \$\{env\}）/.test(entrySource)
        && /读不到 Key：设置页没填、profile 没配、环境变量 \$\{env\} 也没有/.test(entrySource));
    check("panel: every provider card reports its key, doubao included",
      (entrySource.match(/keyOf\("(qwen|openai-compatible|doubao)"\)/g) ?? []).length === 3);
    check("panel: a probe answer repaints the key line from the same read",
      /config: publicSettings\(now, stored\(\)\)/.test(entrySource) && /answer\.config\.keySource/.test(panel));
    const probeSource = await readFile(new URL("../src/core/probe.ts", import.meta.url), "utf8");
    check("panel: an endpoint that takes no key is still tested",
      /allowNoKey = false/.test(probeSource) && /未用 Key/.test(probeSource));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workDir, { recursive: true, force: true });
    clear();
  }

  // Installing used to mean "copy dist, keep node_modules/gifenc inside the package, and hope sharp
  // still resolves from the host profile". The entry point is bundled (2026-01) so the package folder
  // runs with no node_modules of its own; these assertions keep it that way, and go one step further:
  // the image codec is ours now, so the bundle imports nothing but the config schema, and installing
  // it costs pnpm a single package instead of a 30 MB native tree.
  const bundleDir = path.resolve(HERE, "..");
  const bundleFile = path.join(bundleDir, "dist/hosts/dsh/index.js");
  if (await stat(bundleFile).then(() => true).catch(() => false)) {
    const bundle = await readFile(bundleFile, "utf8");
    check(
      "bundle: gifenc is compiled in, not required at runtime",
      !/from\s+["']gifenc["']|require\(["']gifenc["']\)/.test(bundle),
    );
    const hostImports = [...bundle.matchAll(/^import\s[^;]*?from\s+["']([^"']+)["']/gm)]
      .map((one) => one[1])
      .filter((one) => one && !one.startsWith("node:"));
    check(
      "bundle: the only non-builtin import is the config schema",
      hostImports.every((one) => one === "@deepseek-ai/schemastery"),
      hostImports.join(", "),
    );
  }
  const bundleManifest = JSON.parse(await readFile(path.join(bundleDir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };
  check(
    "package: gifenc is a build-time dependency only",
    !bundleManifest.dependencies?.["gifenc"] && !!bundleManifest.devDependencies?.["gifenc"],
  );
  check(
    "package: build bundles the entry point",
    /scripts\/bundle-dsh\.mjs/.test(bundleManifest.scripts?.["build"] ?? ""),
  );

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
