/**
 * Live gate for the optional CLI door: one real `sprite-gen gen` call through this repository's own
 * locating code, drawn by qwen, and then measured.
 *
 * `check:cli` proves the wiring with a stub; this proves it against the real vendored engine and a real
 * account. It is the only thing here that spends money, and it spends one call per run.
 *
 * `DASHSCOPE_API_KEY=sk-... npm run verify:cli -- --prompt "一个灰蓝色铠甲小骑士，正面站立"`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { locateCli, measureAlphaPng, runSpriteGen } from "../src/core/cli.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");

const argv = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (argv[i + 1] ?? fallback);
};

async function main(): Promise<number> {
  const outDir = path.resolve("output", "cli-door");
  await mkdir(outDir, { recursive: true });
  const out = path.join(outDir, `gen-${Date.now()}.png`);
  const prompt = arg("prompt", "一个灰蓝色铠甲小骑士，正面站立，16 位像素风");
  const provider = arg("provider", "qwen");

  const location = await locateCli({ command: "", python: "", root: REPO, timeoutMs: 0 }, [HERE]);
  console.log(`cli: ${location.how}`);
  console.log(`cwd: ${location.cwd}`);

  const started = Date.now();
  const run = await runSpriteGen(
    location,
    "gen",
    ["--provider", provider, "--prompt", prompt, "--out", out, "--transparent", "--json"],
    { apiKey: process.env["DASHSCOPE_API_KEY"] ?? "", timeoutMs: 300_000 },
  );
  console.log(`exit: ${run.exitCode} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (run.stdout !== "") console.log(`stdout:\n${run.stdout}`);
  if (run.stderr !== "") console.log(`stderr:\n${run.stderr}`);
  if (run.exitCode !== 0) return 1;

  const measured = await measureAlphaPng(out);
  console.log(`out: ${out}`);
  console.log(
    `alpha: ${measured.hasAlpha} — ${(measured.fullyTransparent * 100).toFixed(1)}% at alpha 0, ` +
      `${(measured.nearTransparent * 100).toFixed(1)}% near-transparent (alpha 1-16), ` +
      `${(measured.opaque * 100).toFixed(1)}% opaque`,
  );
  console.log(`billed: 1 call to ${provider}`);
  // What matters is that most of the canvas is not ink: qwen answers a real RGBA image whose background
  // sits at alpha 1-16 rather than 0, which this plugin's alpha floor turns into 0 later.
  const clear = measured.fullyTransparent + measured.nearTransparent > 0.5;
  return measured.hasAlpha && clear ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
