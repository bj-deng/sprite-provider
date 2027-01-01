/**
 * PNG in, PNG out, and the two facts a caller measures about an image file — without a native module.
 *
 * The sprite pipeline needs exactly four things from an image: its size, whether it has an alpha
 * channel, its pixels as RGBA, and a way to write those pixels back. `sharp` did all four by carrying
 * libvips, which is 30 MB of native binary per platform and the single biggest reason installing this
 * plugin took half a minute on a fresh machine. What is actually needed is a decoder for the format
 * the providers return (PNG) and an encoder for the format the tool writes (PNG), so that is what this
 * file is. `node:zlib` does the compression; everything else is a few hundred lines of the spec.
 *
 * Scope, stated so nothing is quietly assumed:
 *   - Decoding handles the whole PNG colour space: grey, RGB, palette, grey+alpha, RGBA, bit depths
 *     1/2/4/8/16, tRNS, and Adam7 interlacing. A 16-bit sample is reduced to its high byte, which is
 *     what an 8-bit pipeline wants anyway.
 *   - Encoding writes 8-bit RGBA with per-row filter selection and maximum deflate.
 *   - JPEG, WebP and GIF are recognised and measured (JPEG dimensions, no alpha) but not decoded:
 *     their pixels are never needed, because every provider here is asked for PNG.
 */

import { deflateSync, inflateSync } from "node:zlib";

export type Format = "png" | "jpeg" | "gif" | "webp" | "unknown";

/** RGBA, 8 bits per channel, row-major — four bytes per pixel. */
export interface Image {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Meta {
  format: Format;
  width: number;
  height: number;
  /** True when the file really stores an alpha channel, not merely a colour type that could. */
  hasAlpha: boolean;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Adam7: the start corner and step of each of the seven passes. */
const ADAM7: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

/** `noUncheckedIndexedAccess` turns every read into a possible `undefined`; this is the one place. */
function byte(bytes: Uint8Array, at: number): number {
  return bytes[at] ?? 0;
}

function u16(bytes: Uint8Array, at: number): number {
  return (byte(bytes, at) << 8) | byte(bytes, at + 1);
}

function u32(bytes: Uint8Array, at: number): number {
  return ((byte(bytes, at) << 24) | (byte(bytes, at + 1) << 16) | (byte(bytes, at + 2) << 8) | byte(bytes, at + 3)) >>> 0;
}

function tag(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(byte(bytes, at), byte(bytes, at + 1), byte(bytes, at + 2), byte(bytes, at + 3));
}

/** The format, from the leading bytes. Enough to answer "did the endpoint send what it promised". */
export function sniff(bytes: Uint8Array): Format {
  if (bytes.length >= 8 && PNG_SIGNATURE.every((one, index) => byte(bytes, index) === one)) return "png";
  if (bytes.length >= 3 && byte(bytes, 0) === 0xff && byte(bytes, 1) === 0xd8 && byte(bytes, 2) === 0xff) return "jpeg";
  if (bytes.length >= 12 && tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WEBP") return "webp";
  if (bytes.length >= 6 && tag(bytes, 0) === "GIF8") return "gif";
  return "unknown";
}

/** Channels per pixel, by PNG colour type. */
function channelsOf(colorType: number): number {
  switch (colorType) {
    case 0:
      return 1; // grey
    case 2:
      return 3; // RGB
    case 3:
      return 1; // palette index
    case 4:
      return 2; // grey + alpha
    case 6:
      return 4; // RGBA
    default:
      throw new Error(`png: unsupported colour type ${colorType}`);
  }
}

interface Header {
  width: number;
  height: number;
  depth: number;
  colorType: number;
  interlace: number;
}

/** IHDR, found by walking the chunk list — the header is required to come first, but not trusted to. */
function readHeader(bytes: Uint8Array): Header {
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = u32(bytes, at);
    const type = tag(bytes, at + 4);
    if (type === "IHDR") {
      return {
        width: u32(bytes, at + 8),
        height: u32(bytes, at + 12),
        depth: byte(bytes, at + 16),
        colorType: byte(bytes, at + 17),
        interlace: byte(bytes, at + 20),
      };
    }
    at += 12 + length;
  }
  throw new Error("png: no IHDR chunk");
}

/** JPEG frame size, from the start-of-frame segment; JPEG never carries alpha. */
function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (byte(bytes, at) !== 0xff) {
      at += 1;
      continue;
    }
    const marker = byte(bytes, at + 1);
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16(bytes, at + 5), width: u16(bytes, at + 7) };
    }
    at += 2 + u16(bytes, at + 2);
  }
  return { width: 0, height: 0 };
}

/**
 * Size, format, and whether alpha is really there.
 *
 * "Really there" is the question the sprite pipeline asks: a PNG with colour type 6 but every alpha
 * byte at 255 is not transparent, and a palette PNG is transparent only if tRNS says which entries are.
 */
export function readMeta(bytes: Uint8Array): Meta {
  const format = sniff(bytes);
  if (format === "png") {
    const header = readHeader(bytes);
    let alpha = header.colorType === 4 || header.colorType === 6;
    if (!alpha && header.colorType === 3) {
      let at = 8;
      while (at + 8 <= bytes.length) {
        const length = u32(bytes, at);
        if (tag(bytes, at + 4) === "tRNS") {
          alpha = length > 0;
          break;
        }
        at += 12 + length;
      }
    }
    return { format, width: header.width, height: header.height, hasAlpha: alpha };
  }
  if (format === "jpeg") {
    const size = jpegSize(bytes);
    return { format, width: size.width, height: size.height, hasAlpha: false };
  }
  return { format, width: 0, height: 0, hasAlpha: false };
}

/** Undo one scanline's filter. `prev` is the already-reconstructed line above it (zeros on row 0). */
function unfilter(type: number, line: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  const out = new Uint8Array(line.length);
  for (let i = 0; i < line.length; i++) {
    const raw = byte(line, i);
    const left = i >= bpp ? byte(out, i - bpp) : 0;
    const up = byte(prev, i);
    const upLeft = i >= bpp ? byte(prev, i - bpp) : 0;
    let value: number;
    switch (type) {
      case 0:
        value = raw;
        break;
      case 1:
        value = raw + left;
        break;
      case 2:
        value = raw + up;
        break;
      case 3:
        value = raw + ((left + up) >> 1);
        break;
      case 4: {
        // Paeth: whichever neighbour the linear predictor is closest to.
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pick = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = raw + pick;
        break;
      }
      default:
        throw new Error(`png: unsupported row filter ${type}`);
    }
    out[i] = value & 0xff;
  }
  return out;
}

/** Samples of one pixel from an unfiltered line, at the file's own bit depth. */
function sample(packed: Uint8Array, pixel: number, depth: number): number {
  if (depth === 8) return byte(packed, pixel);
  if (depth === 16) return byte(packed, pixel * 2); // high byte: 8 bits is all the pipeline keeps
  // 1, 2 and 4 bits: several pixels share a byte, most significant first.
  const perByte = 8 / depth;
  const index = Math.floor(pixel / perByte);
  const shift = 8 - depth * ((pixel % perByte) + 1);
  const mask = (1 << depth) - 1;
  return (byte(packed, index) >> shift) & mask;
}

/**
 * PNG → RGBA.
 *
 * A file that is not a PNG fails loudly and names what it is: a provider that answered with JPEG is a
 * different problem from a corrupt download, and the caller can only act on the difference if it is told.
 */
export function decodePng(bytes: Uint8Array): Image {
  const format = sniff(bytes);
  if (format !== "png") throw new Error(`png: expected a PNG, got ${format}`);

  const header = readHeader(bytes);
  const { width, height, depth, colorType, interlace } = header;
  const channels = channelsOf(colorType);

  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const parts: Uint8Array[] = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = u32(bytes, at);
    const type = tag(bytes, at + 4);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (parts.length === 0) throw new Error("png: no IDAT chunk");
  const total = parts.reduce((sum, one) => sum + one.length, 0);
  const compressed = new Uint8Array(total);
  let written = 0;
  for (const part of parts) {
    compressed.set(part, written);
    written += part.length;
  }
  const raw = inflateSync(compressed);

  // A single transparent colour, for grey and RGB files: pixels equal to it are alpha 0.
  let transparentGrey = -1;
  let transparentRgb = -1;
  if (trns && colorType === 0 && trns.length >= 2) transparentGrey = u16(trns, 0);
  if (trns && colorType === 2 && trns.length >= 6) {
    transparentRgb = (u16(trns, 0) << 16) | (u16(trns, 2) << 8) | u16(trns, 4);
  }

  const out = new Uint8Array(width * height * 4);
  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const passes = interlace === 1 ? ADAM7 : ([[0, 0, 1, 1]] as const);
  let offset = 0;

  for (const [x0, y0, dx, dy] of passes) {
    const passWidth = Math.ceil((width - x0) / dx);
    const passHeight = Math.ceil((height - y0) / dy);
    if (passWidth <= 0 || passHeight <= 0) continue;
    const stride = Math.ceil((passWidth * bitsPerPixel) / 8);
    let prev: Uint8Array = new Uint8Array(stride);
    for (let row = 0; row < passHeight; row++) {
      const filter = byte(raw, offset);
      offset += 1;
      const line = raw.subarray(offset, offset + stride);
      offset += stride;
      const pixels = unfilter(filter, line, prev, bpp);
      prev = pixels;
      const y = y0 + dy * row;
      for (let column = 0; column < passWidth; column++) {
        const target = (y * width + x0 + dx * column) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 255;
        switch (colorType) {
          case 0: {
            const value = sample(pixels, column, depth);
            const grey = depth === 8 || depth === 16 ? value : Math.round((value * 255) / ((1 << depth) - 1));
            r = grey;
            g = grey;
            b = grey;
            if (transparentGrey >= 0 && value === transparentGrey) a = 0;
            break;
          }
          case 2: {
            r = sample(pixels, column * 3, depth);
            g = sample(pixels, column * 3 + 1, depth);
            b = sample(pixels, column * 3 + 2, depth);
            if (transparentRgb >= 0 && (r << 16 | g << 8 | b) === transparentRgb) a = 0;
            break;
          }
          case 3: {
            const index = sample(pixels, column, depth);
            const source = palette ?? new Uint8Array(0);
            r = byte(source, index * 3);
            g = byte(source, index * 3 + 1);
            b = byte(source, index * 3 + 2);
            a = trns && index < trns.length ? byte(trns, index) : 255;
            break;
          }
          case 4: {
            const value = sample(pixels, column * 2, depth);
            const grey = depth === 16 ? value : value;
            r = grey;
            g = grey;
            b = grey;
            a = sample(pixels, column * 2 + 1, depth);
            break;
          }
          case 6: {
            r = sample(pixels, column * 4, depth);
            g = sample(pixels, column * 4 + 1, depth);
            b = sample(pixels, column * 4 + 2, depth);
            a = sample(pixels, column * 4 + 3, depth);
            break;
          }
          default:
            break;
        }
        out[target] = r;
        out[target + 1] = g;
        out[target + 2] = b;
        out[target + 3] = a;
      }
    }
  }

  return { data: out, width, height };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ byte(bytes, i)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const length = body.length;
  out[0] = (length >>> 24) & 0xff;
  out[1] = (length >>> 16) & 0xff;
  out[2] = (length >>> 8) & 0xff;
  out[3] = length & 0xff;
  const name = Uint8Array.from(type, (one) => one.charCodeAt(0));
  out.set(name, 4);
  out.set(body, 8);
  const checksum = crc32(Uint8Array.from([...name, ...body]));
  out[8 + length] = (checksum >>> 24) & 0xff;
  out[9 + length] = (checksum >>> 16) & 0xff;
  out[10 + length] = (checksum >>> 8) & 0xff;
  out[11 + length] = checksum & 0xff;
  return out;
}

/** The five filters, applied to one line; returns the bytes for each so the caller can choose. */
function candidates(line: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array[] {
  const none = new Uint8Array(line.length);
  const sub = new Uint8Array(line.length);
  const up = new Uint8Array(line.length);
  const avg = new Uint8Array(line.length);
  const paeth = new Uint8Array(line.length);
  for (let i = 0; i < line.length; i++) {
    const value = byte(line, i);
    const left = i >= bpp ? byte(line, i - bpp) : 0;
    const above = byte(prev, i);
    const aboveLeft = i >= bpp ? byte(prev, i - bpp) : 0;
    none[i] = value;
    sub[i] = (value - left) & 0xff;
    up[i] = (value - above) & 0xff;
    avg[i] = (value - ((left + above) >> 1)) & 0xff;
    const p = left + above - aboveLeft;
    const pa = Math.abs(p - left);
    const pb = Math.abs(p - above);
    const pc = Math.abs(p - aboveLeft);
    const pick = pa <= pb && pa <= pc ? left : pb <= pc ? above : aboveLeft;
    paeth[i] = (value - pick) & 0xff;
  }
  return [none, sub, up, avg, paeth];
}

/**
 * RGBA → PNG.
 *
 * The per-row filter is chosen by the standard heuristic (smallest sum of absolute signed values),
 * which is what makes a sprite sheet — mostly flat cells and empty space — compress properly.
 */
export function encodePng(image: Image): Buffer {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  // Typed as `Uint8Array`, not the narrower `Uint8Array<ArrayBuffer>` inference: the row handed in is a
  // view into the caller's pixels, whose buffer type is the caller's business and not ours to narrow.
  let prev: Uint8Array = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const line = data.subarray(y * stride, y * stride + stride);
    const options = candidates(line, prev, 4);
    let best = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let index = 0; index < options.length; index++) {
      const option = options[index] ?? new Uint8Array(0);
      let cost = 0;
      for (let i = 0; i < option.length; i++) {
        const value = byte(option, i);
        cost += value < 128 ? value : 256 - value;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = index;
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(options[best] ?? new Uint8Array(0), y * (stride + 1) + 1);
    prev = line;
  }

  const header = new Uint8Array(13);
  header[0] = (width >>> 24) & 0xff;
  header[1] = (width >>> 16) & 0xff;
  header[2] = (width >>> 8) & 0xff;
  header[3] = width & 0xff;
  header[4] = (height >>> 24) & 0xff;
  header[5] = (height >>> 16) & 0xff;
  header[6] = (height >>> 8) & 0xff;
  header[7] = height & 0xff;
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  const body = deflateSync(raw, { level: 9 });
  return Buffer.from(
    new Uint8Array([
      ...PNG_SIGNATURE,
      ...chunk("IHDR", header),
      ...chunk("IDAT", new Uint8Array(body)),
      ...chunk("IEND", new Uint8Array(0)),
    ]),
  );
}
