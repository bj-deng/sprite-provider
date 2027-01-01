/**
 * Sprite sheets: one model call, and frames a game can actually use.
 *
 * An image model draws a *picture* of a sheet, not a sheet: the cells are a few pixels off, the
 * "transparent" background is a near-zero veil (measured on qwen-image-3.5, 2027-01-01: 83% of the
 * sheet at alpha 4–7, zero pixels at alpha 0), and every frame sits on its own baseline. So the
 * numbers a caller needs — where each frame is, how far it drifted, whether a cell came back empty —
 * have to be measured rather than assumed, and the repair has to be in the pipeline rather than in
 * the prompt.
 *
 * The pipeline, in order, all deterministic:
 *
 *  1. `buildSheetPrompt` — the ask plus the mechanical constraints a sheet needs (exact grid, one
 *     character, equal cells, feet on the cell's bottom edge, alpha 0 everywhere else).
 *  2. `planSheetSize` — a request size whose cells are as large as the provider allows and sides are
 *     multiples of 32, so a 3x3 sheet is 2016x2016 and not 1024x1024 with 341px cells.
 *  3. `cleanAlpha` — floor alpha below a threshold to 0 (and zero its colour), optionally drop the
 *     light fringe a model leaves on silhouette edges.
 *  4. `sliceSheet` — cut the grid, measure every cell's ink box, coverage, and whether the ink ran
 *     into the cell border (a frame the grid cut in half).
 *  5. `composeFrame` — crop each frame to its ink, scale all frames by ONE factor (nearest neighbour,
 *     snapped to 1, 3/4, 2/3, 1/2 … so pixel art stays on a pixel grid), and place them on a common
 *     canvas: same bottom line, anchored by the feet's horizontal centroid when asked.
 *  6. `packAtlas` / `contactSheet` — a one-row atlas plus a JSON rect table, and a checkerboard
 *     preview, so the result can be checked by eye as well as by number.
 *
 * Nothing here invents a frame: an empty cell is reported as empty, and a sheet that came back
 * unusable says so in `warnings` instead of being quietly resampled into something plausible.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { resolve } from "./registry.js";

import { ACTION_POSES, posesFor, type ActionName } from "./poses.js";

// The pose scripts moved to their own module so that the settings page can validate an action name
// without dragging in `sharp` (which `sheet.ts` needs). Kept exported from here for callers.
export { ACTION_POSES, posesFor } from "./poses.js";
export type { ActionName } from "./poses.js";

/** Columns, rows and the frame count they hold. `frames` is what the caller asked for; trailing cells are ignored. */
export interface Grid {
  cols: number;
  rows: number;
  frames: number;
}

export type SheetLayout = "grid" | "strip";
export type FrameAlign = "bottom-centroid" | "bbox-center" | "none";

/** How a frame is placed inside its export canvas. */
export interface ComposeOptions {
  frameSize: number;
  margin: number;
  align: FrameAlign;
  /**
   * `height` evens out frames the model drew at different sizes: each frame is scaled to the sheet's
   * median frame height (bounded to 0.85–1.15 so a crouch or a jump keeps its own height). `none` keeps
   * one factor for every frame, which is right when the sizes are already consistent.
   */
  normalize?: "none" | "height";
  /**
   * The ink height, in export pixels, this sheet's frames are normalized toward. Left out, a sheet is
   * scaled to fit its own canvas, which is right for one sheet and wrong for four: each facing would
   * arrive at its own size and the four rows of one character would be four different characters. A
   * four-way run measures the first facing and passes that height to the rest.
   */
  targetHeight?: number;
}

/** One frame's measurements, in sheet pixels, before any scaling. */
export interface SliceFrame {
  index: number;
  row: number;
  col: number;
  cell: { x: number; y: number; width: number; height: number };
  /** Ink box in sheet coordinates; `null` when the cell is empty. */
  box: { x: number; y: number; width: number; height: number } | null;
  coverage: number;
  /** Ink touches the cell border: the grid probably cut this frame. */
  clipped: boolean;
}

export interface SheetSlice {
  width: number;
  height: number;
  cellWidth: number;
  cellHeight: number;
  frames: SliceFrame[];
  empty: number[];
  clipped: number[];
}

/** The alpha histogram, as the reason `cleanAlpha` exists. */
export interface AlphaStats {
  /** Fraction of pixels whose alpha is at or below the floor. */
  backgroundFraction: number;
  /** Pixels at exactly 0 before cleaning: a sheet that is genuinely cut out has most of them. */
  zeroFraction: number;
  /** The median alpha of the veil (alpha 1..floor-1), or 0 when there is none. */
  veilMedian: number;
  /** Fraction of pixels caught by the veil — what the model called "transparent". */
  veilFraction: number;
  /** Light pixels on a low-alpha edge: premultiplied white left behind by the model. */
  fringeFraction: number;
}

export interface Decoded {
  data: Uint8Array;
  width: number;
  height: number;
}

/** `at` and `put` exist because `noUncheckedIndexedAccess` makes every typed-array read optional. */
const at = (data: Uint8Array, index: number): number => data[index] ?? 0;
const put = (data: Uint8Array, index: number, value: number): void => {
  data[index] = value;
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export async function decodePng(bytes: Buffer): Promise<Decoded> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) {
    throw new Error(`sheet: expected 4 channels after ensureAlpha, got ${info.channels}`);
  }
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

export async function encodePng(image: Decoded): Promise<Buffer> {
  return sharp(Buffer.from(image.data), {
    raw: { width: image.width, height: image.height, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * The ask, plus what a sheet needs said out loud.
 *
 * Measured on qwen-image-3.5: named as prose ("a 3x3 grid of a walk cycle"), the model returns nine
 * drawings of the character rather than nine frames of it — different sizes, drifting baselines. The
 * constraints that moved it are the mechanical ones: the exact counts, "same character, same camera,
 * same scale, only the limbs change", "feet on the cell's bottom edge", and a flat list of what not
 * to draw (no separators, labels, numbers, borders, ground shadows).
 */
export function buildSheetPrompt(ask: string, grid: Grid, poses?: string[], facing?: string): string {
  const total = grid.frames;
  const lines = [
    ask.trim(),
    "",
    `按游戏精灵图集（sprite sheet）的机械要求绘制，以下每一条都必须满足：`,
    `1. 画布严格等分为 ${grid.cols} 列 × ${grid.rows} 行，共 ${total} 格，每格边长完全相等，不留空隙；`,
    `2. ${total} 格画的是同一个角色的同一视角、同一比例、同一配色、同一套光照，只有四肢的姿势按循环顺序变化；`,
    `3. 角色在每格内水平居中、脚底（接触地面的部位）贴着该格的下沿；角色高度约为格高的 65%，不要顶到格子边缘；${total} 格的角色大小一致，不得逐格放大或缩小；`,
    `4. 背景是完全透明的（alpha 0），除角色外没有任何像素；`,
    `5. 不要画任何分隔线、网格线、边框、编号、文字、底色、地面、投影或装饰；`,
    `6. 像素风，硬边，无抗锯齿，无额外描边。`,
  ];
  if (facing !== undefined && facing.trim() !== "") {
    // The facing is the one constraint a four-way set adds, and a model told "a knight's walk" without it
    // answers the front view it likes best — every cell of every direction then faces the same way.
    lines.push(
      `7. 视角：${facing.trim()}；${total} 格必须是这同一个朝向，任何一格都不得转身、不得换视角。`,
    );
  }
  if (poses !== undefined && poses.length > 0) {
    // Naming each cell's pose is what turns "nine drawings of a knight" into a cycle: told only
    // "a walk cycle", the model poses the character however it likes per cell.
    lines.push("", `按格内顺序逐格的动作（第 1 格在左上，从左到右、从上到下）：`);
    for (const [i, pose] of poses.slice(0, total).entries()) {
      lines.push(`${i + 1}. 第 ${i + 1} 格：${pose}`);
    }
  }
  return lines.join("\n");
}

/** Columns and rows for a frame count: strip is one row, grid is as square as the count allows. */
export function gridFor(
  frames: number,
  opts: { layout?: SheetLayout; cols?: number; rows?: number } = {},
): Grid {
  if (!Number.isInteger(frames) || frames < 1) {
    throw new Error(`sheet: frames must be a positive integer, got ${frames}`);
  }
  const cols = opts.cols;
  const rows = opts.rows;
  if (cols !== undefined && rows !== undefined) {
    if (cols * rows < frames) {
      throw new Error(`sheet: ${cols}x${rows} holds ${cols * rows} cells, fewer than the ${frames} frames asked for`);
    }
    return { cols, rows, frames };
  }
  if (cols !== undefined) {
    return { cols, rows: Math.ceil(frames / cols), frames };
  }
  if (rows !== undefined) {
    return { cols: Math.ceil(frames / rows), rows, frames };
  }
  if (opts.layout === "strip") return { cols: frames, rows: 1, frames };
  // The most square grid that wastes no cell, preferring one a touch wider than tall: an image model
  // answers landscape more comfortably, and a portrait grid shrinks every cell for the same sheet width.
  let best = { cols: frames, rows: 1, score: Infinity };
  for (let cols = 1; cols <= frames; cols++) {
    const rows = Math.ceil(frames / cols);
    const waste = cols * rows - frames;
    const shape = Math.abs(Math.log(cols / rows)) - (cols >= rows ? 0.05 : 0);
    const score = waste * 1000 + shape;
    if (score < best.score) best = { cols, rows, score };
  }
  return { cols: best.cols, rows: best.rows, frames };
}

/** A sheet size whose cells are big and whose sides are multiples of 32, within the provider's limits. */
export interface SizePlan {
  size: string;
  width: number;
  height: number;
  cell: number;
  note: string;
}

/**
 * Ask for the biggest sheet the endpoint will take, not the default one.
 *
 * The qwen endpoint takes sides from 512 to 2048 (checked in `sprite_gen/gen/qwen_provider.py`); a
 * 3x3 sheet at the endpoint's default 1024x1024 hands back 341px cells, which is a thumbnail of what
 * a 2016x2016 request gives. `frameSize * 2` is the ceiling on useful cell size: past 2x the export
 * size the extra pixels buy nothing but a bigger bill.
 */
export function planSheetSize(
  grid: Grid,
  frameSize: number,
  provider: string,
): SizePlan {
  const qwen = provider === "qwen";
  const maxSide = qwen ? 2048 : 1024;
  const minSide = qwen ? 512 : 512;
  const longest = Math.max(grid.cols, grid.rows);
  // Take the biggest cell the endpoint allows; a 3x3 on qwen is 672px per cell. Ask for no less than
  // twice the export size, because a cell smaller than that has nothing worth resampling down.
  let cell = Math.floor(Math.floor(maxSide / longest) / 32) * 32;
  const floor = Math.ceil((Math.max(frameSize * 2, 256)) / 32) * 32;
  if (cell < floor && cell * longest < maxSide) cell = Math.min(floor, Math.floor(maxSide / longest));
  // A single-row or single-column sheet still has to clear the endpoint's floor on the short side.
  while (cell * grid.rows < minSide || cell * grid.cols < minSide) cell += 32;
  const width = cell * grid.cols;
  const height = cell * grid.rows;
  const note =
    `${grid.cols}x${grid.rows} cells of ${cell}px -> ${width}x${height}` +
    (width > maxSide || height > maxSide ? ` (over the ${maxSide}px limit; the endpoint may resize)` : "");
  return { size: `${width}x${height}`, width, height, cell, note };
}

/** Alpha histogram plus the fringe count, measured before anything is changed. */
export function measureAlpha(image: Decoded, floor: number): AlphaStats {
  const { data, width, height } = image;
  const total = width * height;
  let zero = 0;
  let veil = 0;
  let fringe = 0;
  const low: number[] = [];
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const a = at(data, i + 3);
    if (a === 0) zero++;
    else if (a < floor) {
      veil++;
      low.push(a);
      if (low.length > 65536) low.shift();
    } else if (a < 200) {
      const r = at(data, i);
      const g = at(data, i + 1);
      const b = at(data, i + 2);
      if (Math.min(r, g, b) > 235) fringe++;
    }
  }
  low.sort((a, b) => a - b);
  const median = low.length === 0 ? 0 : (low[Math.floor(low.length / 2)] ?? 0);
  return {
    backgroundFraction: (zero + veil) / total,
    zeroFraction: zero / total,
    veilMedian: median,
    veilFraction: veil / total,
    fringeFraction: fringe / total,
  };
}

export interface CleanResult {
  image: Decoded;
  stats: AlphaStats;
  /** Pixels whose alpha was floored to 0. */
  floored: number;
  /** Edge pixels dropped by `defringe`. */
  defringed: number;
}

/**
 * Make the background really transparent.
 *
 * Two things are wrong with a generated "transparent" PNG: the veil (alpha 4–7 over the whole
 * canvas, which every game engine will then draw as a faint white sheet), and the light fringe on a
 * silhouette edge, left by a model that mixes the subject with white before writing alpha. Flooring
 * kills the veil; `defringe` additionally drops edge pixels that are both nearly transparent and
 * nearly white — off by default, because an armour sprite lit from the front is *also* nearly white
 * at the edge, and the count is reported either way so the choice is a number rather than a guess.
 */
export function cleanAlpha(image: Decoded, opts: { floor: number; defringe?: boolean }): CleanResult {
  const { data, width, height } = image;
  const out = new Uint8Array(data);
  const stats = measureAlpha(image, opts.floor);
  let floored = 0;
  let defringed = 0;
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    const a = at(out, i + 3);
    if (a < opts.floor) {
      if (a > 0) floored++;
      put(out, i, 0);
      put(out, i + 1, 0);
      put(out, i + 2, 0);
      put(out, i + 3, 0);
      continue;
    }
    if (opts.defringe && a < 200) {
      const r = at(out, i);
      const g = at(out, i + 1);
      const b = at(out, i + 2);
      if (Math.min(r, g, b) > 235) {
        put(out, i + 3, 0);
        defringed++;
      }
    }
  }
  return { image: { data: out, width, height }, stats, floored, defringed };
}

/** Cut the grid and measure every cell. */
export function sliceSheet(image: Decoded, grid: Grid): SheetSlice {
  const cellWidth = Math.floor(image.width / grid.cols);
  const cellHeight = Math.floor(image.height / grid.rows);
  const frames: SliceFrame[] = [];
  const empty: number[] = [];
  const clipped: number[] = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const index = row * grid.cols + col + 1;
      if (index > grid.frames) continue;
      const cell = { x: col * cellWidth, y: row * cellHeight, width: cellWidth, height: cellHeight };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -1;
      let maxY = -1;
      let ink = 0;
      for (let y = cell.y; y < cell.y + cell.height; y++) {
        for (let x = cell.x; x < cell.x + cell.width; x++) {
          if (at(image.data, (y * image.width + x) * 4 + 3) === 0) continue;
          ink++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const box =
        ink === 0
          ? null
          : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
      if (box === null) empty.push(index);
      const touches =
        box !== null &&
        (box.x === cell.x ||
          box.y === cell.y ||
          box.x + box.width === cell.x + cell.width ||
          box.y + box.height === cell.y + cell.height);
      if (touches) clipped.push(index);
      frames.push({ index, row, col, cell, box, coverage: ink / (cellWidth * cellHeight), clipped: touches });
    }
  }
  return { width: image.width, height: image.height, cellWidth, cellHeight, frames, empty, clipped };
}

/**
 * How many figures a drawn sheet actually holds per row.
 *
 * The prompt asks for a grid, and image models answer a grid of their own: asked for 4x2, qwen-image-3.5
 * drew five per row on a 2048x1024 canvas, so a 4-column slice cut one figure plus a slice of its
 * neighbour — the frames came back as 128px-wide slivers. Counting the ink columns is what makes the
 * slicer follow the drawing instead of the request.
 *
 * Rows are taken as given: a model gets the number of rows right far more often than the columns, and
 * detecting both at once multiplies the ways the two can disagree.
 */
export function detectColumns(image: Decoded, rows: number): { count: number; perRow: number[] } {
  const bandHeight = Math.floor(image.height / Math.max(1, rows));
  // A gap this wide is a gap between figures; anything narrower is the space between an arm and a torso.
  const minGap = Math.max(2, Math.round(image.width * 0.008));
  const minRun = Math.max(2, Math.round(image.width * 0.01));
  const perRow: number[] = [];
  for (let row = 0; row < Math.max(1, rows); row++) {
    const top = row * bandHeight;
    const bottom = row === rows - 1 ? image.height : top + bandHeight;
    const ink: boolean[] = [];
    for (let x = 0; x < image.width; x++) {
      let painted = false;
      for (let y = top; y < bottom && !painted; y++) {
        if (at(image.data, (y * image.width + x) * 4 + 3) !== 0) painted = true;
      }
      ink.push(painted);
    }
    // Runs of ink separated by a wide enough gap, dropping single-pixel specks.
    let count = 0;
    let run = 0;
    let gap = 0;
    for (const painted of ink) {
      if (painted) {
        if (gap >= minGap && run >= minRun) count++;
        if (gap >= minGap) run = 0;
        run++;
        gap = 0;
      } else {
        gap++;
      }
    }
    if (run >= minRun) count++;
    perRow.push(count);
  }
  const sorted = [...perRow].sort((a, b) => a - b);
  return { count: sorted[Math.floor(sorted.length / 2)] ?? 0, perRow };
}

/**
 * The spread of frame bottoms and heights, in sheet pixels: the jitter the compose step removes.
 *
 * Measured as the gap between the ink's bottom and its own cell's bottom, not as an absolute y: frames
 * in different rows sit at different y by construction, so an absolute bottom would report a "drift"
 * of one cell height on a perfectly aligned sheet.
 */
export function frameSpreadFacts(slice: SheetSlice): {
  baselineSpread: number;
  heightSpread: number;
  widthSpread: number;
} {
  const bottoms = slice.frames
    .filter((one) => one.box !== null)
    .map((one) => one.cell.y + one.cell.height - (one.box!.y + one.box!.height));
  const heights = slice.frames.filter((one) => one.box !== null).map((one) => one.box!.height);
  const widths = slice.frames.filter((one) => one.box !== null).map((one) => one.box!.width);
  const span = (values: number[]): number =>
    values.length === 0 ? 0 : Math.max(...values) - Math.min(...values);
  return { baselineSpread: span(bottoms), heightSpread: span(heights), widthSpread: span(widths) };
}

function crop(image: Decoded, box: { x: number; y: number; width: number; height: number }): Decoded {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    out.set(image.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return { data: out, width: box.width, height: box.height };
}

/** Nearest-neighbour scale: the only resample that keeps pixel art readable. */
export function resampleNearest(image: Decoded, width: number, height: number): Decoded {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor(((y + 0.5) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / width));
      const from = (sy * image.width + sx) * 4;
      const to = (y * width + x) * 4;
      out[to] = at(image.data, from);
      out[to + 1] = at(image.data, from + 1);
      out[to + 2] = at(image.data, from + 2);
      out[to + 3] = at(image.data, from + 3);
    }
  }
  return { data: out, width, height };
}

/** One factor for every frame, snapped down to a pixel-friendly fraction so art stays on a pixel grid. */
export function snapScale(raw: number): number {
  if (raw >= 1) return 1;
  for (const candidate of [0.75, 2 / 3, 0.5, 0.4, 1 / 3, 0.3, 0.25]) {
    if (candidate <= raw) return candidate;
  }
  // Below a quarter, the useful grid is an integer divisor of the source: 1/5, 1/6, 1/7 …
  return 1 / Math.ceil(1 / raw);
}

export interface ComposedFrame {
  index: number;
  image: Decoded;
  /** Where the ink sits in the export canvas. */
  box: { x: number; y: number; width: number; height: number } | null;
  /** Bottom ink row inside the canvas, and the offset its feet centroid landed on. */
  bottom: number;
  anchor: number;
  scaled: boolean;
}

export interface ComposeResult {
  /** The one factor derived from the biggest frame; per-frame factors are `scales`. */
  scale: number;
  /** The ink height every frame was normalized toward, when the caller passed one. */
  targetHeight: number | null;
  /** The factor each frame was actually drawn at (equal to `scale` unless `normalize: "height"`). */
  scales: number[];
  frameSize: number;
  margin: number;
  frames: ComposedFrame[];
  /** Ink wider than the canvas after scaling: the frame had to be clipped. */
  overflow: number[];
}

/**
 * Put each frame on the same canvas: one scale for all, feet on one line, anchored where it matters.
 *
 * `bottom-centroid` is the default because it is the one that stops a walk cycle from wobbling: the
 * centroid of the ink in the frame's lowest rows is the foot the character stands on, and it stays put
 * while arms and the raised leg swing. `bbox-center` centres the whole silhouette, which is right for
 * an idle or a single sprite and wrong for a walk; `none` keeps the position the model drew, for a
 * sheet that is already consistent.
 */
export function composeFrames(
  image: Decoded,
  slice: SheetSlice,
  opts: ComposeOptions,
): ComposeResult {
  const { frameSize, margin } = opts;
  const usable = slice.frames.filter((one) => one.box !== null);
  const maxWidth = Math.max(...usable.map((one) => one.box!.width));
  const maxHeight = Math.max(...usable.map((one) => one.box!.height));
  // The median frame height is the size the character "is" on this sheet, so it is what the scale is
  // derived from when frames are normalized: deriving it from the largest frame instead would shrink
  // every frame to make room for one oversized drawing.
  const heights = usable.map((one) => one.box!.height).sort((a, b) => a - b);
  const widths = usable.map((one) => one.box!.width).sort((a, b) => a - b);
  const medianHeight = heights.length === 0 ? 0 : heights[Math.floor(heights.length / 2)] ?? 0;
  const medianWidth = widths.length === 0 ? 0 : widths[Math.floor(widths.length / 2)] ?? 0;
  const target = opts.targetHeight !== undefined && opts.targetHeight > 0 ? opts.targetHeight : 0;
  const normalize = opts.normalize === "height" && medianHeight > 0;
  const base = normalize
    ? Math.max(1, Math.max(medianHeight, medianWidth) * 1.15)
    : Math.max(1, Math.max(maxWidth, maxHeight));
  const raw = Math.min(1, (frameSize - 2 * margin) / base);
  // With a target height the batch already decided how tall the character is, in canvas pixels, so the
  // factor comes from that instead of from this sheet's own canvas: (target / own median) puts the
  // median frame exactly on the target, and the per-frame clamp below keeps a crouch crouching.
  const scale = target > 0 && normalize
    ? Number((target / Math.max(1, medianHeight)).toFixed(4))
    : snapScale(raw);

  const frames: ComposedFrame[] = [];
  const overflow: number[] = [];
  const scales: number[] = [];
  for (const frame of slice.frames) {
    const canvas: Decoded = { data: new Uint8Array(frameSize * frameSize * 4), width: frameSize, height: frameSize };
    if (frame.box === null) {
      frames.push({ index: frame.index, image: canvas, box: null, bottom: -1, anchor: -1, scaled: false });
      continue;
    }
    // Toward the median height, then bounded by the canvas so nothing is ever clipped silently.
    const fit = (frameSize - 2 * margin) / Math.max(1, frame.box.width, frame.box.height);
    const factor = Math.min(
      normalize ? scale * clamp(medianHeight / frame.box.height, 0.85, 1.15) : scale,
      fit,
    );
    scales.push(Number(factor.toFixed(4)));
    const cropped = crop(image, frame.box);
    const width = Math.max(1, Math.round(frame.box.width * factor));
    const height = Math.max(1, Math.round(frame.box.height * factor));
    const scaled = resampleNearest(cropped, width, height);

    const anchorX =
      opts.align === "none"
        ? Math.round((frame.box.x - frame.cell.x) * factor)
        : opts.align === "bbox-center"
          ? frame.box.width / 2
          : feetCentroid(frame.box, image);
    const targetCenter = frameSize / 2;
    const top = frameSize - margin - height;
    const left = clamp(Math.round(targetCenter - anchorX * factor), 0, Math.max(0, frameSize - width));
    if (width > frameSize) overflow.push(frame.index);

    for (let y = 0; y < height; y++) {
      canvas.data.set(scaled.data.subarray(y * width * 4, (y + 1) * width * 4), ((top + y) * frameSize + left) * 4);
    }
    // Where the ink really landed: measured, not assumed.
    let bottom = -1;
    let sum = 0;
    let count = 0;
    for (let y = frameSize - 1; y >= 0 && bottom === -1; y--) {
      for (let x = 0; x < frameSize; x++) {
        if (at(canvas.data, (y * frameSize + x) * 4 + 3) !== 0) {
          bottom = y;
          break;
        }
      }
    }
    for (let y = bottom; y >= Math.max(0, bottom - 3); y--) {
      for (let x = 0; x < frameSize; x++) {
        if (at(canvas.data, (y * frameSize + x) * 4 + 3) !== 0) {
          sum += x;
          count++;
        }
      }
    }
    frames.push({
      index: frame.index,
      image: canvas,
      box: { x: left, y: top, width, height },
      bottom,
      anchor: count === 0 ? -1 : sum / count,
      scaled: factor !== 1,
    });
  }
  return { scale, targetHeight: target > 0 && normalize ? target : null, scales, frameSize, margin, frames, overflow };
}

/** Horizontal centroid of the ink in a frame's lowest rows: the foot it stands on. */
function feetCentroid(
  box: { x: number; y: number; width: number; height: number },
  image: Decoded,
): number {
  const rows = Math.max(2, Math.round(box.height * 0.12));
  const from = box.y + box.height - rows;
  let sum = 0;
  let count = 0;
  for (let y = from; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (at(image.data, (y * image.width + x) * 4 + 3) !== 0) {
        sum += x - box.x;
        count++;
      }
    }
  }
  return count === 0 ? box.width / 2 : sum / count;
}

/** Frames side by side in one row: the atlas, and the strip a `strip` layout asked for. */
export function packAtlas(frames: ComposedFrame[], frameSize: number): Decoded {
  const width = frameSize * Math.max(1, frames.length);
  const out: Decoded = { data: new Uint8Array(width * frameSize * 4), width, height: frameSize };
  for (const [i, frame] of frames.entries()) {
    for (let y = 0; y < frameSize; y++) {
      const from = y * frameSize * 4;
      out.data.set(frame.image.data.subarray(from, from + frameSize * 4), (y * width + i * frameSize) * 4);
    }
  }
  return out;
}

/** Source-over composite of `src` at `(x, y)` of `dst`, both RGBA. */
function compositeOver(dst: Decoded, src: Decoded, x: number, y: number): void {
  for (let sy = 0; sy < src.height; sy++) {
    const dy = y + sy;
    if (dy < 0 || dy >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const dx = x + sx;
      if (dx < 0 || dx >= dst.width) continue;
      const si = (sy * src.width + sx) * 4;
      const di = (dy * dst.width + dx) * 4;
      const sa = at(src.data, si + 3);
      if (sa === 0) continue;
      const da = at(dst.data, di + 3);
      const alpha = sa / 255;
      const outAlpha = alpha + (da / 255) * (1 - alpha);
      if (outAlpha === 0) continue;
      for (let k = 0; k < 3; k++) {
        const value =
          (at(src.data, si + k) * alpha + at(dst.data, di + k) * (da / 255) * (1 - alpha)) / outAlpha;
        put(dst.data, di + k, Math.round(clamp(value, 0, 255)));
      }
      put(dst.data, di + 3, Math.round(outAlpha * 255));
    }
  }
}

/** A checkerboard under every frame, so a "transparent" background is visible as transparency. */
export function contactSheet(frames: ComposedFrame[], frameSize: number, opts: { columns?: number; tile?: number; gap?: number } = {}): Decoded {
  const tile = opts.tile ?? 8;
  const gap = opts.gap ?? 6;
  const columns = Math.max(1, opts.columns ?? Math.min(6, frames.length));
  const rows = Math.ceil(frames.length / columns);
  const width = columns * frameSize + (columns + 1) * gap;
  const height = rows * frameSize + (rows + 1) * gap;
  const out: Decoded = { data: new Uint8Array(width * height * 4), width, height };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dark = (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0;
      const shade = dark ? 210 : 240;
      const i = (y * width + x) * 4;
      put(out.data, i, shade);
      put(out.data, i + 1, shade);
      put(out.data, i + 2, shade);
      put(out.data, i + 3, 255);
    }
  }
  for (const [i, frame] of frames.entries()) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    compositeOver(out, frame.image, gap + col * (frameSize + gap), gap + row * (frameSize + gap));
  }
  return out;
}

/**
 * How much two frames' silhouettes overlap: |A ∩ B| / |A ∪ B| over the alpha masks.
 *
 * This is the one number that separates eight frames of one character from eight drawings of it.
 * A walk cycle whose limbs move still overlaps heavily (measured > 0.6 on a good sheet); frames at
 * 0.2 are different poses of different bodies, and animating them will pop.
 */
export function alphaIoU(a: Decoded, b: Decoded, fromRow = 0, toRow = Infinity): number {
  let intersection = 0;
  let union = 0;
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height, toRow);
  for (let y = Math.max(0, fromRow); y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * a.width + x) * 4 + 3;
      const ib = (y * b.width + x) * 4 + 3;
      const inA = at(a.data, ia) !== 0;
      const inB = at(b.data, ib) !== 0;
      if (inA && inB) intersection++;
      if (inA || inB) union++;
    }
  }
  return union === 0 ? 0 : intersection / union;
}

/** The consistency of a sheet: whole-frame overlap (pose included) and body overlap (identity only). */
export interface Consistency {
  min: number;
  mean: number;
  worst: [number, number] | null;
  /** The same pairwise score over each frame's top 55% — head and torso, which an animation should not change. */
  bodyMin: number;
  bodyMean: number;
}

/**
 * The worst and mean pairwise overlap.
 *
 * Whole-frame overlap is a *pose* number: a walk cycle deliberately moves the legs, so 0.4 there is a
 * working animation, not a broken sheet. The body score looks only at the top of each frame, which is
 * where a different character would show up; that is the one worth failing on.
 */
export function frameConsistency(frames: Decoded[]): Consistency {
  let min = 1;
  let total = 0;
  let bodyMin = 1;
  let bodyTotal = 0;
  let pairs = 0;
  let worst: [number, number] | null = null;
  for (let i = 0; i < frames.length; i++) {
    for (let j = i + 1; j < frames.length; j++) {
      const a = frames[i];
      const b = frames[j];
      if (a === undefined || b === undefined) continue;
      const score = alphaIoU(a, b);
      const body = alphaIoU(a, b, 0, Math.floor(a.height * 0.55));
      total += score;
      bodyTotal += body;
      pairs++;
      if (score < min) {
        min = score;
        worst = [i + 1, j + 1];
      }
      if (body < bodyMin) bodyMin = body;
    }
  }
  return pairs === 0
    ? { min: 1, mean: 1, worst: null, bodyMin: 1, bodyMean: 1 }
    : { min, mean: total / pairs, worst, bodyMin, bodyMean: bodyTotal / pairs };
}

/** One frame of the atlas, as the JSON that ships beside it. */
export interface AtlasFrame {
  name: string;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cell: { row: number; col: number };
  ok: boolean;
  clipped: boolean;
  coverage: number;
  /** Which direction this frame belongs to, when the run drew a set rather than one sheet. */
  direction?: string;
}

export interface Atlas {
  image: string;
  sheet: { width: number; height: number; cols: number; rows: number; frames: number; source: { file: string; width: number; height: number }; directions?: string[] };
  frame: { width: number; height: number; margin: number; scale: number; align: FrameAlign; alphaFloor: number };
  /** One entry per direction when the atlas is stacked (a frame per column, a direction per row). */
  rows?: Array<{ name: string; y: number; frames: number }>;
  frames: AtlasFrame[];
  generator: { provider: string; model: string; prompt: string };
}

/** A caller-safe file stem: no separators, no control characters, never empty. */
export function stemFor(name: string | undefined, fallback: string): string {
  const text = (name ?? "").trim();
  const cleaned = text.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : fallback;
}

/**
 * The same picture, mirrored. How 2D games have made the right-facing view forever.
 *
 * The alternative is a second paid call for a silhouette that must then match the first one exactly,
 * which it will not: a model asked twice for "facing right" answers a different character's right.
 */
export function flipHorizontal(image: Decoded): Decoded {
  const { width, height, data } = image;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = (y * width + (width - 1 - x)) * 4;
      out[to] = at(data, from);
      out[to + 1] = at(data, from + 1);
      out[to + 2] = at(data, from + 2);
      out[to + 3] = at(data, from + 3);
    }
  }
  return { data: out, width, height };
}

/** One direction's place in a stacked atlas. */
export interface AtlasRow {
  name: string;
  /** Top pixel row of this direction's band. */
  y: number;
  frames: number;
}

export interface RowAtlas {
  image: Decoded;
  rows: AtlasRow[];
  columns: number;
}

/**
 * A direction per row, a frame per column: the shape a game imports as one texture.
 *
 * A four-direction set is four cycles that must be cut identically; keeping them in one file means one
 * texture, one rect table and no chance of the side views landing in different canvases. Rows shorter
 * than the longest one are padded with transparent cells rather than rejected — a set whose directions
 * came back with different frame counts is still usable, and the padding is where a game expects it.
 */
export function packAtlasRows(
  rows: Array<{ name: string; frames: ComposedFrame[] }>,
  frameSize: number,
): RowAtlas {
  const columns = Math.max(1, ...rows.map((row) => row.frames.length));
  const width = frameSize * columns;
  const height = frameSize * Math.max(1, rows.length);
  const out: Decoded = { data: new Uint8Array(width * height * 4), width, height };
  const placed: AtlasRow[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    const y = rowIndex * frameSize;
    for (const [colIndex, frame] of row.frames.entries()) {
      if (frame.image.width !== frameSize || frame.image.height !== frameSize) {
        throw new Error(`atlas: ${row.name} frame ${colIndex + 1} is not ${frameSize}px; compose it first`);
      }
      for (let y2 = 0; y2 < frameSize; y2++) {
        const from = y2 * frameSize * 4;
        out.data.set(
          frame.image.data.subarray(from, from + frameSize * 4),
          ((y + y2) * width + colIndex * frameSize) * 4,
        );
      }
    }
    placed.push({ name: row.name, y, frames: row.frames.length });
  }
  return { image: out, rows: placed, columns };
}

/** What one finished frame measures, inside its own export canvas. */
export interface InkMetrics {
  /** Ink box height and width in canvas pixels; 0 for an empty canvas. */
  height: number;
  width: number;
  /** Bottom ink row, and the horizontal centroid of the lowest ink rows (the foot). */
  bottom: number;
  foot: number;
  /** Ink pixels over canvas pixels. */
  coverage: number;
}

export function inkMetrics(frame: Decoded): InkMetrics {
  const { width, height, data } = frame;
  let top = -1;
  let bottom = -1;
  let left = width;
  let right = -1;
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(data, (y * width + x) * 4 + 3) === 0) continue;
      ink++;
      if (top === -1) top = y;
      bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  if (ink === 0) return { height: 0, width: 0, bottom: -1, foot: -1, coverage: 0 };
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, bottom - 3); y <= bottom; y++) {
    for (let x = 0; x < width; x++) {
      if (at(data, (y * width + x) * 4 + 3) === 0) continue;
      sum += x;
      count++;
    }
  }
  return {
    height: bottom - top + 1,
    width: right - left + 1,
    bottom,
    foot: count === 0 ? -1 : Number((sum / count).toFixed(2)),
    coverage: Number((ink / (width * height)).toFixed(4)),
  };
}

/** One frame that does not measure like the rest of its sheet. */
export interface FrameOutlier {
  /** 1-based frame number, the way the report and the pose list count. */
  index: number;
  /** `narrow` (a sliver drawn at another angle), `tall` / `short` (another size), or `both`. */
  kind: "narrow" | "tall" | "short" | "both";
  height: number;
  width: number;
  medianHeight: number;
  medianWidth: number;
}

/**
 * The frames that break a sheet's own normal: a walk cell drawn as a thin sliver reads as another
 * character mid-cycle, and it is the one defect a per-frame measurement catches that a whole-sheet
 * average hides. Tolerances are relative to the sheet's own medians, so a wide pose (arms out) is not
 * an outlier on a wide character.
 */
export function frameOutliers(
  frames: ComposedFrame[],
  opts: { widthTolerance?: number; heightTolerance?: number; minWidth?: number } = {},
): FrameOutlier[] {
  const widthTolerance = opts.widthTolerance ?? 0.22;
  const heightTolerance = opts.heightTolerance ?? 0.12;
  const minWidth = opts.minWidth ?? 8;
  const drawn = frames.filter((frame) => frame.box !== null);
  if (drawn.length < 3) return [];
  const median = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
  };
  const medianHeight = median(drawn.map((frame) => frame.box!.height));
  const medianWidth = median(drawn.map((frame) => frame.box!.width));
  if (medianHeight === 0 || medianWidth === 0) return [];
  const out: FrameOutlier[] = [];
  for (const frame of drawn) {
    const { width, height } = frame.box!;
    const narrow = width < medianWidth * (1 - widthTolerance) && width >= minWidth;
    const tall = height > medianHeight * (1 + heightTolerance);
    const short = height < medianHeight * (1 - heightTolerance);
    if (!narrow && !tall && !short) continue;
    const kind = narrow && (tall || short) ? "both" : narrow ? "narrow" : tall ? "tall" : "short";
    out.push({ index: frame.index, kind, height, width, medianHeight, medianWidth });
  }
  return out;
}

/** Whether a cycle closes: the last frame has to read as the frame before the first. */
export interface LoopFacts {
  /** Overlap between the last frame and the first: the seam the animation jumps across. */
  closure: number;
  /** Overlap between each frame and the next, in cycle order. */
  steps: number[];
  minStep: number;
  maxStep: number;
  /** Adjacent pairs that are effectively the same drawing — a stalled limb, or a duplicated cell. */
  repeats: Array<[number, number]>;
}

/**
 * The numbers a cycle lives or dies by.
 *
 * `closure` is the seam: on a walk, the last pose leads back into the first, so a low number means the
 * animation pops every time it loops. `steps` is the evenness of the motion: one big gap and seven tiny
 * ones is a hitch, not a cycle. `repeats` catches the failure a model makes most — two cells drawn
 * identically, so a limb freezes for a frame.
 */
export function loopFacts(frames: Decoded[], opts: { repeatAbove?: number } = {}): LoopFacts {
  const repeatAbove = opts.repeatAbove ?? 0.97;
  if (frames.length === 0) return { closure: 0, steps: [], minStep: 0, maxStep: 0, repeats: [] };
  const steps: number[] = [];
  const repeats: Array<[number, number]> = [];
  for (let i = 0; i < frames.length; i++) {
    const a = frames[i];
    const b = frames[(i + 1) % frames.length];
    if (a === undefined || b === undefined) continue;
    const score = alphaIoU(a, b);
    if (i + 1 < frames.length) {
      steps.push(Number(score.toFixed(3)));
      if (score >= repeatAbove) repeats.push([i + 1, i + 2]);
    }
  }
  const closurePair: [Decoded, Decoded] | null =
    frames.length > 1 && frames[0] !== undefined && frames[frames.length - 1] !== undefined
      ? [frames[frames.length - 1] as Decoded, frames[0]]
      : null;
  const closure = closurePair === null ? 1 : alphaIoU(closurePair[0], closurePair[1]);
  return {
    closure: Number(closure.toFixed(3)),
    steps,
    minStep: steps.length === 0 ? 0 : Math.min(...steps),
    maxStep: steps.length === 0 ? 0 : Math.max(...steps),
    repeats,
  };
}
