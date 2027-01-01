/**
 * The rect table in the shape a game engine already reads.
 *
 * `-atlas.json` is this package's own record (it carries what was measured). This is the export: the
 * TexturePacker "JSON Hash" layout, which Phaser, PixiJS, TexturePacker itself, and a dozen importers
 * read as-is. One row per direction becomes one `frameTags` entry, so a game gets
 * `animations.walk_down` for free.
 *
 * Nothing here invents geometry: every rect is the frame's real place in the atlas that was packed.
 */
import type { AtlasRow } from "./sheet.js";

export interface EngineRow {
  /** The animation name a game will look up, e.g. `walk_down`. */
  tag: string;
  frames: number;
}

export interface EngineAtlasInput {
  /** The atlas image's file name, as it sits beside the JSON. */
  image: string;
  width: number;
  height: number;
  frameSize: number;
  /** The rows in atlas order: y is derived from their index. */
  rows: EngineRow[];
  app: string;
  version: string;
}

export interface EngineFrame {
  frame: { x: number; y: number; w: number; h: number };
  rotated: boolean;
  trimmed: boolean;
  spriteSourceSize: { x: number; y: number; w: number; h: number };
  sourceSize: { w: number; h: number };
  /** Bottom-centre: the point a top-down sprite is placed and anchored by. */
  pivot: { x: number; y: number };
}

export interface EngineAtlas {
  frames: Record<string, EngineFrame>;
  meta: {
    app: string;
    version: string;
    image: string;
    format: "RGBA8888";
    size: { w: number; h: number };
    scale: "1";
    frameTags: Array<{ name: string; from: number; to: number; direction: "forward" }>;
  };
}

/** The two-digit suffix frame names use everywhere else in this package. */
export function frameLabel(prefix: string, index: number, frames: number): string {
  const width = Math.max(2, String(frames).length);
  return `${prefix}_${String(index).padStart(width, "0")}`;
}

export function buildEngineAtlas(input: EngineAtlasInput): EngineAtlas {
  const frames: Record<string, EngineFrame> = {};
  const tags: EngineAtlas["meta"]["frameTags"] = [];
  let flat = 0;
  for (const [rowIndex, row] of input.rows.entries()) {
    const y = rowIndex * input.frameSize;
    tags.push({ name: row.tag, from: flat, to: flat + Math.max(0, row.frames - 1), direction: "forward" });
    for (let col = 0; col < row.frames; col++) {
      const name = frameLabel(row.tag, col + 1, Math.max(1, row.frames));
      frames[name] = {
        frame: { x: col * input.frameSize, y, w: input.frameSize, h: input.frameSize },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: input.frameSize, h: input.frameSize },
        sourceSize: { w: input.frameSize, h: input.frameSize },
        pivot: { x: 0.5, y: 1 },
      };
      flat++;
    }
  }
  return {
    frames,
    meta: {
      app: input.app,
      version: input.version,
      image: input.image,
      format: "RGBA8888",
      size: { w: input.width, h: input.height },
      scale: "1",
      frameTags: tags,
    },
  };
}

/** The atlas rows a caller's composed directions produce, named `<action>_<direction>`. */
export function engineRowsFor(action: string, rows: AtlasRow[]): EngineRow[] {
  const name = action.trim() === "" ? "frame" : action.trim();
  return rows.map((row) => ({ tag: `${name}_${row.name}`, frames: row.frames }));
}
