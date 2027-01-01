/**
 * Offline check for the optional `sprite-gen` CLI door — no Python needed for the wiring, and no network
 * for anything.
 *
 * The CLI is somebody else's program, so what is checked here is only this repository's side of it: that
 * a command is found the way the settings say, that an argument stays one array element (never a shell
 * word), that an exit code, a timeout and a missing interpreter each become a sentence a person can act
 * on, and that "the file has alpha" is measured from the pixels rather than believed. A stub stands in
 * for the interpreter — `node` plus a script — so the checks run on a machine with no Python at all.
 *
 * The last group talks to the real vendored CLI, and skips where a `python3` cannot import it: the
 * claim being tested there is "this repository's own checkout is usable", which is not a claim about
 * the machine running the check.
 *
 * `npm run check:cli`
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  CLI_PROVIDERS,
  CLI_VERBS,
  CliError,
  PROVIDER_VERBS,
  checkVerbArgs,
  locateCli,
  measureAlphaPng,
  providerArg,
  runSpriteGen,
  snapshotDir,
  splitCommand,
  type CliSettings,
} from "../src/core/cli.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");

const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
function check(name: string, ok: boolean, detail?: string): void {
  checks.push(detail === undefined ? { name, ok } : { name, ok, detail });
}

/** A stand-in interpreter: `node stub.mjs` takes the same argv a `python -m sprite_gen.cli` would. */
const STUB = `import { copyFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
if (argv[0] === "slow") await new Promise((resolve) => setTimeout(resolve, 3000));
if (argv[0] === "noisy") process.stderr.write("python says: something went wrong\\n");
const at = argv.indexOf("--out");
if (at !== -1 && process.env.STUB_PNG) copyFileSync(process.env.STUB_PNG, argv[at + 1]);
process.stdout.write(JSON.stringify(argv) + "\\n");
process.exit(argv.includes("--fail") ? 3 : 0);
`;

/** A 64x64 PNG, a quarter opaque and the rest fully transparent: alpha is measurable and obvious. */
async function quarterPng(file: string): Promise<void> {
  const size = 64;
  const raw = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      const solid = x < size / 2 && y < size / 2;
      raw[i] = 90;
      raw[i + 1] = 120;
      raw[i + 2] = 200;
      raw[i + 3] = solid ? 255 : 0;
    }
  }
  await sharp(raw, { raw: { width: size, height: size, channels: 4 } }).png().toFile(file);
}

async function main(): Promise<number> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sprite-cli-"));
  const stub = path.join(dir, "stub.mjs");
  const png = path.join(dir, "stub.png");
  const settings = (patch: Partial<CliSettings>): CliSettings => ({
    command: "",
    python: "",
    root: "",
    timeoutMs: 180_000,
    ...patch,
  });

  try {
    await writeFile(stub, STUB, "utf8");
    await quarterPng(png);
    process.env["STUB_PNG"] = png;
    // Quoted on purpose: a Windows `C:\Program Files\nodejs\node.exe` arrives with spaces in it, and
    // the splitter has to keep that one token whole.
    const command = `"${process.execPath}" "${stub}"`;

    // 1. The command a person typed is read the way a shell would read it, minus the shell.
    check("split: quoted paths stay one token", JSON.stringify(splitCommand(command)).includes(process.execPath), command);
    check("split: padding is dropped", splitCommand("  a   b  ").join(",") === "a,b");
    check("split: an inner quoted argument keeps its spaces", splitCommand('x "a b" y').join("|") === "x|a b|y");

    // 2. An explicit command wins over any search, and it decides the working directory.
    const located = await locateCli(settings({ command, root: dir }), [HERE]);
    check("locate: the settings command is used as written", located.command === process.execPath, located.command);
    check("locate: it says how it was found", located.how.includes("设置里") === true, located.how);
    check("locate: cwd is the configured root", located.cwd === path.resolve(dir), located.cwd);

    // 3. One call: the verb, then the caller's arguments, in order and one element each.
    const out = path.join(dir, "knight.png");
    const before = snapshotDir(dir);
    const run = await runSpriteGen(located, "gen", ["--provider", "qwen", "--out", out, "--prompt", "a grey knight, 8 frames"]);
    const sawArgv = JSON.parse(run.stdout.trim()) as string[];
    check("run: exit code passes through", run.exitCode === 0, String(run.exitCode));
    check(
      "run: the verb comes first, then the arguments untouched",
      JSON.stringify(sawArgv) === JSON.stringify(["gen", "--provider", "qwen", "--out", out, "--prompt", "a grey knight, 8 frames"]),
      JSON.stringify(sawArgv),
    );
    check("run: an argument with spaces stays one argument", sawArgv.includes("a grey knight, 8 frames"));
    check("run: duration reported", run.durationMs >= 0, `${run.durationMs}ms`);
    const written = (await stat(out)).size > 0;
    check("run: the CLI really wrote the file", written, out);

    // 4. What appeared is measured, not assumed: the directory diff finds the file, alpha is read off it.
    const after = snapshotDir(dir);
    const appeared = after.filter((one) => !before.includes(one));
    check("files: the new file shows up in the diff", appeared.includes(out), appeared.join(","));
    const measured = await measureAlphaPng(out);
    check(
      "alpha: a transparent PNG measures as one",
      measured.hasAlpha === true && Math.abs(measured.fullyTransparent - 0.75) < 0.02 && measured.opaque > 0.2,
      JSON.stringify(measured),
    );
    check("alpha: the veil band is counted apart from alpha 0", (await measureAlphaPng(out, 0)).nearTransparent === 0);

    // 5. A failing call reports its own code and stderr; nothing is retried or dressed up.
    const failed = await runSpriteGen(located, "gen", ["--fail"]);
    check("run: a non-zero exit is passed through", failed.exitCode === 3, String(failed.exitCode));
    const noisy = await runSpriteGen(located, "noisy", []);
    check("run: stderr is captured", noisy.stderr.includes("something went wrong") === true, noisy.stderr);

    // 6. A hung CLI is killed and named, never waited on forever.
    const slow = await runSpriteGen(located, "slow", [], { timeoutMs: 400 });
    check("run: a timeout is reported as one", slow.timedOut === true && slow.exitCode === 124, `${slow.timedOut}/${slow.exitCode}`);

    // 7. Arguments that a shell would reinterpret are refused before anything is spawned.
    check("args: a newline is refused", checkVerbArgs(["a\nb"]).length === 1, checkVerbArgs(["a\nb"]).join(","));
    check("args: a non-string is refused", checkVerbArgs([1]).length === 1, checkVerbArgs([1]).join(","));
    check("args: 65 arguments are refused", checkVerbArgs(new Array(65).fill("x")).length === 1);
    check("args: a plain list passes", checkVerbArgs(["--out", "D:/a b/c.png"]).length === 0);
    check("args: absent is fine", checkVerbArgs(undefined).length === 0);

    // 7b. The `--provider` of a drawing verb is read the way a model sends it: split or `=`-joined, and
    // the name is one this repo's CLI has (a stale list cost a paid call in 2026-01).
    check("provider: split form is read", providerArg(["--provider", "qwen", "--out", "x.png"]) === "qwen");
    check("provider: = form is read", providerArg(["--provider=doubao"]) === "doubao");
    check("provider: absent is empty", providerArg(["--out", "x.png"]) === "");
    check("provider: qwen is in the CLI list", CLI_PROVIDERS.includes("qwen"));
    check("provider: doubao is in the CLI list", CLI_PROVIDERS.includes("doubao"));
    check("provider: the three drawing verbs are named", PROVIDER_VERBS.includes("gen") && PROVIDER_VERBS.includes("gen-set"));

    // 8. Nothing found: one sentence naming every place it looked, not a stack trace from Python later.
    const empty = await mkdtemp(path.join(dir, "empty-"));
    const spriteGenOnPath = spawnSync("sprite-gen", ["--help"], { encoding: "utf8" }).status === 0;
    if (spriteGenOnPath) {
      check("locate: skipped (a sprite-gen is on PATH here)", true);
    } else {
      let refused: unknown = null;
      try {
        await locateCli(settings({ root: empty, python: "definitely-not-python-xyz" }), [empty]);
      } catch (err) {
        refused = err;
      }
      check(
        "locate: a missing CLI is a CliError with a hint",
        refused instanceof CliError && refused.code === "not-found" && refused.hint.includes("设置页"),
        refused instanceof Error ? refused.message : String(refused),
      );
      check(
        "locate: the message names the interpreter it tried",
        refused instanceof Error && refused.message.includes("definitely-not-python-xyz") === true,
        refused instanceof Error ? refused.message : "",
      );
    }
    await rm(empty, { recursive: true, force: true });

    // 9. The verbs that may be handed over are a list, and it has no verb that signs in or spends credits.
    check("verbs: drawing and cutting only", ["gen", "prepare", "extract", "compose-atlas"].every((one) => (CLI_VERBS as readonly string[]).includes(one)));
    check("verbs: no login, logout or cloud verb", !(CLI_VERBS as readonly string[]).some((one) => /login|logout|anim|pull|whoami/.test(one)), CLI_VERBS.join(","));

    // 10. This repository's own checkout answers, when this machine has a Python that can import it.
    const python = spawnSync("python3", ["-c", "import sprite_gen.cli"], {
      cwd: REPO,
      env: { ...process.env, PYTHONPATH: REPO },
      encoding: "utf8",
      timeout: 20_000,
    });
    if (python.status !== 0) {
      check("checkout: skipped (no python3 that can import sprite_gen here)", true, String(python.status));
    } else {
      const real = await locateCli(settings({ root: REPO }), [HERE]);
      check("checkout: found beside the source", real.how.includes("sprite_gen") === true, real.how);
      check("checkout: run through -m, not a shell", real.prefix.join(" ") === "-m sprite_gen.cli", real.prefix.join(" "));
      // `capabilities` takes no arguments: one JSON line, every verb and provider read off its own parser.
      const capabilities = await runSpriteGen(real, "capabilities", [], { timeoutMs: 60_000 });
      check("checkout: capabilities answers", capabilities.exitCode === 0, capabilities.stderr.split("\n").slice(-2).join(" | "));
      check("checkout: it knows the qwen provider", /qwen/i.test(`${capabilities.stdout}${capabilities.stderr}`));
      const help = await runSpriteGen(real, "gen", ["--help"], { timeoutMs: 60_000 });
      check("checkout: gen documents --transparent", /--transparent/.test(`${help.stdout}${help.stderr}`));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const failed = checks.filter((one) => !one.ok);
  for (const one of checks) {
    console.log(`${one.ok ? "PASS" : "FAIL"}  ${one.name}${one.detail === undefined ? "" : `  (${one.detail})`}`);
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

void readFile;
