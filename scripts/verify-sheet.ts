/**
 * Live sprite-sheet gate: a real provider call, a real sheet, cut and measured.
 *
 * Offline checks prove the maths; this proves the pipeline against a model that actually draws.
 * Nothing is asserted about taste — what it prints is what the sheet turned out to be: cells with art,
 * baseline drift before and after, the veil it had to floor, the worst pair of frames by overlap.
 *
 * `DASHSCOPE_API_KEY=sk-... npm run verify:sheet -- --frames 8 --frameSize 128`
 * `... -- --directions 4 --name knight-4way` draws a four-way set (one billed call per facing).
 * `... -- --palette 24` maps the whole run onto one 24-colour palette; `-- --repair` holds a neighbour frame where one measures as an outlier; `--no-harmonize` turns
 * off the shared ink height that keeps the four facings the same size.
 */
import path from "node:path";

import { bootstrap } from "../src/core/index.js";
import { generateSpriteSheet } from "../src/core/sheet-run.js";

const argv = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (argv[i + 1] ?? fallback);
};

const frames = Number(arg("frames", "8"));
const frameSize = Number(arg("frameSize", "128"));
const provider = arg("provider", "qwen");
const size = arg("size", "");
const name = arg("name", `sheet-${frames}f`);
const prompt =
  arg("prompt", "") ||
  "一个灰蓝色铠甲小骑士的行走循环（walk cycle），正侧面视角，16 位像素风";

async function main(): Promise<number> {
  bootstrap({ providers: [provider as "qwen" | "doubao" | "openai-compatible"] });
  const result = await generateSpriteSheet({
    prompt,
    provider,
    frames,
    frameSize,
    outputDir: path.resolve("output"),
    name,
    ...(size === "" ? {} : { size }),
    ...(arg("action", "") === "" ? {} : { action: arg("action", "walk") as never }),
    ...(argv.includes("--anchor") ? { anchor: true } : {}),
    ...(arg("normalize", "height") === "none" ? { normalize: "none" as const } : {}),
    ...(arg("directions", "") === "" ? {} : { directions: arg("directions", "4").split(",").map((one) => one.trim()) }),
    ...(argv.includes("--no-engine") ? { engineJson: false } : {}),
    ...(argv.includes("--no-harmonize") ? { harmonize: false } : {}),
    ...(argv.includes("--repair") ? { repairOutliers: true } : {}),
    ...(arg("palette", "0") === "0" ? {} : { palette: Number(arg("palette", "0")) }),
  });

  const m = result.measurements;
  console.log(`provider: ${result.provider} (${result.model})`);
  console.log(`ask: ${prompt}`);
  if (result.anchor !== null) console.log(`anchor: ${result.anchor}`);
  if (result.poses.length > 0) console.log(`poses: ${result.poses.length} named cells, first: ${result.poses[0]?.slice(0, 24)}…`);
  console.log(`sheet: ${m.sheetSize.width}x${m.sheetSize.height}, grid ${m.grid.cols}x${m.grid.rows}, cell ${m.cellSize.width}x${m.cellSize.height}`);
  console.log(`veil: ${(m.veil.fraction * 100).toFixed(1)}% at median alpha ${m.veil.median} -> floored ${m.veil.floored} px (alpha 0 was ${(m.veil.zeroFraction * 100).toFixed(2)}%)`);
  console.log(`cells with art: ${m.grid.frames - m.empty.length}/${m.grid.frames}, empty: ${m.empty.join(",") || "-"}, clipped: ${m.clipped.join(",") || "-"}`);
  console.log(`drift before align: baseline ${m.baselineSpread}px, height ${m.heightSpread}px, width ${m.widthSpread}px`);
  console.log(`ground line after align: ${[...new Set(m.bottoms)].join(",")} (one value means aligned)`);
  console.log(`scales per frame: ${m.scales.join(", ")}`);
  console.log(`scale: ${m.scale.toFixed(3)}, pose overlap min/mean: ${m.consistency.min}/${m.consistency.mean} ${m.consistency.worst ? `(worst pair ${m.consistency.worst.join("-")})` : ""}`);
  console.log(`identity overlap (head+torso) min/mean: ${m.consistency.bodyMin}/${m.consistency.bodyMean}`);
  console.log(`coverage per frame: ${m.coverage.map((one) => (one * 100).toFixed(1) + "%").join(" ")}`);
  console.log(`sheet: ${result.sheet}`);
  console.log(`atlas: ${result.atlas}`);
  console.log(`atlas json: ${result.atlasJson}`);
  if (result.contact !== null) console.log(`contact: ${result.contact}`);
  console.log(`calls billed: ${m.calls}`);
  if (m.batch.harmonize) console.log(`size: every facing normalized to ${m.batch.targetHeight}px ink height (from ${m.batch.source})`);
  for (const one of m.regrid) {
    console.log(`regrid: ${one.direction} drew ${one.detected.join("/")} per row, not ${one.requested} — sliced by what was drawn`);
  }
  if (m.palette !== null) {
    console.log(
      `palette: ${m.palette.frames} frames on ${m.palette.colors} colours (asked ${m.palette.requested}) — ` +
        `${m.palette.before} colours in, ${(m.palette.movedFraction * 100).toFixed(1)}% of pixels moved, ` +
        `worst single-channel shift ${m.palette.maxShift}/255`,
    );
  }
  if (m.outliers.length > 0) {
    console.log(`outlier frames: ${m.outliers.map((one) => `${one.direction}_${one.index}(${one.kind})`).join(", ")}`);
  }
  for (const fix of m.repairs) console.log(`repair: ${fix}`);
  for (const one of result.directions) {
    console.log(
      `direction ${one.direction}${one.mirrored ? " (mirrored)" : ""}: ${one.frames.length} frames, ` +
        `closure ${(one.loop.closure * 100).toFixed(0)}%, steps ${one.loop.minStep}-${one.loop.maxStep}` +
        (one.gif === null ? "" : `, gif ${one.gif}`),
    );
  }
  if (result.report !== null) console.log(`report: ${result.report}`);
  if (result.engineJson !== null) console.log(`engine json: ${result.engineJson}`);
  console.log(`frames: ${result.frames.length}`);
  for (const warning of result.warnings) console.log(`warning: ${warning}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
