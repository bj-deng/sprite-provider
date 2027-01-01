/**
 * Offline plumbing check — not a substitute for scripts/verify-qwen.ts.
 *
 * A local stub endpoint stands in for the live one so the request shaping can be
 * inspected without a key: does `transparent` really become `force_rgba`? is
 * `consistent_edit` really stripped? is the transparent sentence added exactly once, and not
 * at all when the prompt already asks for it? does a base64
 * answer really land on disk as an RGBA PNG? Does image-to-image really go to the
 * same endpoint with an `image` field?
 *
 * `npm run check:plumbing`
 */
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import { ProviderError } from "../src/core/index.js";
import { QwenProvider, TRANSPARENT_SENTENCE } from "../src/core/providers/qwen.js";

const PROMPT = "一个红色药水图标";

interface Captured {
  url: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

/** A 16×16 PNG: the left half opaque red, the right half fully transparent. */
async function makeTransparentPng(): Promise<Buffer> {
  const width = 16;
  const height = 16;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const opaque = x < width / 2;
      raw[i] = opaque ? 220 : 0;
      raw[i + 1] = opaque ? 40 : 0;
      raw[i + 2] = opaque ? 40 : 0;
      raw[i + 3] = opaque ? 255 : 0;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function main(): Promise<number> {
  const png = await makeTransparentPng();
  const captured: Captured[] = [];

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const raw = await readBody(req);
      captured.push({
        url: req.url ?? "",
        authorization: req.headers.authorization,
        body: JSON.parse(raw) as Record<string, unknown>,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          created: 1,
          data: [{ b64_json: png.toString("base64"), revised_prompt: PROMPT }],
        }),
      );
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/compatible-mode/v1`;

  const workDir = await mkdtemp(path.join(os.tmpdir(), "qwen-plumbing-"));
  const refFile = path.join(workDir, "ref.png");
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
  const check = (name: string, ok: boolean, detail?: string): void => {
    checks.push(detail === undefined ? { name, ok } : { name, ok, detail });
  };

  try {
    const provider = new QwenProvider({ apiKey: "test-key", baseUrl });

    // 1. Text-to-image, transparent, with a forbidden field smuggled in.
    const t2i = await provider.generate({
      provider: "qwen",
      prompt: PROMPT,
      transparent: true,
      outputDir: path.join(workDir, "out"),
      extra: { consistent_edit: true },
    });

    const first = captured[0];
    check("endpoint path", first?.url === "/compatible-mode/v1/images/generations", first?.url);
    check("auth header", first?.authorization === "Bearer test-key", first?.authorization);
    check("force_rgba sent", first?.body["force_rgba"] === true);
    check(
      "consistent_edit stripped",
      first !== undefined && !("consistent_edit" in first.body),
      JSON.stringify(first?.body ?? {}),
    );
    check("default model", first?.body["model"] === "qwen-image-3.5", String(first?.body["model"]));
    check(
      "prompt + alpha sentence",
      first?.body["prompt"] === `${PROMPT} ${TRANSPARENT_SENTENCE}`,
      String(first?.body["prompt"]),
    );
    check(
      "alpha sentence reported",
      (t2i.warnings ?? []).some((w) => w.includes("transparent-background sentence")),
      JSON.stringify(t2i.warnings ?? []),
    );
    check("no image field for text-to-image", first !== undefined && !("image" in first.body));
    check("default size 1024x1024", first?.body["size"] === "1024x1024", String(first?.body["size"]));

    const file = t2i.files[0];
    check("one file written", t2i.files.length === 1 && file !== undefined);
    if (file) {
      const meta = await sharp(file).metadata();
      check("file on disk", (await stat(file)).size > 0, file);
      check("output is RGBA png", meta.hasAlpha === true && meta.format === "png");
    }
    check("result.transparent", t2i.transparent === true);

    // 2. Image-to-image: same endpoint, `image` field, no /images/edits.
    await writeFile(refFile, await makeTransparentPng());
    const i2i = await provider.generate({
      provider: "qwen",
      prompt: "把药水改成蓝色",
      referenceImage: refFile,
      outputDir: path.join(workDir, "out"),
    });
    const second = captured[1];
    check("i2i same endpoint", second?.url === "/compatible-mode/v1/images/generations", second?.url);
    check(
      "i2i sends image data url",
      typeof second?.body["image"] === "string" &&
        String(second.body["image"]).startsWith("data:image/png;base64,"),
    );
    check("i2i produces a file", i2i.files.length === 1);
    check("i2i did not ask for alpha", second !== undefined && !("force_rgba" in second.body));

    // 3. No key, no request: the failure is loud and typed.
    // 3. The same request with a prompt that already asks for transparency: sent as written.
    const NAMED = "一个红色药水图标，透明背景";
    await provider.generate({
      provider: "qwen",
      prompt: NAMED,
      transparent: true,
      outputDir: path.join(workDir, "out"),
    });
    const third = captured[2];
    check("prompt that names transparency untouched", third?.body["prompt"] === NAMED, String(third?.body["prompt"]));

    const keyless = new QwenProvider({ env: {} });
    let refused = false;
    try {
      await keyless.generate({ provider: "qwen", prompt: PROMPT });
    } catch (err) {
      refused = err instanceof ProviderError && err.code === "missing-credential";
    }
    check("missing key refused as missing-credential", refused);
    check("no request made without a key", captured.length === 3, String(captured.length));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workDir, { recursive: true, force: true });
  }

  const failed = checks.filter((c) => !c.ok);
  for (const c of checks) {
    console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? `  (${c.detail})` : ""}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
