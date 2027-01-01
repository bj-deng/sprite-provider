/**
 * One call in, a usable sprite sheet out — or four of them, one per facing.
 *
 * This is the driver the `generate_sprite_sheet` tool calls: it asks a provider for a grid, runs the
 * measured repair from `sheet.ts`, and writes what a game (or an artist) can open — the raw answers, the
 * cleaned sheets, one PNG per frame, a stacked atlas with its rect table, the engine-shaped export, an
 * animated preview per direction, and a report of every number it measured.
 *
 * The four-way set is the reason this file is longer than a single sheet needs. A walk cycle that only
 * faces the camera is half a game asset, so `directions` draws one sheet per facing, mirrors `right` from
 * `left` instead of paying for a second silhouette, and keeps the results in one atlas so they cannot
 * drift apart. Each facing is its own billed call; that is said in the result rather than hidden.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { DIRECTIONS, parseDirections, planDirectionWork, type DirectionName } from "./directions.js";
import { buildEngineAtlas, engineRowsFor } from "./engine.js";
import { ProviderError } from "./errors.js";
import { encodeGif, gifDelayMs } from "./gif.js";
import { resolve } from "./registry.js";
import { buildSheetReport, type ReportDirection } from "./report.js";
import {
  buildSheetPrompt,
  cleanAlpha,
  composeFrames,
  contactSheet,
  decodePng,
  encodePng,
  flipHorizontal,
  frameConsistency,
  frameSpreadFacts,
  gridFor,
  inkMetrics,
  loopFacts,
  packAtlas,
  packAtlasRows,
  planSheetSize,
  posesFor,
  sliceSheet,
  stemFor,
  type ActionName,
  type Atlas,
  type ComposeResult,
  type ComposedFrame,
  type Consistency,
  type FrameAlign,
  type Grid,
  type SheetLayout,
  type SheetSlice,
} from "./sheet.js";

export interface SpriteSheetRequest {
  /** What the character and the action are. The mechanical sheet constraints are added here. */
  prompt: string;
  provider: string;
  /** Frames to cut. Default 8 (a 4x2 walk sheet, no wasted cell). */
  frames?: number;
  cols?: number;
  rows?: number;
  layout?: SheetLayout;
  /** Export canvas per frame, in pixels. Default 128. */
  frameSize?: number;
  /** Transparent border inside the export canvas. Default 0. */
  margin?: number;
  /** Alpha at or below this is background. Default 16. */
  alphaFloor?: number;
  defringe?: boolean;
  align?: FrameAlign;
  /** `height` (default) evens out frames drawn at different sizes; `none` keeps one factor. */
  normalize?: "none" | "height";
  /** A canned pose script whose frames are named in the prompt: walk, run, idle, attack, jump, cast. */
  action?: ActionName;
  /** Per-frame poses, overriding `action`. Entry 1 is the top-left cell. */
  poses?: string[];
  /**
   * Draw one character first, then use it as the sheet's reference. Two billed calls instead of one, and
   * the one lever that measurably raises frame-to-frame consistency. With `directions`, the one
   * reference is used by every facing, which is what keeps a four-way set the same character.
   */
  anchor?: boolean;
  /** The sheet request's own size; omitted, `planSheetSize` picks the biggest the provider takes. */
  size?: string;
  model?: string;
  referenceImage?: string;
  outputDir?: string;
  /** Folder and file stem. Default `sheet-<time>`. */
  name?: string;
  contact?: boolean;
  /**
   * The facings to draw: `["down","left","right","up"]`, or `"4"` for that set. Each facing is one
   * billed generation call; omitted, one free-form sheet is drawn exactly as before.
   */
  directions?: string[] | string;
  /** Derive `right` by mirroring `left` instead of drawing it (default true — it is the same silhouette). */
  mirrorRight?: boolean;
  /** Playback rate of the animated preview, frames per second. Default 12. */
  fps?: number;
  /** Write one animated GIF per direction. Default true. */
  gif?: boolean;
  /** Write the measured report. Default true. */
  report?: boolean;
  /** Write the TexturePacker/Phaser rect table. Default true. */
  engineJson?: boolean;
}

export interface SpriteSheetMeasurement {
  grid: Grid;
  sheetSize: { width: number; height: number };
  cellSize: { width: number; height: number };
  /** Before compose, in sheet pixels. */
  baselineSpread: number;
  heightSpread: number;
  widthSpread: number;
  /** After compose: every frame's bottom ink row. One value means one ground line. */
  bottoms: number[];
  bottomSpread: number;
  scale: number;
  /** Each frame's own factor: uneven values mean the frames came back at different sizes. */
  scales: number[];
  coverage: number[];
  empty: number[];
  clipped: number[];
  veil: { median: number; fraction: number; zeroFraction: number; floored: number };
  fringeFraction: number;
  /** Pairwise silhouette overlap between frames: 1 is one character, 0.2 is different drawings. */
  consistency: {
    /** Whole-frame overlap: a pose number, low is normal for a walk. */
    min: number;
    mean: number;
    worst: number[] | null;
    /** Head-and-torso overlap: an identity number, and the one a warning is worth. */
    bodyMin: number;
    bodyMean: number;
  };
  /** How the cycle closes and steps, per direction. */
  loops: Array<{ direction: string; closure: number; minStep: number; maxStep: number; repeats: string[] }>;
  /** Billed generation calls this run made (anchor and each drawn direction count one). */
  calls: number;
}

/** One direction's outcome, as the result reports it. */
export interface DirectionOutcome {
  direction: string;
  label: string;
  /** `true` when this direction is a mirror of another one rather than its own drawing. */
  mirrored: boolean;
  source: string | null;
  frames: string[];
  gif: string | null;
  loop: { closure: number; minStep: number; maxStep: number; repeats: string[] };
}

export interface SpriteSheetResult {
  provider: string;
  model: string;
  /** The character reference the sheet was drawn from, when `anchor` asked for one. */
  anchor: string | null;
  /** The pose script that went into the prompt, one line per frame. */
  poses: string[];
  /** Raw model answer of the first drawn direction, exactly as received. */
  source: string;
  /** The same sheet with the background floored to alpha 0. */
  sheet: string;
  frames: string[];
  atlas: string;
  atlasJson: string;
  /** TexturePacker/Phaser-shaped rect table, when the run wrote one. */
  engineJson: string | null;
  /** The measured report, when the run wrote one. */
  report: string | null;
  contact: string | null;
  frameSize: number;
  prompt: string;
  directions: DirectionOutcome[];
  gifs: string[];
  measurements: SpriteSheetMeasurement;
  warnings: string[];
  /** Every file written, in a reading order. */
  files: string[];
}

const percent = (value: number): string => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;

interface DrawnSheet {
  direction: string;
  label: string;
  /** The provider and model the answer really came from, as the adapter reported them. */
  provider: string;
  model: string;
  mirrored: boolean;
  source: string | null;
  prompt: string;
  cleaned: Awaited<ReturnType<typeof cleanAlpha>>;
  slice: SheetSlice;
  spread: { baselineSpread: number; heightSpread: number; widthSpread: number };
  composed: ComposeResult;
  frames: ComposedFrame[];
  consistency: Consistency;
  loop: ReturnType<typeof loopFacts>;
  warnings: string[];
  gif: string | null;
  framesDir: string;
  frameFiles: string[];
}

/** The whole pipeline for one sheet, or one per facing when `directions` names several. */
export async function generateSpriteSheet(req: SpriteSheetRequest): Promise<SpriteSheetResult> {
  const frameSize = req.frameSize ?? 128;
  const margin = req.margin ?? 0;
  const alphaFloor = req.alphaFloor ?? 16;
  const align: FrameAlign = req.align ?? "bottom-centroid";
  const normalize = req.normalize ?? "height";
  const grid = gridFor(req.frames ?? 8, {
    ...(req.layout === undefined ? {} : { layout: req.layout }),
    ...(req.cols === undefined ? {} : { cols: req.cols }),
    ...(req.rows === undefined ? {} : { rows: req.rows }),
  });
  if (frameSize < 16) throw new Error(`sprite-sheet: frameSize ${frameSize} is too small to be a frame`);
  if (margin * 2 >= frameSize) throw new Error(`sprite-sheet: margin ${margin} leaves no room in a ${frameSize}px frame`);

  const provider = resolve(req.provider);
  const directions = parseDirections(req.directions);
  const work = planDirectionWork(directions, { mirrorRight: req.mirrorRight });
  const poses = req.poses !== undefined && req.poses.length > 0
    ? req.poses
    : req.action === undefined
      ? []
      : posesFor(req.action, grid.frames);

  const outDir = path.resolve(req.outputDir ?? path.join(process.cwd(), "output"));
  const stem = stemFor(req.name, `sheet-${Date.now().toString(36)}`);
  const dir = path.join(outDir, stem);
  const framesRoot = path.join(dir, "frames");
  await mkdir(framesRoot, { recursive: true });

  const warnings: string[] = [];
  let calls = 0;
  let anchor: string | null = null;
  let referenceImage = req.referenceImage;
  if (req.anchor === true && referenceImage === undefined) {
    const reference = await provider.generate({
      provider: req.provider,
      prompt: `角色设定图：${req.prompt.trim()}。单个角色，正侧面站姿，全身入画，居中等大，纯透明背景，像素风。`,
      size: "1024x1024",
      transparent: true,
      ...(req.model === undefined ? {} : { model: req.model }),
      outputDir: dir,
    });
    calls++;
    anchor = reference.files[0] ?? null;
    if (anchor === null) warnings.push("anchor: the character reference call answered no file; the sheet was drawn from text alone");
    else {
      referenceImage = anchor;
      warnings.push(`anchor: the sheet was drawn from ${path.basename(anchor)} (this is the second billed call)`);
    }
  }

  const plan = req.size === undefined
    ? planSheetSize(grid, frameSize, req.provider)
    : { size: req.size, width: 0, height: 0, cell: 0, note: `requested ${req.size}` };

  /** Draw and repair one facing, or the single free-form sheet when `one` is null. */
  const draw = async (one: DirectionName | null): Promise<DrawnSheet> => {
    const direction = one ?? "single";
    const label = one === null ? "图集" : DIRECTIONS[one].label;
    const facing = one === null ? undefined : DIRECTIONS[one].facing;
    const prompt = buildSheetPrompt(req.prompt, grid, poses, facing);
    const generated = await provider.generate({
      provider: req.provider,
      prompt,
      size: plan.size,
      transparent: true,
      ...(req.model === undefined ? {} : { model: req.model }),
      ...(referenceImage === undefined ? {} : { referenceImage }),
      outputDir: dir,
    });
    calls++;
    const own: string[] = [];
    for (const warning of generated.warnings ?? []) own.push(warning);
    const source = generated.files[0];
    if (source === undefined) {
      throw new ProviderError({
        provider: req.provider,
        code: "bad-response",
        message: `${req.provider}: the sheet request answered no file`,
      });
    }

    const decoded = await decodePng(await readFile(source));
    const cleaned = cleanAlpha(decoded, {
      floor: alphaFloor,
      ...(req.defringe === undefined ? {} : { defringe: req.defringe }),
    });
    const slice = sliceSheet(cleaned.image, grid);
    const spread = frameSpreadFacts(slice);
    const composed = composeFrames(cleaned.image, slice, { frameSize, margin, align, normalize });
    const loop = loopFacts(composed.frames.filter((frame) => frame.box !== null).map((frame) => frame.image));

    const framesDir = one === null ? framesRoot : path.join(framesRoot, direction);
    await mkdir(framesDir, { recursive: true });
    const frameFiles: string[] = [];
    for (const frame of composed.frames) {
      const name = one === null
        ? `${stem}-f${String(frame.index).padStart(2, "0")}.png`
        : `${stem}-${direction}-f${String(frame.index).padStart(2, "0")}.png`;
      const file = path.join(framesDir, name);
      await writeFile(file, await encodePng(frame.image));
      frameFiles.push(file);
    }

    return {
      direction,
      label,
      provider: generated.provider,
      model: generated.model,
      mirrored: false,
      source,
      prompt,
      cleaned,
      slice,
      spread,
      composed,
      frames: composed.frames,
      consistency: frameConsistency(composed.frames.filter((frame) => frame.box !== null).map((frame) => frame.image)),
      loop,
      warnings: own,
      gif: null,
      framesDir,
      frameFiles,
    };
  };

  // --- what to draw, and what to flip -----------------------------------------------------
  const sheets = new Map<string, DrawnSheet>();
  for (const one of work.draw) sheets.set(one, await draw(one));
  if (directions.length === 0) sheets.set("single", await draw(null));
  for (const pair of work.mirror) {
    const from = sheets.get(pair.from);
    if (from === undefined) continue;
    const mirroredFrames = from.frames.map((frame) => ({
      ...frame,
      image: flipHorizontal(frame.image),
      ...(frame.box === null ? {} : { box: { ...frame.box, x: frameSize - frame.box.x - frame.box.width } }),
    }));
    const framesDir = path.join(framesRoot, pair.to);
    await mkdir(framesDir, { recursive: true });
    const frameFiles: string[] = [];
    for (const frame of mirroredFrames) {
      const file = path.join(framesDir, `${stem}-${pair.to}-f${String(frame.index).padStart(2, "0")}.png`);
      await writeFile(file, await encodePng(frame.image));
      frameFiles.push(file);
    }
    const loop = loopFacts(mirroredFrames.filter((frame) => frame.box !== null).map((frame) => frame.image));
    sheets.set(pair.to, {
      direction: pair.to,
      label: DIRECTIONS[pair.to].label,
      provider: from.provider,
      model: from.model,
      mirrored: true,
      source: from.source,
      prompt: from.prompt,
      cleaned: from.cleaned,
      slice: from.slice,
      spread: from.spread,
      composed: from.composed,
      frames: mirroredFrames,
      consistency: from.consistency,
      loop,
      warnings: [],
      gif: null,
      framesDir,
      frameFiles,
    });
  }

  // Canonical order: the order the caller asked for, so the atlas rows read the same way every run.
  const order = directions.length === 0 ? ["single"] : directions;
  const ordered: DrawnSheet[] = order
    .map((one) => sheets.get(one))
    .filter((one): one is DrawnSheet => one !== undefined);

  // --- sheets, atlases, previews ---------------------------------------------------------
  const sheetFiles: string[] = [];
  for (const one of ordered) {
    const file = path.join(dir, `${stem}${one.direction === "single" ? "" : `-${one.direction}`}-clean.png`);
    await writeFile(file, await encodePng(one.cleaned.image));
    sheetFiles.push(file);
  }

  const first = ordered[0];
  if (first === undefined) throw new Error("sprite-sheet: nothing was drawn");

  let atlasImage;
  let atlasRows: Array<{ name: string; y: number; frames: number }> | undefined;
  if (ordered.length === 1) {
    atlasImage = packAtlas(first.frames, frameSize);
  } else {
    const packed = packAtlasRows(ordered.map((one) => ({ name: one.direction, frames: one.frames })), frameSize);
    atlasImage = packed.image;
    atlasRows = packed.rows;
  }
  const atlasFile = path.join(dir, `${stem}-atlas.png`);
  await writeFile(atlasFile, await encodePng(atlasImage));

  const atlas: Atlas = {
    image: path.basename(atlasFile),
    sheet: {
      width: atlasImage.width,
      height: atlasImage.height,
      cols: grid.cols,
      rows: grid.rows,
      frames: grid.frames,
      source: { file: first.source === null ? "" : path.basename(first.source), width: first.slice.width, height: first.slice.height },
      ...(ordered.length > 1 ? { directions: ordered.map((one) => one.direction) } : {}),
    },
    frame: { width: frameSize, height: frameSize, margin, scale: first.composed.scale, align, alphaFloor },
    ...(atlasRows === undefined ? {} : { rows: atlasRows }),
    frames: ordered.flatMap((one, rowIndex) =>
      one.frames.map((frame, i) => {
        const sliced = one.slice.frames[i];
        const prefix = one.direction === "single" ? "" : `${one.direction}/`;
        return {
          name: `${prefix}f${String(frame.index).padStart(2, "0")}`,
          index: frame.index,
          x: i * frameSize,
          y: (ordered.length === 1 ? 0 : rowIndex) * frameSize,
          width: frameSize,
          height: frameSize,
          cell: { row: sliced?.row ?? 0, col: sliced?.col ?? 0 },
          ok: frame.box !== null,
          clipped: sliced?.clipped ?? false,
          coverage: Number((sliced?.coverage ?? 0).toFixed(4)),
          ...(one.direction === "single" ? {} : { direction: one.direction }),
        };
      }),
    ),
    generator: { provider: first.provider, model: first.model, prompt: first.prompt },
  };
  const atlasJsonFile = path.join(dir, `${stem}-atlas.json`);
  await writeFile(atlasJsonFile, `${JSON.stringify(atlas, null, 2)}\n`);

  let contactFile: string | null = null;
  if (req.contact !== false) {
    contactFile = path.join(dir, `${stem}-contact.png`);
    await writeFile(contactFile, await encodePng(contactSheet(ordered.flatMap((one) => one.frames), frameSize)));
  }

  // --- animated previews ------------------------------------------------------------------
  const gifs: string[] = [];
  if (req.gif !== false) {
    const delay = gifDelayMs(req.fps ?? 12);
    for (const one of ordered) {
      const drawn = one.frames.filter((frame) => frame.box !== null).map((frame) => frame.image);
      if (drawn.length < 2) continue;
      const file = path.join(dir, `${stem}${one.direction === "single" ? "" : `-${one.direction}`}-anim.gif`);
      await writeFile(file, encodeGif(drawn, { delayMs: delay }));
      one.gif = file;
      gifs.push(file);
    }
  }

  // --- the engine-shaped rect table ---------------------------------------------------------
  let engineJsonFile: string | null = null;
  if (req.engineJson !== false) {
    const tags = atlasRows === undefined
      ? [{ tag: (req.action ?? "frame").replace(/[^\w-]+/g, "_"), frames: first.frames.length }]
      : engineRowsFor(req.action ?? "frame", atlasRows);
    const engine = buildEngineAtlas({
      image: path.basename(atlasFile),
      width: atlasImage.width,
      height: atlasImage.height,
      frameSize,
      rows: tags,
      app: "sprite-provider",
      version: "0.4.0",
    });
    engineJsonFile = path.join(dir, `${stem}-phaser.json`);
    await writeFile(engineJsonFile, `${JSON.stringify(engine, null, 2)}\n`);
  }

  // --- what actually happened, as numbers --------------------------------------------------
  const loopSummary = ordered.map((one) => ({
    direction: one.direction,
    closure: one.loop.closure,
    minStep: one.loop.minStep,
    maxStep: one.loop.maxStep,
    repeats: one.loop.repeats.map((pair) => pair.join("-")),
  }));

  for (const one of ordered) {
    const tag = one.direction === "single" ? "" : `${one.direction}: `;
    if (one.mirrored) {
      // A mirrored facing is the same pixels as its source, so re-measuring its veil, drift and scale
      // would repeat the source's warnings word for word. It gets the one line that is its own, plus the
      // loop numbers it inherits unchanged.
      warnings.push(
        `${tag}mirrored from the ${work.mirror.find((pair) => pair.to === one.direction)?.from ?? "other"} facing ` +
          `instead of drawn: no extra call, and the silhouette matches by construction`,
      );
      for (const [i, step] of one.loop.steps.entries()) {
        if (step < 0.25) {
          warnings.push(
            `${tag}loop: frames ${i + 1}-${i + 2} share only ${percent(step)} of their silhouette — the pose jumps there`,
          );
        }
      }
      continue;
    }
    if (one !== first && one.source !== null && ordered.length > 1) {
      warnings.push(`${tag}this facing was its own billed call (${path.basename(one.source)})`);
    }
    const drawn = one.frames.filter((frame) => frame.box !== null);
    if (drawn.length > 1 && one.consistency.min < 0.32) {
      warnings.push(
        `${tag}the worst pair (${one.consistency.worst?.join("-") ?? "?"}) overlaps only ${percent(one.consistency.min)} ` +
          `(head-and-torso ${percent(one.consistency.bodyMin)}) — these read as separate drawings rather than one ` +
          `character's frames; judge by eye on the contact sheet, and set anchor or pass a referenceImage to lock the character`,
      );
    }
    if (one.cleaned.stats.veilFraction > 0.02) {
      warnings.push(
        `${tag}background: ${percent(one.cleaned.stats.veilFraction)} of the sheet sat at alpha 1-${alphaFloor - 1} ` +
          `(median ${one.cleaned.stats.veilMedian}), not at alpha 0 — a game engine would draw that veil; ` +
          `${one.cleaned.floored} px floored to 0`,
      );
    }
    if (one.cleaned.stats.zeroFraction < 0.02 && one.cleaned.stats.veilFraction <= 0.02) {
      warnings.push(`${tag}background: no pixel was fully transparent, and none was caught by the alpha floor — check the sheet by eye`);
    }
    if (one.cleaned.stats.fringeFraction > 0.005) {
      warnings.push(
        `${tag}edges: ${percent(one.cleaned.stats.fringeFraction)} of pixels are light pixels on a low-alpha edge ` +
          `(the model mixed the subject with white); set defringe to drop them, or leave them if the subject is light`,
      );
    }
    if (one.slice.empty.length > 0) {
      warnings.push(`${tag}cells ${one.slice.empty.join(", ")} came back empty — the sheet is missing frames`);
    }
    if (one.slice.clipped.length > 0) {
      warnings.push(
        `${tag}cells ${one.slice.clipped.join(", ")} touch their cell border: the grid cut them, or the character is ` +
          `wider than one cell — those frames may be incomplete`,
      );
    }
    if (one.spread.baselineSpread > 0) {
      warnings.push(
        `${tag}frames drifted: baseline spread ${one.spread.baselineSpread}px over a ${one.slice.cellHeight}px cell ` +
          `(height spread ${one.spread.heightSpread}px) — every frame was bottom-aligned to one line`,
      );
    }
    const uneven = one.composed.scales.filter((value) => Math.abs(value - one.composed.scale) > 0.001).length;
    if (normalize === "height" && uneven > 0) {
      warnings.push(
        `${tag}size: ${uneven} of ${one.composed.scales.length} frames were drawn at another height and scaled toward the sheet's ` +
          `median (${one.composed.scales.map((value) => value.toFixed(2)).join(", ")})`,
      );
    }
    if (one.composed.scale !== 1) {
      warnings.push(`${tag}scale: every frame scaled by ${one.composed.scale.toFixed(3)} (nearest neighbour, kept on a pixel grid) to fit ${frameSize}px`);
    }
    if (one.composed.overflow.length > 0) {
      warnings.push(`${tag}frames ${one.composed.overflow.join(", ")} are wider than the ${frameSize}px canvas even after scaling and were clipped`);
    }
    for (const own of one.warnings) warnings.push(`${tag}${own}`);
    // The cycle numbers, as warnings only when they say something a person should act on.
    if (drawn.length > 2) {
      if (one.loop.closure < 0.25) {
        warnings.push(
          `${tag}loop: the last frame overlaps the first by only ${percent(one.loop.closure)} — the animation will pop ` +
            `every time it wraps; reorder the poses or reroll this direction`,
        );
      }
      if (one.loop.repeats.length > 0) {
        warnings.push(
          `${tag}loop: cells ${one.loop.repeats.map((pair) => pair.join("-")).join(", ")} are the same drawing ` +
            `(overlap ≥ 97%) — that limb freezes for a frame`,
        );
      }
      if (one.loop.maxStep > 0 && one.loop.minStep > 0 && one.loop.maxStep / one.loop.minStep > 4) {
        warnings.push(
          `${tag}loop: steps range ${one.loop.minStep.toFixed(2)}–${one.loop.maxStep.toFixed(2)} — the motion is uneven, ` +
            `one gap is much bigger than the others`,
        );
      }
    }
  }
  if (grid.frames < grid.cols * grid.rows) {
    warnings.push(`grid: ${grid.cols}x${grid.rows} was cut to the ${grid.frames} frames asked for; ${grid.cols * grid.rows - grid.frames} cells ignored`);
  }

  // --- the measured report ------------------------------------------------------------------
  const reportDirections: ReportDirection[] = ordered.map((one) => ({
    direction: one.direction,
    label: one.label,
    mirrored: one.mirrored,
    source: one.source === null ? null : path.basename(one.source),
    grid,
    frames: one.frames.map((frame) => ({ index: frame.index, metrics: inkMetrics(frame.image) })),
    spreads: { baseline: one.spread.baselineSpread, height: one.spread.heightSpread, width: one.spread.widthSpread },
    consistency: one.consistency,
    loop: one.loop,
    warnings: one.warnings,
  }));

  const allFrameFiles = ordered.flatMap((one) => one.frameFiles);
  const files: string[] = [
    ...sheetFiles,
    atlasFile,
    atlasJsonFile,
    ...(engineJsonFile === null ? [] : [engineJsonFile]),
    ...(contactFile === null ? [] : [contactFile]),
    ...gifs,
    ...(anchor === null ? [] : [anchor]),
    ...allFrameFiles,
  ];

  let reportFile: string | null = null;
  if (req.report !== false) {
    reportFile = path.join(dir, `${stem}-report.md`);
    await writeFile(
      reportFile,
      buildSheetReport({
        name: stem,
        provider: first.provider,
        model: first.model,
        action: req.action ?? null,
        frameSize,
        alphaFloor,
        align,
        normalize,
        directions: reportDirections,
        calls,
        files: [...files, reportFile],
        warnings,
      }),
    );
    files.push(reportFile);
  }

  const firstLoop = loopSummary[0];
  return {
    provider: first.provider,
    model: first.model,
    anchor,
    poses,
    source: first.source ?? "",
    sheet: sheetFiles[0] ?? "",
    frames: allFrameFiles,
    atlas: atlasFile,
    atlasJson: atlasJsonFile,
    engineJson: engineJsonFile,
    report: reportFile,
    contact: contactFile,
    frameSize,
    prompt: first.prompt,
    directions: ordered.map((one) => ({
      direction: one.direction,
      label: one.label,
      mirrored: one.mirrored,
      source: one.source === null ? null : path.basename(one.source),
      frames: one.frameFiles,
      gif: one.gif,
      loop: {
        closure: one.loop.closure,
        minStep: one.loop.minStep,
        maxStep: one.loop.maxStep,
        repeats: one.loop.repeats.map((pair) => pair.join("-")),
      },
    })),
    gifs,
    measurements: {
      grid,
      sheetSize: { width: first.slice.width, height: first.slice.height },
      cellSize: { width: first.slice.cellWidth, height: first.slice.cellHeight },
      baselineSpread: first.spread.baselineSpread,
      heightSpread: first.spread.heightSpread,
      widthSpread: first.spread.widthSpread,
      bottoms: first.frames.filter((frame) => frame.box !== null).map((frame) => frame.bottom),
      bottomSpread: (() => {
        const bottoms = first.frames.filter((frame) => frame.box !== null).map((frame) => frame.bottom);
        return bottoms.length === 0 ? 0 : Math.max(...bottoms) - Math.min(...bottoms);
      })(),
      scale: first.composed.scale,
      scales: first.composed.scales,
      coverage: first.slice.frames.map((one) => Number(one.coverage.toFixed(4))),
      empty: first.slice.empty,
      clipped: first.slice.clipped,
      veil: {
        median: first.cleaned.stats.veilMedian,
        fraction: Number(first.cleaned.stats.veilFraction.toFixed(4)),
        zeroFraction: Number(first.cleaned.stats.zeroFraction.toFixed(4)),
        floored: first.cleaned.floored,
      },
      fringeFraction: Number(first.cleaned.stats.fringeFraction.toFixed(4)),
      consistency: {
        min: Number(first.consistency.min.toFixed(3)),
        mean: Number(first.consistency.mean.toFixed(3)),
        worst: first.consistency.worst,
        bodyMin: Number(first.consistency.bodyMin.toFixed(3)),
        bodyMean: Number(first.consistency.bodyMean.toFixed(3)),
      },
      loops: loopSummary,
      calls,
    },
    warnings,
    files,
  };
}

/** Kept for callers that want the closure of one cycle without building a full run. */
export function cycleClosure(frames: ComposedFrame[]): number {
  const drawn = frames.filter((frame) => frame.box !== null).map((frame) => frame.image);
  return loopFacts(drawn).closure;
}

/** The first direction's loop summary, for the tool's one-line render. */
export function loopLine(summary: SpriteSheetMeasurement["loops"]): string {
  const first = summary[0];
  if (first === undefined) return "-";
  return `${(first.closure * 100).toFixed(0)}% closure, steps ${first.minStep.toFixed(2)}-${first.maxStep.toFixed(2)}`;
}
