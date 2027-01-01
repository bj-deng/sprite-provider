/**
 * The gate for the generic OpenAI-compatible provider — at zero cost by default.
 *
 * Two modes, and the script says which one it is in:
 *
 *  - **stub** (no `OPENAI_COMPAT_BASE_URL`): a real HTTP server on loopback answers one real transparent
 *    PNG, and the provider is driven through it exactly as it would be through a remote endpoint. This
 *    proves the request shape, the transport, the write and the alpha measurement. It proves nothing
 *    about a model, and the script says so rather than implying otherwise.
 *  - **live** (`OPENAI_COMPAT_BASE_URL` set): the configured endpoint is called for real. It may be
 *    billed per call — the point of the compatible layer is that a local endpoint costs nothing and a
 *    hosted one does, and only the configuration knows which this is.
 *
 * `hasAlpha !== true` is a hard failure in both modes, as in scripts/verify-qwen.ts: without a genuinely
 * transparent file there is nothing for a host to deliver.
 *
 * `npm run verify:compat`
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import { ProviderError, bootstrap, resolve } from "../src/core/index.js";
import { loadOpenAICompatibleConfig } from "../src/core/config.js";

const PROMPT = "一个红色药水图标";
const OUT_DIR = path.resolve("output");
const OUT_FILE = path.join(OUT_DIR, "compat-test.png");

interface AlphaReport {
  file: string;
  hasAlpha: boolean;
  width: number;
  height: number;
  channels: number;
  format: string;
  bytes: number;
  transparentPixelRatio: number;
}

async function inspect(file: string): Promise<AlphaReport> {
  const image = sharp(file);
  const meta = await image.metadata();
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  let transparent = 0;
  if (info.channels === 4) {
    for (let i = 3; i < data.length; i += 4) if (data[i] === 0) transparent += 1;
  }
  const pixels = info.width * info.height;
  return {
    file,
    hasAlpha: meta.hasAlpha === true,
    width: meta.width,
    height: meta.height,
    channels: meta.channels,
    format: meta.format,
    bytes: (await stat(file)).size,
    transparentPixelRatio: pixels === 0 ? 0 : Number((transparent / pixels).toFixed(4)),
  };
}

/** A 32×32 figure: an opaque block on a fully transparent field, the shape a sprite needs. */
async function stubPng(): Promise<Buffer> {
  const width = 32;
  const height = 32;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const subject = x >= 8 && x < 24 && y >= 8 && y < 24;
      raw[i] = 210;
      raw[i + 1] = 45;
      raw[i + 2] = 45;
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

async function main(): Promise<number> {
  const configured = (process.env["OPENAI_COMPAT_BASE_URL"] ?? "").trim();
  const mode = configured ? "live" : "stub";

  // 1. Preconditions. In stub mode the endpoint is the loopback server, so only the key rules apply.
  let server: ReturnType<typeof createServer> | undefined;
  let baseUrl = configured;
  let tempDir: string | undefined;
  if (!configured) {
    const png = await stubPng();
    let calls = 0;
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      void (async () => {
        await readBody(req);
        calls += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ created: 1, data: [{ b64_json: png.toString("base64") }] }));
      })();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://${(server.address() as AddressInfo).address}:${(server.address() as AddressInfo).port}/v1`;
    tempDir = path.join(os.tmpdir(), `compat-verify-${Date.now().toString(36)}`);
    process.env["OPENAI_COMPAT_BASE_URL"] = baseUrl;
    if (!process.env["OPENAI_COMPAT_API_KEY"] && process.env["OPENAI_COMPAT_ALLOW_NO_KEY"] !== "1") {
      // The stub needs no key; say it is the stub's own exemption, not a keyless endpoint being inferred.
      process.env["OPENAI_COMPAT_ALLOW_NO_KEY"] = "1";
    }
  }

  let config;
  try {
    config = loadOpenAICompatibleConfig();
  } catch (err) {
    const pe = err as ProviderError;
    console.error(
      JSON.stringify(
        { ok: false, mode, stage: "precondition", reason: pe.message },
        null,
        2,
      ),
    );
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    return 1;
  }

  let report: AlphaReport;
  let result;
  try {
    // 2. Through the registry, as a host would: bootstrap registers, resolve finds it by name.
    bootstrap({ providers: ["openai-compatible"] });
    const provider = resolve("openai-compatible");
    await mkdir(OUT_DIR, { recursive: true });
    result = await provider.generate({
      provider: "openai-compatible",
      prompt: PROMPT,
      transparent: true,
      size: "1024x1024",
      outputDir: OUT_DIR,
    });

    // 3. The file the provider says it wrote is the file measured here: no placeholder path.
    const file = result.files[0];
    if (!file) throw new Error("openai-compatible: no file was returned");
    report = await inspect(file);
  } catch (err) {
    const pe = err as ProviderError;
    console.error(
      JSON.stringify(
        {
          ok: false,
          mode,
          stage: "generate",
          endpoint: config.baseUrl,
          code: pe.code,
          reason: pe.message ?? String(err),
          detail: pe.detail,
        },
        null,
        2,
      ),
    );
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
    return 1;
  } finally {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }

  const ok = report.hasAlpha === true && report.transparentPixelRatio > 0;
  console.log(
    JSON.stringify(
      {
        ok,
        mode,
        endpoint: config.baseUrl,
        model: result.model,
        modelSource: config.source.model,
        transparent: result.transparent,
        images: result.files.length,
        alpha: report,
        warnings: result.warnings ?? [],
        note:
          mode === "stub"
            ? "本地 stub 端点：证明了请求形状、落盘与 alpha 测量，不证明任何模型的出图行为。要验证真端点，设置 OPENAI_COMPAT_BASE_URL（可能计费）。"
            : "真端点：本结果来自配置的 OpenAI 兼容端点，按该端点的计费规则收费。",
      },
      null,
      2,
    ),
  );
  if (!ok) {
    console.error(
      "\nverify:compat FAILED: the file has no usable alpha channel — a host that needs transparency cannot use this endpoint.",
    );
  }
  return ok ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
