/**
 * One palette for a whole sheet run.
 *
 * A model draws in gradients: a 16-colour sprite comes back with a few thousand colours, and each
 * facing invents its own slightly different ones, so a four-way set reads as four characters wearing
 * four shades of the same tunic. Quantizing each frame on its own is worse — the palette then differs
 * per frame and the colour shimmers across an animation.
 *
 * So the palette is derived once, from every drawn frame of the run concatenated, and every frame is
 * mapped onto that same palette. Alpha is never touched: pixels at alpha 0 stay invisible, and the
 * pixel count the caller measures afterwards is the same before and after.
 */
import gifenc from "gifenc";
import type { Decoded } from "./sheet.js";

export interface PaletteFacts {
  /** Colours the caller asked for. */
  requested: number;
  /** Entries the quantizer actually produced (dedupe can free a few). */
  colors: number;
  /** Distinct colours present before mapping, counted on the same opaque pixels. */
  before: number;
  /** Fraction of opaque pixels whose RGB changed, 0–1. */
  movedFraction: number;
  /** Largest single-channel move, 0–255. */
  maxShift: number;
  /** How many frames shared it. */
  frames: number;
}

export interface PaletteShare {
  frames: Decoded[];
  palette: number[][];
  facts: PaletteFacts;
}

/** Squared RGB distance — the ordering is all that matters here, not the scale. */
function distance(r: number, g: number, b: number, colour: number[]): number {
  const dr = r - (colour[0] ?? 0);
  const dg = g - (colour[1] ?? 0);
  const db = b - (colour[2] ?? 0);
  return dr * dr + dg * dg + db * db;
}

/**
 * Map every frame onto one palette of at most `maxColors`.
 *
 * Frames are returned in the order given, each a fresh buffer, so a caller can reassign them where the
 * originals live. `maxColors` under 2 is a caller mistake, not a request to invent a palette.
 */
export function sharePalette(frames: readonly Decoded[], maxColors: number): PaletteShare {
  if (!Number.isFinite(maxColors) || maxColors < 2) {
    throw new Error(`palette: maxColors must be at least 2, got ${String(maxColors)}`);
  }
  if (frames.length === 0) throw new Error("palette: nothing to quantize");

  // Every opaque pixel of every frame, as one RGBA buffer: the quantizer has to see the whole run at
  // once, or each frame gets its own idea of what the character's colours are.
  const seen: number[] = [];
  for (const frame of frames) {
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0;
      if (alpha === 0) continue;
      seen.push(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, 255);
    }
  }
  if (seen.length === 0) {
    return {
      frames: frames.map((frame) => ({ ...frame, data: new Uint8Array(frame.data) })),
      palette: [],
      facts: { requested: maxColors, colors: 0, before: 0, movedFraction: 0, maxShift: 0, frames: frames.length },
    };
  }
  const sample = Uint8Array.from(seen);

  const palette = gifenc.quantize(sample, Math.min(256, maxColors), { format: "rgba4444", oneBitAlpha: false });

  let moved = 0;
  let maxShift = 0;
  let opaque = 0;
  const out = frames.map((frame) => {
    const data = new Uint8Array(frame.data);
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0;
      if (alpha === 0) continue;
      opaque++;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      let best = 0;
      let bestDistance = Infinity;
      for (let k = 0; k < palette.length; k++) {
        const d = distance(r, g, b, palette[k] ?? []);
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      }
      const target = palette[best] ?? [r, g, b];
      const nr = target[0] ?? r;
      const ng = target[1] ?? g;
      const nb = target[2] ?? b;
      if (nr === r && ng === g && nb === b) continue;
      moved++;
      maxShift = Math.max(maxShift, Math.abs(nr - r), Math.abs(ng - g), Math.abs(nb - b));
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    }
    return { ...frame, data };
  });

  // Distinct colours before, on the same pixels the palette was built from (sampled as RGBA keys).
  const before = new Set<number>();
  for (let i = 0; i < sample.length; i += 4) {
    before.add(((sample[i] ?? 0) << 16) | ((sample[i + 1] ?? 0) << 8) | (sample[i + 2] ?? 0));
  }

  return {
    frames: out,
    palette,
    facts: {
      requested: maxColors,
      colors: palette.length,
      before: before.size,
      movedFraction: opaque === 0 ? 0 : Number((moved / opaque).toFixed(4)),
      maxShift,
      frames: frames.length,
    },
  };
}
