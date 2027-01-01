/**
 * Offline check for the sprite-sheet pipeline — deterministic, no key, no network.
 *
 * The sheet is generated here from known rectangles, so every number the pipeline reports can be
 * compared against the truth that drew it: a 3x3 grid whose figure sits 20px lower in each row (the
 * drift the live model showed), a veil at alpha 5 over the whole canvas (what qwen-image-3.5 actually
 * answers), one cell knowingly empty, one figure knowingly wider than its cell. Then the pipeline has
 * to find all of it, floor the veil, align the baselines, and keep the frames on a pixel grid.
 *
 * `npm run check:sheet`
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import {
  alphaIoU,
  ACTION_POSES,
  buildSheetPrompt,
  cleanAlpha,
  composeFrames,
  contactSheet,
  decodePng,
  encodePng,
  frameConsistency,
  frameSpreadFacts,
  gridFor,
  measureAlpha,
  packAtlas,
  planSheetSize,
  posesFor,
  sliceSheet,
  snapScale,
  stemFor,
  type Decoded,
} from "../src/core/sheet.js";

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const checks: Check[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail });
}

/** A synthetic sheet: filled rectangles at known offsets, over a veil at `veil` alpha. */
function synthSheet(opts: {
  size: number;
  grid: { cols: number; rows: number };
  /** Per-cell figure: [inset, width, height, bottomGap]; null leaves the cell empty. */
  figures: Array<[number, number, number, number] | null>;
  veil: number;
  color?: [number, number, number];
}): Decoded {
  const { size, grid, figures, veil } = opts;
  const color = opts.color ?? [70, 90, 120];
  const data = new Uint8Array(size * size * 4);
  const cell = Math.floor(size / Math.max(grid.cols, grid.rows));
  for (let p = 0; p < size * size; p++) {
    const i = p * 4;
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = veil;
  }
  for (const [index, figure] of figures.entries()) {
    if (figure === null) continue;
    const col = index % grid.cols;
    const row = Math.floor(index / grid.cols);
    const [inset, width, height, bottomGap] = figure;
    const x0 = col * cell + inset;
    const y0 = row * cell + cell - bottomGap - height;
    for (let y = y0; y < y0 + height; y++) {
      for (let x = x0; x < x0 + width; x++) {
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const i = (y * size + x) * 4;
        data[i] = color[0];
        data[i + 1] = color[1];
        data[i + 2] = color[2];
        data[i + 3] = 255;
      }
    }
  }
  return { data, width: size, height: size };
}

async function main(): Promise<number> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "sprite-sheet-check-"));
  try {
    // --- grid maths ----------------------------------------------------------------------
    const g9 = gridFor(9);
    check("grid: 9 frames is 3x3", g9.cols === 3 && g9.rows === 3);
    const g6 = gridFor(6);
    check("grid: 6 frames is 3x2 (no wasted cell, landscape)", g6.cols === 3 && g6.rows === 2, `${g6.cols}x${g6.rows}`);
    const g8 = gridFor(8);
    check("grid: 8 frames wastes no cell", g8.cols * g8.rows === 8, `${g8.cols}x${g8.rows}`);
    const strip = gridFor(6, { layout: "strip" });
    check("grid: strip is one row", strip.cols === 6 && strip.rows === 1);
    const forced = gridFor(4, { cols: 2, rows: 2 });
    check("grid: explicit cols/rows is respected", forced.cols === 2 && forced.rows === 2);
    let threw = false;
    try {
      gridFor(9, { cols: 2, rows: 2 });
    } catch {
      threw = true;
    }
    check("grid: a grid too small for the frames throws instead of dropping frames", threw);

    // --- size planning -------------------------------------------------------------------
    const plan = planSheetSize(g9, 128, "qwen");
    check("size: 3x3 on qwen is 2016x2016 with 672px cells", plan.size === "2016x2016" && plan.cell === 672, plan.size);
    check("size: sides stay within the endpoint's 2048 limit", plan.width <= 2048 && plan.height <= 2048);
    const planLocal = planSheetSize(g9, 128, "openai-compatible");
    check("size: a local endpoint is asked for no more than 1024", planLocal.width <= 1024 && planLocal.height <= 1024, planLocal.size);
    const planStrip = planSheetSize(gridFor(4, { layout: "strip" }), 128, "qwen");
    check("size: a strip keeps the short side at or above 512", planStrip.height >= 512, planStrip.size);

    // --- prompt --------------------------------------------------------------------------
    const prompt = buildSheetPrompt("一个骑士的行走循环", g9);
    check("prompt: the ask survives", prompt.startsWith("一个骑士的行走循环"));
    check("prompt: the counts are named", prompt.includes("3 列") && prompt.includes("9 格"));
    check("prompt: transparency is named", /alpha 0/.test(prompt));
    check("prompt: what not to draw is named", /分隔线/.test(prompt) && /文字/.test(prompt));
    check("prompt: the character is told to sit at about 65% of the cell height", /65%/.test(prompt));

    const walk = posesFor("walk", 8);
    check("poses: a walk is eight scripted keys", walk.length === 8 && ACTION_POSES.walk.length === 8, `${walk.length}`);
    check("poses: a shorter sheet samples the script instead of repeating one line",
      new Set(posesFor("walk", 4)).size === 4, posesFor("walk", 4).join(" | "));
    check("poses: a longer sheet stretches it and still fills every cell", posesFor("run", 11).length === 11);
    const posedPrompt = buildSheetPrompt("一个骑士的行走循环", g9, walk);
    check("prompt: every cell's pose is named in order",
      posedPrompt.includes("第 1 格：") && posedPrompt.includes("第 9 格：") === false &&
        posedPrompt.includes("第 8 格："),
      String(posedPrompt.split("\n").length));

    // --- alpha ---------------------------------------------------------------------------
    const veiled = synthSheet({
      size: 300,
      grid: { cols: 3, rows: 3 },
      figures: Array.from({ length: 9 }, () => [35, 30, 60, 20] as [number, number, number, number]),
      veil: 5,
    });
    const before = measureAlpha(veiled, 16);
    check("alpha: the veil is measured, not assumed", before.veilFraction > 0.8 && before.veilMedian === 5,
      `${(before.veilFraction * 100).toFixed(1)}% at median ${before.veilMedian}`);
    check("alpha: nothing is alpha 0 before cleaning", before.zeroFraction === 0);
    const cleaned = cleanAlpha(veiled, { floor: 16 });
    const corner = cleaned.image.data[3] ?? -1;
    check("alpha: flooring makes the background really 0", corner === 0);
    let stray = 0;
    for (let p = 0; p < cleaned.image.width * cleaned.image.height; p++) {
      const a = cleaned.image.data[p * 4 + 3] ?? 0;
      if (a > 0 && a < 16) stray++;
    }
    check("alpha: no pixel is left between 0 and the floor", stray === 0);
    check("alpha: the floored count is reported", cleaned.floored > 0, `${cleaned.floored} px`);

    // --- slicing -------------------------------------------------------------------------
    const drifted = synthSheet({
      size: 303, // deliberately not divisible by 3: the remainder must not shift the grid
      grid: { cols: 3, rows: 3 },
      figures: [
        [20, 40, 60, 10],
        [20, 40, 60, 20],
        [20, 40, 60, 30],
        null,
        [20, 40, 60, 40],
        [20, 40, 60, 25],
        [20, 40, 60, 15],
        [20, 40, 60, 35],
        [0, 200, 60, 20], // wider than its cell: must be reported as clipped
      ],
      veil: 5,
    });
    const cleanDrifted = cleanAlpha(drifted, { floor: 16 });
    const sliced = sliceSheet(cleanDrifted.image, g9);
    check("slice: cells are whole pixels and the remainder is dropped",
      sliced.cellWidth === 101 && sliced.cellHeight === 101, `${sliced.cellWidth}x${sliced.cellHeight}`);
    check("slice: the empty cell is found", sliced.empty.length === 1 && sliced.empty[0] === 4, `empty ${sliced.empty.join(",")}`);
    check("slice: the over-wide figure is found as clipped", sliced.clipped.includes(9), `clipped ${sliced.clipped.join(",")}`);
    const first = sliced.frames[0];
    check("slice: the first figure's box is exactly where it was drawn",
      first?.box !== null && first?.box !== undefined && first.box.width === 40 && first.box.height === 60,
      first?.box ? `${first.box.x},${first.box.y} ${first.box.width}x${first.box.height}` : "no box");

    const spread = frameSpreadFacts(sliced);
    check("slice: baseline drift is measured before align", spread.baselineSpread > 0, `${spread.baselineSpread}px`);

    // --- compose -------------------------------------------------------------------------
    const composed = composeFrames(cleanDrifted.image, sliced, { frameSize: 128, margin: 0, align: "bottom-centroid" });
    const bottoms = composed.frames.filter((one) => one.box !== null).map((one) => one.bottom);
    const bottomSpread = Math.max(...bottoms) - Math.min(...bottoms);
    check("compose: every frame lands on one ground line", bottomSpread === 0 && bottoms[0] === 127, `bottoms spread ${bottomSpread}px, first ${bottoms[0]}`);
    check("compose: one scale for all frames", composed.frames.every((one) => one.scaled === composed.frames[0]?.scaled));
    check("compose: the empty cell stays an empty canvas", composed.frames[3]?.box === null);
    check("compose: scale is snapped onto a pixel-friendly fraction",
      [1, 0.75, 2 / 3, 0.5, 0.4, 1 / 3, 0.25].some((one) => Math.abs(one - composed.scale) < 1e-9) || composed.scale === snapScale(composed.scale),
      `${composed.scale}`);

    // A figure larger than the canvas must be scaled down, and the same factor applied everywhere.
    const big = synthSheet({
      size: 302,
      grid: { cols: 2, rows: 1 },
      figures: [
        [10, 120, 130, 10],
        [10, 118, 128, 12],
      ],
      veil: 5,
    });
    const cleanBig = cleanAlpha(big, { floor: 16 });
    const slicedBig = sliceSheet(cleanBig.image, { cols: 2, rows: 1, frames: 2 });
    const composedBig = composeFrames(cleanBig.image, slicedBig, { frameSize: 64, margin: 0, align: "bbox-center" });
    check("compose: content bigger than the canvas is scaled, not clipped", composedBig.overflow.length === 0, `scale ${composedBig.scale}`);
    check("compose: the scaled frames still share one ground line",
      new Set(composedBig.frames.map((one) => one.bottom)).size === 1);

    // --- size normalization ---------------------------------------------------------------
    const uneven = synthSheet({
      size: 306,
      grid: { cols: 3, rows: 1 },
      figures: [
        [20, 40, 60, 10],
        [20, 40, 80, 10],
        [20, 40, 90, 10],
      ],
      veil: 5,
    });
    const cleanUneven = cleanAlpha(uneven, { floor: 16 });
    const slicedUneven = sliceSheet(cleanUneven.image, { cols: 3, rows: 1, frames: 3 });
    const inkHeight = (frame: { image: Decoded }): number => {
      let top = -1;
      let bottom = -1;
      for (let y = 0; y < frame.image.height; y++) {
        for (let x = 0; x < frame.image.width; x++) {
          if ((frame.image.data[(y * frame.image.width + x) * 4 + 3] ?? 0) !== 0) {
            if (top === -1) top = y;
            bottom = y;
            break;
          }
        }
      }
      return top === -1 ? 0 : bottom - top + 1;
    };
    const rawHeights = slicedUneven.frames.map((one) => one.box?.height ?? 0);
    const kept = composeFrames(cleanUneven.image, slicedUneven, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "none" });
    const even = composeFrames(cleanUneven.image, slicedUneven, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "height" });
    const keptHeights = kept.frames.map(inkHeight).filter((one) => one > 0);
    const evenHeights = even.frames.map(inkHeight).filter((one) => one > 0);
    const spreadPct = (values: number[]): number => (Math.max(...values) - Math.min(...values)) / Math.max(...values);
    check("normalize: the fixture really is uneven", spreadPct(rawHeights) > 0.3, `${(spreadPct(rawHeights) * 100).toFixed(0)}%`);
    check("normalize: height evens the frames out, none keeps the spread",
      spreadPct(evenHeights) < spreadPct(keptHeights) && spreadPct(evenHeights) < 0.2,
      `none ${(spreadPct(keptHeights) * 100).toFixed(0)}% vs height ${(spreadPct(evenHeights) * 100).toFixed(0)}%`);
    check("normalize: each frame reports its own factor",
      even.scales.length === 3 && new Set(even.scales).size === 3, even.scales.join(", "));
    check("normalize: the ground line still holds", new Set(even.frames.map((one) => one.bottom)).size === 1);

    // --- consistency ---------------------------------------------------------------------
    const sameA = composeFrames(cleanDrifted.image, sliced, { frameSize: 64, margin: 0, align: "bbox-center" }).frames[0];
    const sameB = composeFrames(cleanDrifted.image, sliced, { frameSize: 64, margin: 0, align: "bbox-center" }).frames[1];
    if (sameA !== undefined && sameB !== undefined) {
      check("consistency: a frame with itself is 1", alphaIoU(sameA.image, sameA.image) === 1);
      check("consistency: frames whose limbs differ still overlap heavily", alphaIoU(sameA.image, sameB.image) > 0.5,
        alphaIoU(sameA.image, sameB.image).toFixed(3));
      check("consistency: disjoint frames score 0",
        alphaIoU(sameA.image, { data: new Uint8Array(64 * 64 * 4), width: 64, height: 64 }) === 0);
      const wide = composeFrames(cleanDrifted.image, sliced, { frameSize: 64, margin: 0, align: "bbox-center" })
        .frames[8]?.image;
      if (wide !== undefined) {
        const stats = frameConsistency([sameA.image, wide]);
        check("consistency: a different silhouette is caught, and its pair named",
          stats.min < 0.6 && stats.worst?.[0] === 1 && stats.worst?.[1] === 2,
          `${stats.min.toFixed(3)} ${JSON.stringify(stats.worst)}`);
        check("consistency: the body score is reported too",
          stats.bodyMin >= 0 && stats.bodyMin <= stats.mean + 1, `${stats.bodyMin.toFixed(3)}`);
      }
    }

    // --- atlas / contact -----------------------------------------------------------------
    const atlasImage = packAtlas(composed.frames, 128);
    check("atlas: one row of frames", atlasImage.width === 128 * 9 && atlasImage.height === 128, `${atlasImage.width}x${atlasImage.height}`);
    const contact = contactSheet(composed.frames, 128, { columns: 6, tile: 8, gap: 6 });
    check("contact: two rows of six frames plus gaps", contact.width > 6 * 128 && contact.height > 2 * 128, `${contact.width}x${contact.height}`);

    // --- files round-trip through PNG ------------------------------------------------
    const png = await encodePng(cleaned.image);
    const back = await decodePng(png);
    let same = back.width === cleaned.image.width && back.height === cleaned.image.height;
    for (let p = 0; p < 4096 && same; p++) {
      for (let k = 0; k < 4; k++) {
        if ((back.data[p * 4 + k] ?? -1) !== (cleaned.image.data[p * 4 + k] ?? -2)) {
          same = false;
          break;
        }
      }
    }
    check("png: encode/decode keeps the pixels exactly", same);
    const meta = await sharp(png).metadata();
    check("png: the cleaned file really carries alpha", meta.hasAlpha === true);

    // --- naming ---------------------------------------------------------------------------
    check("stem: separators and control characters are stripped",
      stemFor('a/b:c*d?e"f<g>h|i', "fallback") === "a-b-c-d-e-f-g-h-i", stemFor('a/b:c*d?e"f<g>h|i', "fallback"));
    check("stem: an empty name falls back", stemFor("   ", "sheet-x") === "sheet-x");
  } finally {
    await rm(workDir, { recursive: true, force: true });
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
