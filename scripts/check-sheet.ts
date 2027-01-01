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

import { buildEngineAtlas, engineRowsFor } from "../src/core/engine.js";
import { encodeGif, gifDelayMs } from "../src/core/gif.js";
import { buildSheetReport } from "../src/core/report.js";
import { ALL_DIRECTIONS, parseDirections, planDirectionWork } from "../src/core/directions.js";
import {
  alphaIoU,
  ACTION_POSES,
  buildSheetPrompt,
  cleanAlpha,
  composeFrames,
  frameOutliers,
  contactSheet,
  decodePng,
  detectColumns,
  encodePng,
  frameConsistency,
  flipHorizontal,
  frameSpreadFacts,
  gridFor,
  inkMetrics,
  loopFacts,
  packAtlasRows,
  measureAlpha,
  packAtlas,
  planSheetSize,
  posesFor,
  sliceSheet,
  snapScale,
  stemFor,
  type Decoded,
} from "../src/core/sheet.js";
import { sharePalette } from "../src/core/palette.js";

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

    // --- cross-facing height (harmonize) -------------------------------------------------
    const tall = synthSheet({
      size: 306,
      grid: { cols: 3, rows: 1 },
      figures: [
        [20, 60, 120, 10],
        [20, 60, 120, 10],
        [20, 60, 120, 10],
      ],
      veil: 5,
    });
    const cleanTall = cleanAlpha(tall, { floor: 16 });
    const slicedTall = sliceSheet(cleanTall.image, { cols: 3, rows: 1, frames: 3 });
    const medianInk = (frames: Decoded[]): number => {
      const values = frames.map((one) => inkHeight({ image: one })).filter((one) => one > 0).sort((a, b) => a - b);
      return values[Math.floor(values.length / 2)] ?? 0;
    };
    const ownShort = medianInk(composeFrames(cleanUneven.image, slicedUneven, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "height" }).frames.map((one) => one.image));
    const ownTall = medianInk(composeFrames(cleanTall.image, slicedTall, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "height" }).frames.map((one) => one.image));
    check("harmonize: two sheets of one character really do land at different sizes on their own",
      Math.abs(ownTall - ownShort) > 8, `short ${ownShort}px vs tall ${ownTall}px`);
    const target = 40;
    const harmonizedShort = composeFrames(cleanUneven.image, slicedUneven, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "height", targetHeight: target });
    const harmonizedTall = composeFrames(cleanTall.image, slicedTall, { frameSize: 128, margin: 0, align: "bottom-centroid", normalize: "height", targetHeight: target });
    const gotShort = medianInk(harmonizedShort.frames.map((one) => one.image));
    const gotTall = medianInk(harmonizedTall.frames.map((one) => one.image));
    check("harmonize: one target height puts both sheets on the same size",
      Math.abs(gotShort - target) <= 2 && Math.abs(gotTall - target) <= 2 && Math.abs(gotTall - gotShort) <= 2,
      `target ${target}px, got ${gotShort}px / ${gotTall}px`);
    check("harmonize: the target is reported, and left out it is null",
      harmonizedShort.targetHeight === target && ownShort > 0 &&
        composeFrames(cleanUneven.image, slicedUneven, { frameSize: 128, margin: 0, align: "bottom-centroid" }).targetHeight === null);

    // --- outlier frames -------------------------------------------------------------------
    const slivers = synthSheet({
      size: 306,
      grid: { cols: 3, rows: 1 },
      figures: [
        [20, 50, 100, 10],
        [20, 50, 100, 10],
        [50, 12, 100, 10], // a sliver: the frame a walk cycle gets when the model turns the body
      ],
      veil: 5,
    });
    const cleanSlivers = cleanAlpha(slivers, { floor: 16 });
    const slicedSlivers = sliceSheet(cleanSlivers.image, { cols: 3, rows: 1, frames: 3 });
    const composedSlivers = composeFrames(cleanSlivers.image, slicedSlivers, { frameSize: 128, margin: 0, align: "bottom-centroid" });
    const outliers = frameOutliers(composedSlivers.frames);
    check("outliers: the sliver is flagged, the normal frames are not",
      outliers.length === 1 && outliers[0]?.index === 3 && outliers[0]?.kind === "narrow",
      JSON.stringify(outliers));
    check("outliers: it reports both the frame and the sheet's own median",
      (outliers[0]?.width ?? 0) < (outliers[0]?.medianWidth ?? 0) && (outliers[0]?.medianHeight ?? 0) > 0,
      JSON.stringify(outliers[0]));
    check("outliers: a sheet of two frames is not judged", frameOutliers(composedSlivers.frames.slice(0, 2)).length === 0);
    const grown = synthSheet({
      size: 306,
      grid: { cols: 3, rows: 1 },
      figures: [
        [20, 50, 60, 10],
        [20, 50, 60, 10],
        [20, 50, 118, 0], // much taller: another size, or a jump the script did not ask for
      ],
      veil: 5,
    });
    const cleanGrown = cleanAlpha(grown, { floor: 16 });
    const grownOutliers = frameOutliers(composeFrames(cleanGrown.image, sliceSheet(cleanGrown.image, { cols: 3, rows: 1, frames: 3 }), { frameSize: 128, margin: 0, align: "bottom-centroid" }).frames);
    check("outliers: another height is caught as tall", grownOutliers.some((one) => one.index === 3 && (one.kind === "tall" || one.kind === "both")),
      JSON.stringify(grownOutliers));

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

    // --- facings ---------------------------------------------------------------------------
    check("directions: the four-name set is accepted as one word", parseDirections("4").join(",") === "down,left,right,up",
      parseDirections("4").join(","));
    check("directions: a list keeps the canonical order whatever order it was given",
      parseDirections(["up", "left"]).join(",") === "left,up", parseDirections(["up", "left"]).join(","));
    check("directions: duplicates collapse", parseDirections(["down", "down"]).join(",") === "down");
    check("directions: nothing asked is no facing at all", parseDirections(undefined).length === 0);
    let badDirection = false;
    try {
      parseDirections(["south"]);
    } catch (err) {
      badDirection = /not a facing/.test((err as Error).message);
    }
    check("directions: an unknown facing is refused, not silently dropped", badDirection);
    const work4 = planDirectionWork(ALL_DIRECTIONS);
    check("directions: right is mirrored from left by default",
      work4.draw.join(",") === "down,left,up" && work4.mirror.length === 1 && work4.mirror[0]?.to === "right",
      `${work4.draw.join(",")} | mirror ${work4.mirror.map((one) => `${one.from}->${one.to}`).join(",")}`);
    const workNoMirror = planDirectionWork(ALL_DIRECTIONS, { mirrorRight: false });
    check("directions: mirrorRight false draws all four", workNoMirror.draw.length === 4 && workNoMirror.mirror.length === 0);
    const workLeftOnly = planDirectionWork(["left"]);
    check("directions: a lone left has nothing to mirror onto", workLeftOnly.draw.join(",") === "left" && workLeftOnly.mirror.length === 0);
    const facedPrompt = buildSheetPrompt("一个骑士", g9, undefined, "角色面朝画面左方");
    check("prompt: a facing is stated as a constraint on every cell",
      /7\. 视角：角色面朝画面左方/.test(facedPrompt) && /不得转身/.test(facedPrompt), facedPrompt.split("\n").length + " lines");
    check("prompt: without a facing nothing is added", !buildSheetPrompt("一个骑士", g9).includes("视角："), "no facing");

    // --- mirror ------------------------------------------------------------------------
    const asymmetric: Decoded = { data: new Uint8Array(8 * 8 * 4), width: 8, height: 8 };
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 2; x++) {
        const i = (y * 8 + x) * 4;
        asymmetric.data[i] = 10;
        asymmetric.data[i + 3] = 255;
      }
    }
    const flipped = flipHorizontal(asymmetric);
    const alphaAt = (image: Decoded, x: number, y: number): number => image.data[(y * image.width + x) * 4 + 3] ?? 0;
    check("mirror: a left-hand mark moves to the right edge",
      alphaAt(asymmetric, 0, 0) === 255 && alphaAt(flipped, 0, 0) === 0 && alphaAt(flipped, 7, 0) === 255,
      `left ${alphaAt(asymmetric, 0, 0)} -> ${alphaAt(flipped, 7, 0)}`);
    check("mirror: flipping twice is the original", JSON.stringify([...flipHorizontal(flipped).data]) === JSON.stringify([...asymmetric.data]));

    // --- stacked atlas -----------------------------------------------------------------
    const tile = (shade: number): Decoded => {
      const image: Decoded = { data: new Uint8Array(4 * 4 * 4), width: 4, height: 4 };
      for (let p = 0; p < 16; p++) {
        image.data[p * 4] = shade;
        image.data[p * 4 + 3] = 255;
      }
      return image;
    };
    const asFrame = (shade: number, index: number) => ({
      index,
      image: tile(shade),
      box: { x: 0, y: 0, width: 4, height: 4 },
      bottom: 3,
      anchor: 1.5,
      scaled: false,
    });
    const stacked = packAtlasRows(
      [
        { name: "down", frames: [asFrame(10, 1), asFrame(20, 2)] },
        { name: "left", frames: [asFrame(30, 1)] },
      ],
      4,
    );
    check("stacked atlas: a direction per row, a frame per column",
      stacked.image.width === 8 && stacked.image.height === 8 && stacked.rows.length === 2, `${stacked.image.width}x${stacked.image.height}`);
    const redAt = (x: number, y: number): number => stacked.image.data[(y * 8 + x) * 4] ?? -1;
    check("stacked atlas: the frames land in their own bands",
      redAt(0, 0) === 10 && redAt(4, 0) === 20 && redAt(0, 4) === 30 && redAt(4, 4) === 0,
      `${redAt(0, 0)},${redAt(4, 0)},${redAt(0, 4)},${redAt(4, 4)}`);
    check("stacked atlas: a short row is padded, not shifted",
      (stacked.image.data[(4 * 8 + 4) * 4 + 3] ?? 0) === 0, "padded cell is empty");

    // --- ink metrics --------------------------------------------------------------------
    const metrics = inkMetrics(tile(200));
    check("metrics: a full tile is the whole canvas", metrics.height === 4 && metrics.width === 4 && metrics.coverage === 1,
      JSON.stringify(metrics));
    check("metrics: an empty canvas reports nothing rather than a zero-size frame",
      inkMetrics({ data: new Uint8Array(16), width: 2, height: 2 })?.bottom === -1);

    // --- loops ---------------------------------------------------------------------------
    const loopSame = loopFacts([tile(9), tile(9), tile(9)]);
    check("loop: a cycle of one drawing closes perfectly", loopSame.closure === 1 && loopSame.steps.every((step) => step === 1),
      `${loopSame.closure} ${loopSame.steps.join(",")}`);
    check("loop: identical neighbours are reported as a freeze",
      loopSame.repeats.length === 2, JSON.stringify(loopSame.repeats));
    const blank: Decoded = { data: new Uint8Array(4 * 4 * 4), width: 4, height: 4 };
    const loopBroken = loopFacts([tile(9), blank]);
    check("loop: a frame that shares nothing is a broken seam", loopBroken.closure === 0, `${loopBroken.closure}`);
    check("gif: the playback delay comes from the rate and is never a strobe",
      gifDelayMs(12) === 83 && gifDelayMs(0) === 83 && gifDelayMs(1000) === 20, `${gifDelayMs(12)} ${gifDelayMs(1000)}`);

    // --- gif ------------------------------------------------------------------------------
    const twoFrames = [tile(40), tile(80)];
    const gif = encodeGif(twoFrames, { delayMs: 100 });
    check("gif: real GIF89a bytes", gif.subarray(0, 6).toString("latin1") === "GIF89a", gif.subarray(0, 6).toString("latin1"));
    check("gif: it ends with the trailer byte", gif[gif.length - 1] === 0x3b, String(gif[gif.length - 1]));
    let gifMismatch = false;
    try {
      encodeGif([tile(9), { data: new Uint8Array(2 * 2 * 4), width: 2, height: 2 }]);
    } catch {
      gifMismatch = true;
    }
    check("gif: frames of different sizes are refused, not padded silently", gifMismatch);

    // --- grid detection -------------------------------------------------------------------
    // 一张 5 列的图，按 4 列去切：真实的千问返回就是这样，第 2 帧里会切进半个邻居。
    const fiveAcross = (cols: number): Decoded => {
      const cell = 40;
      const image: Decoded = { data: new Uint8Array(cols * cell * 2 * cell * 4), width: cols * cell, height: 2 * cell };
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < cols; col++) {
          // 每个格子里一个 20x28 的方块，左右各留 10px 空气。
          for (let y = row * cell + 6; y < row * cell + 34; y++) {
            for (let x = col * cell + 10; x < col * cell + 30; x++) {
              image.data[(y * image.width + x) * 4 + 3] = 255;
            }
          }
        }
      }
      return image;
    };
    check("grid: a sheet drawn five across is counted as five, not as the four asked for",
      detectColumns(fiveAcross(5), 2).count === 5, JSON.stringify(detectColumns(fiveAcross(5), 2).perRow));
    check("grid: a sheet that obeyed the grid is counted as it was asked",
      detectColumns(fiveAcross(4), 2).count === 4, JSON.stringify(detectColumns(fiveAcross(4), 2).perRow));
    check("grid: an empty sheet reports no figures rather than one",
      detectColumns({ data: new Uint8Array(40 * 40 * 4), width: 40, height: 40 }, 2).count === 0);
    const speck = fiveAcross(3);
    speck.data[((10 * speck.width) + 2) * 4 + 3] = 255; // 一个孤立的脏点
    check("grid: one stray pixel does not become a figure",
      detectColumns(speck, 2).count === 3, JSON.stringify(detectColumns(speck, 2).perRow));

    // --- shared palette -------------------------------------------------------------------
    const gradient = (offset: number): Decoded => {
      // 3x3,每格一个近似色：模拟模型画出来的渐变，两帧的同一部位差一点点。
      const image: Decoded = { data: new Uint8Array(9 * 4), width: 3, height: 3 };
      for (let p = 0; p < 9; p++) {
        image.data[p * 4] = 100 + p * 3 + offset;
        image.data[p * 4 + 1] = 120 + p * 2;
        image.data[p * 4 + 2] = 160 + p;
        image.data[p * 4 + 3] = 255;
      }
      return image;
    };
    const shared = sharePalette([gradient(0), gradient(1)], 4);
    check("palette: one palette for the run, capped at what was asked",
      shared.palette.length <= 4 && shared.palette.length >= 2 && shared.facts.colors === shared.palette.length,
      `${shared.facts.colors} of ${shared.facts.requested} asked`);
    const coloursOf = (frame: Decoded): Set<number> =>
      new Set([...Array(9)].map((_, p) =>
        (((frame.data[p * 4] ?? 0) << 16) | ((frame.data[p * 4 + 1] ?? 0) << 8) | (frame.data[p * 4 + 2] ?? 0))));
    const union = new Set([...coloursOf(shared.frames[0]!), ...coloursOf(shared.frames[1]!)]);
    check("palette: every frame is mapped onto the same colours, not each its own",
      union.size === shared.palette.length && union.size <= 4, `${union.size} colours across both frames`);
    check("palette: it says how many colours it started from, and how far pixels moved",
      shared.facts.before === 18 && shared.facts.movedFraction > 0 && shared.facts.maxShift > 0 && shared.facts.frames === 2,
      JSON.stringify(shared.facts));
    const holed: Decoded = { data: new Uint8Array(4 * 4), width: 2, height: 2 };
    holed.data[0] = 200; // 像素 0：透明，但 rgb 有值（干净器留下的边缘色）
    holed.data[3] = 0;
    holed.data[4] = 150;
    holed.data[7] = 255;
    const withHole = sharePalette([holed], 8);
    check("palette: a transparent pixel stays transparent, and its rgb is left as it was",
      (withHole.frames[0]?.data[3] ?? -1) === 0 && (withHole.frames[0]?.data[0] ?? -1) === 200 &&
        (withHole.frames[0]?.data[7] ?? -1) === 255);
    let tooFew = false;
    try {
      sharePalette([tile(9)], 1);
    } catch {
      tooFew = true;
    }
    check("palette: asking for one colour is refused, not silently rounded up", tooFew);

    // --- engine table ---------------------------------------------------------------------
    const engine = buildEngineAtlas({
      image: "x-atlas.png",
      width: 16,
      height: 8,
      frameSize: 4,
      rows: engineRowsFor("walk", [
        { name: "down", y: 0, frames: 2 },
        { name: "left", y: 4, frames: 2 },
      ]),
      app: "sprite-provider",
      version: "test",
    });
    check("engine: one tag per direction, in atlas order",
      engine.meta.frameTags.map((one) => one.name).join(",") === "walk_down,walk_left",
      engine.meta.frameTags.map((one) => one.name).join(","));
    check("engine: the tags index the frames they name",
      engine.meta.frameTags[1]?.from === 2 && engine.meta.frameTags[1]?.to === 3, JSON.stringify(engine.meta.frameTags));
    check("engine: a rect is where the frame really sits",
      engine.frames["walk_left_02"]?.frame.x === 4 && engine.frames["walk_left_02"]?.frame.y === 4,
      JSON.stringify(engine.frames["walk_left_02"]?.frame));
    check("engine: every frame is anchored at its feet", engine.frames["walk_down_01"]?.pivot.y === 1);

    // --- report ---------------------------------------------------------------------------
    const report = buildSheetReport({
      name: "knight-4way",
      provider: "qwen",
      model: "qwen-image-3.5",
      action: "walk",
      frameSize: 32,
      alphaFloor: 16,
      align: "bottom-centroid",
      normalize: "height",
      calls: 3,
      harmonize: { targetHeight: 20, source: "down" },
      palette: { requested: 24, colors: 24, before: 1832, movedFraction: 0.412, maxShift: 21, frames: 32 },
      warnings: ["整批的一句话"],
      files: ["a-atlas.png"],
      directions: [
        {
          direction: "down",
          label: "朝下（面向镜头）",
          mirrored: false,
          source: "raw.png",
          grid: { cols: 3, rows: 3, frames: 9 },
          frames: [{ index: 1, metrics: { height: 20, width: 12, bottom: 31, foot: 16.5, coverage: 0.21 } }],
          spreads: { baseline: 0, height: 2, width: 1 },
          consistency: { min: 0.41, mean: 0.62, worst: [1, 5], bodyMin: 0.7, bodyMean: 0.8 },
          loop: { closure: 0.55, steps: [0.6, 0.7], minStep: 0.6, maxStep: 0.7, repeats: [] },
          outliers: [{ index: 4, kind: "narrow", height: 20, width: 6, medianHeight: 20, medianWidth: 12 }],
          fixes: [],
          warnings: [],
        },
        {
          direction: "right",
          label: "朝右（正侧面）",
          mirrored: true,
          source: "raw-left.png",
          grid: { cols: 3, rows: 3, frames: 9 },
          frames: [],
          spreads: { baseline: 0, height: 2, width: 1 },
          consistency: { min: 0.41, mean: 0.62, worst: null, bodyMin: 0.7, bodyMean: 0.8 },
          loop: { closure: 0.55, steps: [], minStep: 0.6, maxStep: 0.7, repeats: [] },
          outliers: [],
          fixes: ["frame 4 held frame 1"],
          warnings: ["这一方向的一句话"],
        },
      ],
    });
    check("report: it names the run and what drew it", report.includes("# 精灵图集报告 — knight-4way") && report.includes("qwen-image-3.5"));
    check("report: one section per direction, mirroring said out loud",
      report.includes("## 方向 down") && report.includes("## 方向 right") && /水平镜像/.test(report));
    check("report: the frame table is there with measured values", /\| 帧 \| 底边 y \| 脚位 x \|/.test(report) && report.includes("| 1 | 31 | 16.5 |"));
    check("report: the loop and the batch warnings are carried", /首尾闭合/.test(report) && report.includes("整批的一句话"));
    check("report: it says how to use the atlas", /TexturePacker/.test(report));
    check("report: the cross-facing table names the shared height and every facing",
      /## 跨方向一致性/.test(report) && report.includes("**20px**") && report.includes("取自 down") &&
        /\| 方向 \| 帧高中位 \| 帧宽中位 \|/.test(report) && report.includes("| right |"),
      report.split("\n").filter((line) => line.startsWith("| right")).join(" / "));
    check("report: an outlier frame is named with both sizes",
      /离群帧：第 4 帧 6×20（本方向中位 12×20，narrow）/.test(report));
    check("report: a repaired frame says what it held", /已修补：frame 4 held frame 1/.test(report));
    check("report: the palette section says one palette for the whole run, not one per frame",
      /## 色板/.test(report) && /整批 32 帧共用一套 24 色色板/.test(report) &&
        report.indexOf("## 色板") < report.indexOf("## 跨方向一致性"));
    check("report: the palette section says what it cost the pixels, and that alpha was left alone",
      /原图有 1832 种颜色/.test(report) && /41.2% 的不透明像素/.test(report) && /单通道最大位移 21\/255/.test(report) &&
        /alpha 为 0 的像素一个没动/.test(report));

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
