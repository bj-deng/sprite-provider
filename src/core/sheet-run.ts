/**
 * One call in, a usable sprite sheet out.
 *
 * This is the driver the `generate_sprite_sheet` tool calls: it asks a provider for a grid, then runs
 * the measured repair from `sheet.ts` and writes what a game (or an artist) can open — the raw answer,
 * the cleaned sheet, one PNG per frame, a one-row atlas with its rect table, and a checkerboard
 * preview. Every claim in `warnings` comes from a number measured here, never from the prompt.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { ProviderError } from "./errors.js";
import { resolve } from "./registry.js";
import {
  buildSheetPrompt,
  decodePng,
  cleanAlpha,
  composeFrames,
  contactSheet,
  encodePng,
  frameConsistency,
  frameSpreadFacts,
  gridFor,
  packAtlas,
  planSheetSize,
  posesFor,
  sliceSheet,
  stemFor,
  type ActionName,
  type Atlas,
  type FrameAlign,
  type Grid,
  type SheetLayout,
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
   * the one lever that measurably raises frame-to-frame consistency.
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
}

export interface SpriteSheetResult {
  provider: string;
  model: string;
  /** The character reference the sheet was drawn from, when `anchor` asked for one. */
  anchor: string | null;
  /** The pose script that went into the prompt, one line per frame. */
  poses: string[];
  /** Raw model answer, exactly as received. */
  source: string;
  /** The same sheet with the background floored to alpha 0. */
  sheet: string;
  frames: string[];
  atlas: string;
  atlasJson: string;
  contact: string | null;
  frameSize: number;
  prompt: string;
  measurements: SpriteSheetMeasurement;
  warnings: string[];
  /** Every file written, in a reading order. */
  files: string[];
}

const percent = (value: number): string => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;

/** The whole pipeline for one sheet. Throws a provider's own error rather than a rearranged one. */
export async function generateSpriteSheet(req: SpriteSheetRequest): Promise<SpriteSheetResult> {
  const frameSize = req.frameSize ?? 128;
  const margin = req.margin ?? 0;
  const alphaFloor = req.alphaFloor ?? 16;
  const align: FrameAlign = req.align ?? "bottom-centroid";
  const grid = gridFor(req.frames ?? 8, {
    ...(req.layout === undefined ? {} : { layout: req.layout }),
    ...(req.cols === undefined ? {} : { cols: req.cols }),
    ...(req.rows === undefined ? {} : { rows: req.rows }),
  });
  if (frameSize < 16) throw new Error(`sprite-sheet: frameSize ${frameSize} is too small to be a frame`);
  if (margin * 2 >= frameSize) throw new Error(`sprite-sheet: margin ${margin} leaves no room in a ${frameSize}px frame`);

  const provider = resolve(req.provider);
  const poses = req.poses !== undefined && req.poses.length > 0
    ? req.poses
    : req.action === undefined
      ? []
      : posesFor(req.action, grid.frames);
  const prompt = buildSheetPrompt(req.prompt, grid, poses);
  const plan = req.size === undefined
    ? planSheetSize(grid, frameSize, req.provider)
    : { size: req.size, width: 0, height: 0, cell: 0, note: `requested ${req.size}` };

  const outDir = path.resolve(req.outputDir ?? path.join(process.cwd(), "output"));
  const stem = stemFor(req.name, `sheet-${Date.now().toString(36)}`);
  const dir = path.join(outDir, stem);
  const framesDir = path.join(dir, "frames");
  await mkdir(framesDir, { recursive: true });

  const warnings: string[] = [];
  let anchor: string | null = null;
  let referenceImage = req.referenceImage;
  if (req.anchor === true && referenceImage === undefined) {
    const reference = await provider.generate({
      provider: req.provider,
      prompt: `角色设定图：${req.prompt.trim()}。单个角色，正侧面站姿，全身入画，居中等大，纯透明背景，像素风。`,
      size: provider.name === "qwen" ? "1024x1024" : "1024x1024",
      transparent: true,
      ...(req.model === undefined ? {} : { model: req.model }),
      outputDir: dir,
    });
    anchor = reference.files[0] ?? null;
    if (anchor === null) warnings.push("anchor: the character reference call answered no file; the sheet was drawn from text alone");
    else {
      referenceImage = anchor;
      warnings.push(`anchor: the sheet was drawn from ${path.basename(anchor)} (this is the second billed call)`);
    }
  }
  const generated = await provider.generate({
    provider: req.provider,
    prompt,
    size: plan.size,
    transparent: true,
    ...(req.model === undefined ? {} : { model: req.model }),
    ...(referenceImage === undefined ? {} : { referenceImage }),
    outputDir: dir,
  });
  for (const warning of generated.warnings ?? []) warnings.push(warning);
  const source = generated.files[0];
  if (source === undefined) {
    throw new ProviderError({
      provider: req.provider,
      code: "bad-response",
      message: `${req.provider}: the sheet request answered no file`,
    });
  }

  const decoded = await decodePng(await readFile(source));

  const cleaned = cleanAlpha(decoded, { floor: alphaFloor, ...(req.defringe === undefined ? {} : { defringe: req.defringe }) });
  const sheetFile = path.join(dir, `${stem}-clean.png`);
  await writeFile(sheetFile, await encodePng(cleaned.image));

  const slice = sliceSheet(cleaned.image, grid);
  const spread = frameSpreadFacts(slice);
  const normalize = req.normalize ?? "height";
  const composed = composeFrames(cleaned.image, slice, { frameSize, margin, align, normalize });

  const frameFiles: string[] = [];
  for (const frame of composed.frames) {
    const file = path.join(framesDir, `${stem}-f${String(frame.index).padStart(2, "0")}.png`);
    await writeFile(file, await encodePng(frame.image));
    frameFiles.push(file);
  }

  const atlasImage = packAtlas(composed.frames, frameSize);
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
      source: { file: path.basename(source), width: slice.width, height: slice.height },
    },
    frame: { width: frameSize, height: frameSize, margin, scale: composed.scale, align, alphaFloor },
    frames: composed.frames.map((frame, i) => {
      const sliced = slice.frames[i];
      return {
        name: `f${String(frame.index).padStart(2, "0")}`,
        index: frame.index,
        x: i * frameSize,
        y: 0,
        width: frameSize,
        height: frameSize,
        cell: { row: sliced?.row ?? 0, col: sliced?.col ?? 0 },
        ok: frame.box !== null,
        clipped: sliced?.clipped ?? false,
        coverage: Number((sliced?.coverage ?? 0).toFixed(4)),
      };
    }),
    generator: { provider: generated.provider, model: generated.model, prompt },
  };
  const atlasJsonFile = path.join(dir, `${stem}-atlas.json`);
  await writeFile(atlasJsonFile, `${JSON.stringify(atlas, null, 2)}\n`);

  let contactFile: string | null = null;
  if (req.contact !== false) {
    contactFile = path.join(dir, `${stem}-contact.png`);
    await writeFile(contactFile, await encodePng(contactSheet(composed.frames, frameSize)));
  }

  // --- what actually happened, as numbers ------------------------------------------------
  const drawn = composed.frames.filter((one) => one.box !== null);
  const consistency = frameConsistency(drawn.map((one) => one.image));
  if (drawn.length > 1 && consistency.min < 0.32) {
    // A low whole-frame overlap is normal for a cycle whose limbs swing (measured 0.33-0.44 on good
    // knight walks), so the line only fires when the frames barely resemble each other at all.
    warnings.push(
      `frames: the worst pair (${consistency.worst?.join("-") ?? "?"}) overlaps only ${percent(consistency.min)} ` +
        `(head-and-torso ${percent(consistency.bodyMin)}) — these read as separate drawings rather than one ` +
        `character's frames; judge by eye on the contact sheet, and set anchor or pass a referenceImage to lock the character`,
    );
  }
  const bottoms = composed.frames.filter((one) => one.box !== null).map((one) => one.bottom);
  const bottomSpread = bottoms.length === 0 ? 0 : Math.max(...bottoms) - Math.min(...bottoms);

  if (cleaned.stats.veilFraction > 0.02) {
    warnings.push(
      `background: ${percent(cleaned.stats.veilFraction)} of the sheet sat at alpha 1-${alphaFloor - 1} ` +
        `(median ${cleaned.stats.veilMedian}), not at alpha 0 — a game engine would draw that veil; ` +
        `${cleaned.floored} px floored to 0`,
    );
  }
  if (cleaned.stats.zeroFraction < 0.02 && cleaned.stats.veilFraction <= 0.02) {
    warnings.push("background: no pixel was fully transparent, and none was caught by the alpha floor — check the sheet by eye");
  }
  if (cleaned.stats.fringeFraction > 0.005) {
    warnings.push(
      `edges: ${percent(cleaned.stats.fringeFraction)} of pixels are light pixels on a low-alpha edge ` +
        `(the model mixed the subject with white); set defringe to drop them, or leave them if the subject is light`,
    );
  }
  if (slice.empty.length > 0) {
    warnings.push(`cells ${slice.empty.join(", ")} came back empty — the sheet is missing frames`);
  }
  if (slice.clipped.length > 0) {
    warnings.push(
      `cells ${slice.clipped.join(", ")} touch their cell border: the grid cut them, or the character is ` +
        `wider than one cell — those frames may be incomplete`,
    );
  }
  if (spread.baselineSpread > 0) {
    warnings.push(
      `frames drifted: baseline spread ${spread.baselineSpread}px over a ${slice.cellHeight}px cell ` +
        `(height spread ${spread.heightSpread}px) — every frame was bottom-aligned to one line`,
    );
  }
  const uneven = composed.scales.filter((one) => Math.abs(one - composed.scale) > 0.001).length;
  if (normalize === "height" && uneven > 0) {
    warnings.push(
      `size: ${uneven} of ${composed.scales.length} frames were drawn at another height and scaled toward the sheet's ` +
        `median (${composed.scales.map((one) => one.toFixed(2)).join(", ")})`,
    );
  }
  if (composed.scale !== 1) {
    warnings.push(
      `scale: every frame scaled by ${composed.scale.toFixed(3)} (nearest neighbour, kept on a pixel grid) to fit ${frameSize}px`,
    );
  }
  if (composed.overflow.length > 0) {
    warnings.push(`frames ${composed.overflow.join(", ")} are wider than the ${frameSize}px canvas even after scaling and were clipped`);
  }
  if (grid.frames < grid.cols * grid.rows) {
    warnings.push(`grid: ${grid.cols}x${grid.rows} was cut to the ${grid.frames} frames asked for; ${grid.cols * grid.rows - grid.frames} cells ignored`);
  }
  if (source !== sheetFile) {
    warnings.push(`source: the raw answer is kept at ${path.basename(source)}; ${path.basename(sheetFile)} is the cleaned one`);
  }

  const files = [
    sheetFile,
    atlasFile,
    atlasJsonFile,
    ...(contactFile === null ? [] : [contactFile]),
    ...(anchor === null ? [] : [anchor]),
    ...frameFiles,
  ];
  return {
    provider: generated.provider,
    model: generated.model,
    anchor,
    poses,
    source,
    sheet: sheetFile,
    frames: frameFiles,
    atlas: atlasFile,
    atlasJson: atlasJsonFile,
    contact: contactFile,
    frameSize,
    prompt,
    measurements: {
      grid,
      sheetSize: { width: slice.width, height: slice.height },
      cellSize: { width: slice.cellWidth, height: slice.cellHeight },
      baselineSpread: spread.baselineSpread,
      heightSpread: spread.heightSpread,
      widthSpread: spread.widthSpread,
      bottoms,
      bottomSpread,
      scale: composed.scale,
      scales: composed.scales,
      coverage: slice.frames.map((one) => Number(one.coverage.toFixed(4))),
      empty: slice.empty,
      clipped: slice.clipped,
      veil: {
        median: cleaned.stats.veilMedian,
        fraction: Number(cleaned.stats.veilFraction.toFixed(4)),
        zeroFraction: Number(cleaned.stats.zeroFraction.toFixed(4)),
        floored: cleaned.floored,
      },
      fringeFraction: Number(cleaned.stats.fringeFraction.toFixed(4)),
      consistency: {
        min: Number(consistency.min.toFixed(3)),
        mean: Number(consistency.mean.toFixed(3)),
        worst: consistency.worst,
        bodyMin: Number(consistency.bodyMin.toFixed(3)),
        bodyMean: Number(consistency.bodyMean.toFixed(3)),
      },
    },
    warnings,
    files,
  };
}
