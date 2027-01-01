/**
 * Offline plumbing check — not a substitute for scripts/verify-qwen.ts or scripts/verify-compat.ts.
 *
 * A local stub endpoint stands in for the live one so the request shaping can be
 * inspected without a key: does `transparent` really become `force_rgba`? is
 * `consistent_edit` really stripped? is the transparent sentence added exactly once, and not
 * at all when the prompt already asks for it? does a base64
 * answer really land on disk as an RGBA PNG? Does image-to-image really go to the
 * same endpoint with an `image` field?
 *
 * The second half does the same for the generic OpenAI-compatible provider: is the endpoint and its
 * authorization what the configuration said? does an unconfigured model really stay out of the body? does
 * `transparent` become `background: "transparent"` — and does an endpoint that ignores it get reported as
 * opaque instead of being believed? does the multipart edit path really go to `/images/edits`?
 *
 * `npm run check:plumbing`
 */
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import { ProviderError, SERVER_DEFAULT_MODEL } from "../src/core/index.js";
import { OPENAI_COMPAT_DEFAULT_BASE_URL } from "../src/core/config.js";
import { loadOpenAICompatibleConfig } from "../src/core/config.js";
import { DoubaoProvider } from "../src/core/providers/doubao.js";
import { OpenAICompatibleProvider } from "../src/core/providers/openai-compatible.js";
import { QwenProvider, TRANSPARENT_SENTENCE } from "../src/core/providers/qwen.js";

const PROMPT = "一个红色药水图标";

interface Captured {
  url: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

interface CompatCaptured {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  contentType: string | undefined;
  /** The raw body: JSON for a generation, the multipart text for an edit. */
  text: string;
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

/** A 16×16 opaque RGB PNG: what a compatible server sends when it ignores the transparent background. */
async function makeOpaquePng(): Promise<Buffer> {
  const width = 16;
  const height = 16;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    raw[i * 3] = 220;
    raw[i * 3 + 1] = 40;
    raw[i * 3 + 2] = 40;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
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
  const opaquePng = await makeOpaquePng();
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
  const host = (server.address() as AddressInfo).address;
  const baseUrl = `http://${host}:${port}/compatible-mode/v1`;

  // The generic OpenAI-compatible endpoint's stand-in: it records the method, the headers and the raw body
  // (multipart included) and answers with whatever picture `compatAnswer` holds at that moment.
  let compatAnswer = png;
  const compatAsked: CompatCaptured[] = [];
  const compatServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const text = await readBody(req);
      let body: Record<string, unknown> = {};
      try {
        body = text.startsWith("{") ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }
      compatAsked.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        contentType: req.headers["content-type"],
        text,
        body,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ created: 1, data: [{ b64_json: compatAnswer.toString("base64") }] }));
    })();
  });
  await new Promise<void>((resolve) => compatServer.listen(0, "127.0.0.1", resolve));
  const compatPort = (compatServer.address() as AddressInfo).port;
  const compatBase = `http://${(compatServer.address() as AddressInfo).address}:${compatPort}/v1`;

  const workDir = await mkdtemp(path.join(os.tmpdir(), "qwen-plumbing-"));
  const refFile = path.join(workDir, "ref.png");
  const compatOut = path.join(workDir, "compat-out");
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

    // ---- A generic OpenAI-compatible endpoint ------------------------------------------------
    const compatEnv = { OPENAI_COMPAT_API_KEY: "compat-key", OPENAI_COMPAT_BASE_URL: compatBase };
    const compat = new OpenAICompatibleProvider({ env: compatEnv });

    const c2i = await compat.generate({
      provider: "openai-compatible",
      prompt: PROMPT,
      transparent: true,
      size: "1536x1024",
      outputDir: compatOut,
    });
    const c0 = compatAsked[0];
    check("compat: endpoint path", c0?.url === "/v1/images/generations", c0?.url);
    check("compat: POST", c0?.method === "POST", c0?.method);
    check("compat: auth header", c0?.headers.authorization === "Bearer compat-key", String(c0?.headers.authorization));
    check("compat: no model when none configured", c0 !== undefined && !("model" in c0.body),
      JSON.stringify(Object.keys(c0?.body ?? {})));
    check("compat: background transparent", c0?.body["background"] === "transparent", String(c0?.body["background"]));
    check("compat: no output_format unless declared", c0 !== undefined && !("output_format" in c0.body));
    check("compat: size passed through", c0?.body["size"] === "1536x1024", String(c0?.body["size"]));
    check("compat: prompt + alpha sentence", c0?.body["prompt"] === `${PROMPT} ${TRANSPARENT_SENTENCE}`,
      String(c0?.body["prompt"]));
    check("compat: alpha sentence reported",
      (c2i.warnings ?? []).some((w) => w.includes("transparent-background sentence")),
      JSON.stringify(c2i.warnings ?? []));
    check("compat: report names no invented model", c2i.model === SERVER_DEFAULT_MODEL, c2i.model);
    check("compat: transparency measured, not assumed", c2i.transparent === true);

    // A prompt that already names transparency, and a seed the server was not declared to take.
    const NAMED_TRANSPARENT = "一个红色药水图标，透明背景";
    const seeded = await compat.generate({
      provider: "openai-compatible",
      prompt: NAMED_TRANSPARENT,
      transparent: true,
      seed: 7,
      outputDir: compatOut,
    });
    const c1 = compatAsked[1];
    check("compat: prompt naming transparency untouched", c1?.body["prompt"] === NAMED_TRANSPARENT,
      String(c1?.body["prompt"]));
    check("compat: seed not sent undeclared", c1 !== undefined && !("seed" in c1.body),
      JSON.stringify(Object.keys(c1?.body ?? {})));
    check("compat: seed refusal said out loud",
      (seeded.warnings ?? []).some((w) => w.includes("seed not sent")),
      JSON.stringify(seeded.warnings ?? []));

    // Image-to-image, inline: `image` on the generation endpoint.
    const ci2i = await compat.generate({
      provider: "openai-compatible",
      prompt: "把药水改成蓝色",
      referenceImage: refFile,
      outputDir: compatOut,
    });
    const c2 = compatAsked[2];
    check("compat: i2i same endpoint", c2?.url === "/v1/images/generations", c2?.url);
    check(
      "compat: i2i sends image data url",
      typeof c2?.body["image"] === "string" && String(c2.body["image"]).startsWith("data:image/png;base64,"),
    );
    check("compat: i2i writes a file", ci2i.files.length === 1);

    // Image-to-image, multipart: the documented `/images/edits`.
    const edits = new OpenAICompatibleProvider({
      env: { ...compatEnv, OPENAI_COMPAT_EDIT_MODE: "multipart" },
    });
    await edits.generate({
      provider: "openai-compatible",
      prompt: "把药水改成蓝色",
      referenceImage: refFile,
      transparent: true,
      outputDir: compatOut,
    });
    const c3 = compatAsked[3];
    check("compat: edits path", c3?.url === "/v1/images/edits", c3?.url);
    check("compat: edits is multipart with a boundary",
      typeof c3?.contentType === "string" && c3.contentType.startsWith("multipart/form-data; boundary="),
      String(c3?.contentType));
    check("compat: edits carries prompt and image parts",
      (c3?.text ?? "").includes('name="prompt"') && (c3?.text ?? "").includes('name="image"'),
      (c3?.text ?? "").slice(0, 80));

    // Declared chroma: no background field at all, and the report says alpha is not the endpoint's.
    const chroma = new OpenAICompatibleProvider({
      env: { ...compatEnv, OPENAI_COMPAT_TRANSPARENT: "chroma" },
    });
    const chromaRun = await chroma.generate({
      provider: "openai-compatible",
      prompt: PROMPT,
      transparent: true,
      outputDir: compatOut,
    });
    const c4 = compatAsked[4];
    check("compat: chroma sends no background", c4 !== undefined && !("background" in c4.body),
      JSON.stringify(Object.keys(c4?.body ?? {})));
    check("compat: chroma result is not called transparent", chromaRun.transparent === false);
    check("compat: chroma key pass said out loud",
      (chromaRun.warnings ?? []).some((w) => w.includes("key pass")),
      JSON.stringify(chromaRun.warnings ?? []));

    // The endpoint ignores the switch and answers RGB: believed or measured?
    compatAnswer = opaquePng;
    const ignored = await compat.generate({
      provider: "openai-compatible",
      prompt: PROMPT,
      transparent: true,
      outputDir: compatOut,
    });
    compatAnswer = png;
    check("compat: RGB answer is not reported transparent", ignored.transparent === false);
    check("compat: ignored switch said out loud",
      (ignored.warnings ?? []).some((w) => w.includes("no alpha channel")),
      JSON.stringify(ignored.warnings ?? []));
    check("compat: the file is still written", ignored.files.length === 1);

    // An endpoint that needs no key, declared as such, sends no authorization and is not refused.
    const before = compatAsked.length;
    const compatKeyless = new OpenAICompatibleProvider({
      env: { OPENAI_COMPAT_ALLOW_NO_KEY: "1", OPENAI_COMPAT_BASE_URL: compatBase },
    });
    await compatKeyless.generate({ provider: "openai-compatible", prompt: PROMPT, outputDir: compatOut });
    const c5 = compatAsked[before];
    check("compat: keyless endpoint sends no authorization", c5 !== undefined && c5.headers.authorization === undefined,
      String(c5?.headers.authorization));

    // Without that declaration a missing key is a loud, typed failure and no request is made.
    const beforeRefusal = compatAsked.length;
    const noKeyNoDeclaration = new OpenAICompatibleProvider({ env: { OPENAI_COMPAT_BASE_URL: compatBase } });
    let compatRefused = false;
    try {
      await noKeyNoDeclaration.generate({ provider: "openai-compatible", prompt: PROMPT, outputDir: compatOut });
    } catch (err) {
      compatRefused = err instanceof ProviderError && err.code === "missing-credential";
    }
    check("compat: missing key refused as missing-credential", compatRefused);
    check("compat: no request made without a key", compatAsked.length === beforeRefusal,
      String(compatAsked.length));

    // ---- Doubao Seedream (Ark) ----------------------------------------------------------------
    const doubaoEnv = { ARK_API_KEY: "ark-key", DOUBAO_IMAGE_BASE_URL: compatBase };
    const doubao = new DoubaoProvider({ env: doubaoEnv });
    const beforeDoubao = compatAsked.length;

    const d0run = await doubao.generate({
      provider: "doubao",
      prompt: PROMPT,
      transparent: true,
      outputDir: compatOut,
    });
    const d0 = compatAsked[beforeDoubao];
    check("doubao: endpoint path", d0?.url === "/v1/images/generations", d0?.url);
    check("doubao: auth header", d0?.headers.authorization === "Bearer ark-key", String(d0?.headers.authorization));
    check("doubao: default model", d0?.body["model"] === "doubao-seedream-5-5-261028", String(d0?.body["model"]));
    check("doubao: watermark off", d0?.body["watermark"] === false, String(d0?.body["watermark"]));
    check("doubao: background transparent", d0?.body["background"] === "transparent");
    check("doubao: output_format png", d0?.body["output_format"] === "png", String(d0?.body["output_format"]));
    check("doubao: never sends force_rgba", d0 !== undefined && !("force_rgba" in d0.body));
    check("doubao: default size 1024x1024", d0?.body["size"] === "1024x1024", String(d0?.body["size"]));
    check("doubao: alpha sentence reported",
      (d0run.warnings ?? []).some((w) => w.includes("transparent-background sentence")),
      JSON.stringify(d0run.warnings ?? []));

    // A tier stays a tier: the service sizes itself, and the report must show what was asked.
    const d1run = await doubao.generate({
      provider: "doubao",
      prompt: "一个红色药水图标，透明背景",
      size: "2K",
      outputDir: compatOut,
    });
    const d1 = compatAsked[beforeDoubao + 1];
    check("doubao: tier sent as the tier", d1?.body["size"] === "2K", String(d1?.body["size"]));
    check("doubao: no transparency fields without --transparent",
      d1 !== undefined && !("background" in d1.body) && !("output_format" in d1.body),
      JSON.stringify(Object.keys(d1?.body ?? {})));
    check("doubao: still no watermark", d1?.body["watermark"] === false);

    // Two references go as an array, a single one as a string.
    const d2 = await doubao.generate({
      provider: "doubao",
      prompt: "把药水改成蓝色",
      referenceImage: refFile,
      outputDir: compatOut,
    });
    const d2asked = compatAsked[beforeDoubao + 2];
    check("doubao: i2i sends image data url",
      typeof d2asked?.body["image"] === "string" && String(d2asked.body["image"]).startsWith("data:image/png;base64,"));
    check("doubao: i2i writes a file", d2.files.length === 1);

    // A size outside Seedream's limits is refused before any request, naming the limit it broke.
    const beforeRefusalSize = compatAsked.length;
    let tooSmall = "";
    try {
      await doubao.generate({ provider: "doubao", prompt: PROMPT, size: "512x512", outputDir: compatOut });
    } catch (err) {
      tooSmall = (err as ProviderError).message;
    }
    check("doubao: a too-small size is refused", tooSmall.includes("921,600"), tooSmall);
    check("doubao: nothing sent for a refused size", compatAsked.length === beforeRefusalSize,
      String(compatAsked.length));

    const noKey = new DoubaoProvider({ env: { DOUBAO_IMAGE_BASE_URL: compatBase } });
    let doubaoRefused = false;
    try {
      await noKey.generate({ provider: "doubao", prompt: PROMPT, outputDir: compatOut });
    } catch (err) {
      doubaoRefused = err instanceof ProviderError && err.code === "missing-credential";
    }
    check("doubao: missing key refused as missing-credential", doubaoRefused);

    // The documented default root, when nothing says otherwise.
    const defaults = loadOpenAICompatibleConfig({ env: { OPENAI_COMPAT_API_KEY: "k" } });
    check("compat: default root is api.openai.com/v1", defaults.baseUrl === OPENAI_COMPAT_DEFAULT_BASE_URL,
      defaults.baseUrl);
  } finally {
    await new Promise<void>((resolve) => compatServer.close(() => resolve()));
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
