/**
 * The gate: generate one transparent PNG with the qwen provider and prove the alpha
 * channel is really there.
 *
 * `hasAlpha !== true` is a hard failure: without a genuinely transparent file from the
 * live endpoint, wrapping this in a host plugin is pointless. Nothing here fakes a
 * result — with no API key the script stops instead of drawing a placeholder.
 */
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { ProviderError, bootstrap, resolve } from "../src/core/index.js";
import { loadQwenConfig } from "../src/core/config.js";

// Deliberately says nothing about transparency: the provider adds that sentence and
// reports it, and the gate is whether the model then honours it.
const PROMPT = "一个红色药水图标";
const SIZE = "1024x1024";
const OUT_DIR = path.resolve("output");
const OUT_FILE = path.join(OUT_DIR, "qwen-test.png");

interface AlphaReport {
  file: string;
  hasAlpha: boolean;
  width: number;
  height: number;
  channels: number;
  format: string;
  bytes: number;
  /** Share of fully transparent pixels: 0 means "alpha channel present but unused". */
  transparentPixelRatio: number;
}

async function inspect(file: string): Promise<AlphaReport> {
  const image = sharp(file);
  const meta = await image.metadata();
  // A metadata flag alone can be optimistic, so count the pixels too.
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const channels = info.channels;
  let transparent = 0;
  if (channels === 4) {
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

async function main(): Promise<number> {
  // 1. Preconditions, said out loud rather than discovered as a 401 later.
  let config;
  try {
    config = loadQwenConfig();
  } catch (err) {
    const pe = err as ProviderError;
    console.error(
      JSON.stringify(
        {
          ok: false,
          stage: "precondition",
          reason: pe.message,
          hint: "export DASHSCOPE_API_KEY=... and run again (never commit the key).",
        },
        null,
        2,
      ),
    );
    return 1;
  }

  console.error(
    `[verify-qwen] model=${config.model} baseUrl=${config.baseUrl} ` +
      `keyFrom=${config.source.apiKey} endpointFrom=${config.source.baseUrl}`,
  );

  // 2. Generate through the unified interface only.
  bootstrap();
  const provider = resolve("qwen");
  const result = await provider.generate({
    provider: "qwen",
    prompt: PROMPT,
    size: SIZE,
    transparent: true,
    outputDir: OUT_DIR,
  });

  const first = result.files[0];
  if (!first) throw new Error("qwen returned no files");

  // 3. The required file name, so the check is reproducible across runs.
  await mkdir(OUT_DIR, { recursive: true });
  await copyFile(first, OUT_FILE);

  // 4. Prove alpha, and count it.
  const report = await inspect(OUT_FILE);
  const ok = report.hasAlpha && report.transparentPixelRatio > 0;

  console.log(
    JSON.stringify(
      {
        ok,
        provider: result.provider,
        model: result.model,
        requestedTransparent: true,
        transparent: result.transparent,
        warnings: result.warnings ?? [],
        generated: result.files,
        checked: report,
      },
      null,
      2,
    ),
  );

  if (!report.hasAlpha) {
    console.error(
      "[verify-qwen] FAIL: hasAlpha !== true — the endpoint did not return an RGBA PNG. " +
        "Do not continue to the host plugin (and do not treat later stages as meaningful).",
    );
    return 1;
  }
  if (report.transparentPixelRatio === 0) {
    console.error(
      "[verify-qwen] FAIL: the file has an alpha channel but no transparent pixel: " +
        "force_rgba was accepted, the background was not removed. Say in the prompt which " +
        "regions are transparent (TRANSPARENT_SENTENCE in src/core/providers/qwen.ts), or pick " +
        "a subject the model draws on its own alpha.",
    );
    return 1;
  }
  console.error("[verify-qwen] PASS: real RGBA PNG with transparent pixels.");
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    if (err instanceof ProviderError) {
      console.error(JSON.stringify({ ok: false, ...err.toJSON() }, null, 2));
    } else {
      console.error(JSON.stringify({ ok: false, error: (err as Error).message }, null, 2));
    }
    process.exit(1);
  });
