/**
 * The PNG codec against the reference decoder.
 *
 * `sharp` stays a dev dependency exactly for this: every file here is produced by it, then decoded by
 * `src/core/png.ts` and compared pixel for pixel with what `sharp` itself reads back. Palette, grey,
 * RGB, 16-bit and interlaced variants are all covered, because those are the shapes a provider or a
 * user file can arrive in, and a codec that only handles the one shape it was written against would
 * pass a round-trip test and fail on the first real download.
 */

import { strict as assert } from "node:assert";
import sharp from "sharp";

import { decodePng, encodePng, readMeta, sniff } from "../src/core/png.js";

const checks: Array<{ ok: boolean; name: string; detail?: string }> = [];
function check(name: string, ok: boolean, detail?: string): void {
  checks.push({ ok, name, detail });
}

/** A small image with a colour gradient and a varied alpha channel, so nothing hides behind symmetry. */
function sample(width: number, height: number): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 31) % 256;
      data[i + 1] = (y * 47) % 256;
      data[i + 2] = (x * y * 13) % 256;
      data[i + 3] = x % 3 === 0 ? 0 : y % 2 === 0 ? 255 : 128;
    }
  }
  return data;
}

/** What `sharp` reads back from a file, as RGBA — the reference for every comparison here. */
async function reference(file: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function main(): Promise<number> {
  const width = 23;
  const height = 17;
  const raw = sample(width, height);
  const base = sharp(raw, { raw: { width, height, channels: 4 } });

  // sharp's typings are narrower than its runtime here: png() writes 16-bit and interlaced files, but
  // `bitdepth` and `interlace` are missing from PngOptions. Name the shape used instead of casting per call.
  type PngWriteOptions = Parameters<typeof base.png>[0] & { bitdepth?: 8 | 16; interlace?: boolean };
  const write = (options: PngWriteOptions): Promise<Buffer> => base.clone().png(options as Parameters<typeof base.png>[0]).toBuffer();

  const variants: Array<{ name: string; file: Buffer }> = [
    { name: "rgba8", file: await base.clone().png().toBuffer() },
    { name: "rgb8", file: await base.clone().removeAlpha().png().toBuffer() },
    { name: "palette", file: await base.clone().png({ palette: true }).toBuffer() },
    { name: "grey", file: await base.clone().removeAlpha().greyscale().png().toBuffer() },
    { name: "greyscale+alpha", file: await base.clone().greyscale().png().toBuffer() },
    { name: "rgba16", file: await write({ bitdepth: 16 }) },
    { name: "interlaced", file: await write({ interlace: true }) },
  ];
  const named = (wanted: string): Buffer => (variants.find((one) => one.name === wanted) as { file: Buffer }).file;

  for (const variant of variants) {
    const expected = await reference(variant.file);
    const meta = readMeta(new Uint8Array(variant.file));
    check(`png: ${variant.name} is recognised`, meta.format === "png" && sniff(new Uint8Array(variant.file)) === "png");
    check(
      `png: ${variant.name} reports ${width}x${height}`,
      meta.width === width && meta.height === height,
      `${meta.width}x${meta.height}`,
    );
    try {
      const decoded = decodePng(new Uint8Array(variant.file));
      let same = decoded.width === expected.width && decoded.height === expected.height;
      let firstMisread = -1;
      for (let i = 0; same && i < expected.data.length; i++) {
        if (decoded.data[i] !== expected.data[i]) {
          same = false;
          firstMisread = i;
        }
      }
      check(
        `png: ${variant.name} decodes to the same pixels as sharp`,
        same,
        firstMisread >= 0 ? `first difference at byte ${firstMisread}` : undefined,
      );
    } catch (err) {
      check(`png: ${variant.name} decodes to the same pixels as sharp`, false, (err as Error).message);
    }
  }

  // Alpha presence is a claim about the file, so the two shapes that differ must be told apart.
  check("png: rgb8 is reported without alpha", readMeta(new Uint8Array(named("rgb8"))).hasAlpha === false);
  check("png: rgba8 is reported with alpha", readMeta(new Uint8Array(named("rgba8"))).hasAlpha === true);
  check("png: a palette file with tRNS is reported with alpha", readMeta(new Uint8Array(named("palette"))).hasAlpha === true);

  // Encoding is lossless, and the bytes it writes are a PNG that the reference decoder accepts.
  const encoded = encodePng({ data: new Uint8Array(raw), width, height });
  const roundTrip = await reference(encoded);
  let lossless = roundTrip.data.length === raw.length;
  for (let i = 0; lossless && i < raw.length; i++) if (roundTrip.data[i] !== raw[i]) lossless = false;
  check("png: encode then decode is lossless", lossless);
  check("png: the encoder writes a readable header", readMeta(new Uint8Array(encoded)).width === width);
  check("png: the encoded file keeps its alpha", readMeta(new Uint8Array(encoded)).hasAlpha);

  // A JPEG is measured but not decoded: the error has to say which format arrived, or a caller cannot
  // tell "wrong format" from "corrupt download".
  const jpeg = await sharp(raw, { raw: { width, height, channels: 4 } }).jpeg().toBuffer();
  const jpegMeta = readMeta(new Uint8Array(jpeg));
  check(
    "png: a JPEG is measured, not decoded",
    jpegMeta.format === "jpeg" && jpegMeta.width === width && jpegMeta.height === height && !jpegMeta.hasAlpha,
    `${jpegMeta.format} ${jpegMeta.width}x${jpegMeta.height}`,
  );
  let message = "";
  try {
    decodePng(new Uint8Array(jpeg));
  } catch (err) {
    message = (err as Error).message;
  }
  check("png: decoding a JPEG names the format", /got jpeg/.test(message), message);

  for (const one of checks) console.log(`${one.ok ? "PASS" : "FAIL"}  ${one.name}${one.detail ? `  (${one.detail})` : ""}`);
  const failed = checks.filter((one) => !one.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  assert(failed.length === 0);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch(() => process.exit(1));
