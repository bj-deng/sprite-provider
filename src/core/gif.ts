/**
 * An animated GIF of the frames: the only preview a person can judge without opening 8 PNGs.
 *
 * A sprite sheet is verified by numbers here (one ground line, coverage, overlap) but *accepted* by eye,
 * and the eye needs the cycle moving. GIF is the one animation format every OS, browser and chat window
 * plays without a codec, so it is what a run writes next to its frames.
 *
 * Two details are what make it read as one sprite rather than a flicker:
 *
 *  1. One palette for the whole cycle. Quantizing each frame on its own gives a slightly different
 *     palette per frame and the colours shimmer; the palette is derived from all frames concatenated.
 *  2. A single transparent index, taken from whichever palette cell the quantizer put alpha 0 in.
 *     GIF has one-bit alpha, so every pixel is either that index or opaque — which is exactly right for
 *     pixel art whose background has already been floored to 0.
 */
// `gifenc` ships CJS as its `main`, so Node's ESM loader exposes the whole module as one default export
// (named imports are not detected in it). Importing the default keeps this a plain bare import, which is
// what a plugin talking to the host's own `node_modules` can rely on.
import gifenc from "gifenc";

import type { Decoded } from "./sheet.js";

const { GIFEncoder, applyPalette, quantize } = gifenc;

/** Milliseconds per frame from a playback rate, bounded so a GIF is never a 2ms strobe. */
export function gifDelayMs(fps: number): number {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 12;
  return Math.max(20, Math.round(1000 / rate));
}

/**
 * The cycle as one GIF. Throws on frames of different sizes: a GIF cannot hold them, and silently
 * padding would misreport the animation that was measured.
 */
export function encodeGif(frames: Decoded[], opts: { delayMs?: number; maxColors?: number } = {}): Buffer {
  if (frames.length === 0) throw new Error("gif: no frames to animate");
  const first = frames[0];
  if (first === undefined) throw new Error("gif: no frames to animate");
  const width = first.width;
  const height = first.height;
  for (const [i, frame] of frames.entries()) {
    if (frame.width !== width || frame.height !== height) {
      throw new Error(
        `gif: frame ${i + 1} is ${frame.width}x${frame.height}, but frame 1 is ${width}x${height}; a GIF needs one canvas`,
      );
    }
  }
  const delay = opts.delayMs ?? gifDelayMs(12);
  // 255 rather than 256: one slot is kept for transparency, and quantize's own dedupe may free more.
  const maxColors = Math.max(2, Math.min(opts.maxColors ?? 255, 255));

  const stride = width * height * 4;
  const all = new Uint8Array(stride * frames.length);
  for (const [i, frame] of frames.entries()) all.set(frame.data.subarray(0, stride), i * stride);

  // One-bit alpha: anything at alpha 0 is transparency (the pipeline already floored the veil to 0),
  // everything else is drawn opaque, which is what a sprite sheet is.
  const palette = quantize(all, maxColors, { format: "rgba4444", oneBitAlpha: 1 });
  const transparentIndex = palette.findIndex((entry) => (entry[3] ?? 255) === 0);
  const transparent = transparentIndex >= 0;

  const gif = GIFEncoder();
  for (const [i, frame] of frames.entries()) {
    const index = applyPalette(frame.data.subarray(0, stride), palette, "rgba4444");
    gif.writeFrame(index, width, height, {
      ...(i === 0 ? { palette } : {}),
      delay,
      repeat: 0,
      ...(transparent ? { transparent: true, transparentIndex } : {}),
    });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}
