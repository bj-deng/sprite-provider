/**
 * Minimal typings for `gifenc` (no types are published with it).
 *
 * Only the three calls this package uses are declared, with the shapes its source actually implements:
 * `quantize` returns a palette of `[r,g,b]` or `[r,g,b,a]` entries, and `applyPalette` maps pixels to
 * indices into that same palette. The package ships CJS as its `main`, so the only ESM-visible export is
 * a default object — that is what is declared here.
 */
declare module "gifenc" {
  interface GifFrameOptions {
    palette?: number[][];
    delay?: number;
    transparent?: boolean;
    transparentIndex?: number;
    repeat?: number;
    colorDepth?: number;
    dispose?: number;
    first?: boolean;
  }

  interface GifStream {
    reset(): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
    writeFrame(index: Uint8Array, width: number, height: number, options?: GifFrameOptions): void;
  }

  interface GifencModule {
    GIFEncoder(options?: { initialCapacity?: number; auto?: boolean }): GifStream;
    quantize(
      data: Uint8Array,
      maxColors: number,
      options?: {
        format?: "rgb565" | "rgb444" | "rgba4444";
        oneBitAlpha?: boolean | number;
        clearAlpha?: boolean;
        clearAlphaThreshold?: number;
        clearAlphaColor?: number;
        useSqrt?: boolean;
      },
    ): number[][];
    applyPalette(
      data: Uint8Array,
      palette: number[][],
      format?: "rgb565" | "rgb444" | "rgba4444",
    ): Uint8Array;
  }

  const gifenc: GifencModule;
  export default gifenc;
}
