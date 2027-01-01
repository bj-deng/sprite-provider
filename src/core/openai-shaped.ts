import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { ProviderError } from "./errors.js";
import { fetchBytes } from "./http.js";

/**
 * The pieces every OpenAI-shaped endpoint shares.
 *
 * An OpenAI-shaped endpoint answers `{"data": [{"b64_json" | "url": ...}]}`, takes a reference as a
 * data URL or a multipart part, and hands back a URL a picture can be fetched from. Written once
 * here so each provider keeps only what is genuinely different: its field names, its size
 * vocabulary and its transparency switch. The Python engine has the same split in
 * `sprite_gen/gen/compat_image.py`, for the same reason.
 */

/** One picture of an answer. */
export interface CompatImageItem {
  b64_json?: string;
  url?: string;
  revised_prompt?: string;
}

/** The compatible-mode answer, plus the native shape some servers return. */
export interface CompatImageResponse {
  data?: CompatImageItem[];
  output?: { results?: CompatImageItem[]; message?: string };
  request_id?: string;
  code?: string;
  message?: string;
}

/** A reference image's bytes and the mime an endpoint is told they are. */
export interface ReferenceBytes {
  bytes: Buffer;
  mime: string;
  filename: string;
}

const MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function mimeFor(filename: string): string {
  return MIMES[path.extname(filename).toLowerCase()] ?? "image/png";
}

/** The extension a payload's own magic bytes name, so a JPEG answered to a PNG request is not saved as .png. */
export function sniffExt(bytes: Buffer): string {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(png)) return ".png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return ".jpg";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  return ".png";
}

/** Read a reference from disk, for endpoints that take it as a multipart part. */
export async function readReferenceFile(ref: string, provider: string): Promise<ReferenceBytes> {
  const abs = path.resolve(ref);
  try {
    const bytes = await readFile(abs);
    return { bytes, mime: mimeFor(abs), filename: path.basename(abs) };
  } catch (err) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: cannot read referenceImage ${abs} — ${(err as Error).message}`,
      cause: err,
    });
  }
}

/** A local path becomes a data URL; an http(s) URL or an existing data URL is passed through. */
export async function toImageInput(ref: string, provider: string): Promise<string> {
  if (ref.startsWith("data:") || /^https?:\/\//i.test(ref)) return ref;
  const file = await readReferenceFile(ref, provider);
  return `data:${file.mime};base64,${file.bytes.toString("base64")}`;
}

/** The pictures of an answer: `data[]`, or the `output.results[]` a DashScope-shaped server answers with. */
export function collectItems(res: CompatImageResponse): CompatImageItem[] {
  const items: CompatImageItem[] = [];
  for (const item of res.data ?? []) if (item.b64_json || item.url) items.push(item);
  for (const item of res.output?.results ?? []) if (item.b64_json || item.url) items.push(item);
  return items;
}

/** Why an answer carried no picture, as the provider's own message names it. */
export function whyEmpty(res: CompatImageResponse): string {
  return res.message ?? res.output?.message ?? res.code ?? "no data[] and no output.results[]";
}

/**
 * Write every picture of `items` under `outDir`, named for the provider, and answer the paths.
 *
 * Base64 when the answer carries it, otherwise the URL it points at; either way the bytes on disk
 * are what the endpoint sent, and the extension comes from the bytes rather than from the answer.
 */
export async function saveItems(
  provider: string,
  items: CompatImageItem[],
  outDir: string,
  opts: { timeoutMs?: number; stem?: string } = {},
): Promise<string[]> {
  const dir = path.resolve(outDir);
  await mkdir(dir, { recursive: true });
  const stem = opts.stem ?? `${provider}-${Date.now().toString(36)}`;

  const files: string[] = [];
  for (const [index, item] of items.entries()) {
    let bytes: Buffer;
    if (item.b64_json) {
      bytes = Buffer.from(item.b64_json, "base64");
    } else if (item.url) {
      bytes = await fetchBytes(item.url, { provider, timeoutMs: opts.timeoutMs });
    } else {
      continue;
    }
    const file = path.join(dir, `${stem}-${index + 1}${sniffExt(bytes)}`);
    await writeFile(file, bytes);
    files.push(file);
  }
  return files;
}

/**
 * The sentence a transparent request carries when its prompt names no transparency.
 *
 * Checked on the live Qwen endpoint (2027-01-01): a switch that forces the alpha channel does not
 * remove a background — asked for "一个红色药水图标" alone, the model answered RGBA with zero pixels
 * at alpha 0. The rule is one documented sentence, reported as a warning rather than injected
 * silently, and it is shared here because every OpenAI-shaped endpoint has the same gap.
 */
export const TRANSPARENT_SENTENCE =
  "The subject sits on a fully transparent background: every pixel outside the subject has alpha 0, and there is no backdrop, no ground shadow and no frame.";

/** Whether the prompt already asks for transparency, in either language these models read. */
export function namesTransparency(prompt: string): boolean {
  return /transparen|alpha|no background|without background|no backdrop|透明|无背景|没有背景|去背景|抠图/i.test(
    prompt,
  );
}
