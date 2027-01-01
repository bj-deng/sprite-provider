/**
 * The optional Python door: this plugin's own tools draw with a vendor API, and the vendored
 * `sprite-gen` CLI draws with the same accounts plus everything else it can do (chroma transparency,
 * `--facing`, its own prepare/extract/compose verbs). This module is the only place that knows how to
 * find that CLI and how to run it, so the host can offer it without ever building a request itself.
 *
 * Three rules, because the CLI is someone else's program and this is a plugin inside a desktop app:
 *
 * 1. **No shell.** `spawn` gets an argv and `shell: false`, always. Nothing here concatenates a string
 *    a caller can escape from: an argument is one array element or it is refused.
 * 2. **No invented interpreter.** The CLI is found, never assumed: an explicit command from the
 *    settings, else `<python> -m sprite_gen.cli` beside a real `sprite_gen/cli.py`, else a
 *    `sprite-gen` console script on `PATH`. When none of those exist the answer is a sentence naming
 *    what was looked for — never a guess that fails later with a stack trace.
 * 3. **No key on the command line.** `ps` shows argv to every user on the machine. The key goes in the
 *    child's environment (`DASHSCOPE_API_KEY`), which is why `runSpriteGen` takes one.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/** Where the CLI is, and what to tell a person about how it was found. */
export interface CliSettings {
  /** A complete command (interpreter plus arguments), e.g. `python3 -m sprite_gen.cli` or a venv wrapper. Wins over the rest. */
  command: string;
  /** The interpreter used with `root`: `python3`, `python`, or an absolute `python.exe`. */
  python: string;
  /** The repository root holding `sprite_gen/cli.py`. Empty: searched for upward from this package. */
  root: string;
  /** How long one CLI call may take. 0 keeps the default (180000). */
  timeoutMs: number;
}

export const DEFAULT_CLI_TIMEOUT_MS = 180_000;

export function defaultCli(): CliSettings {
  return { command: "", python: "", root: "", timeoutMs: DEFAULT_CLI_TIMEOUT_MS };
}

/**
 * The verbs this plugin will hand to the CLI.
 *
 * A list rather than free text on purpose: `sprite-gen` also has verbs that sign in, log out and spend
 * cloud credits, and a sprite tool has no business starting those by an argument a model guessed.
 * Everything here is local drawing, cutting or inspecting.
 */
export const CLI_VERBS = [
  "gen",
  "gen-set",
  "prepare",
  "extract",
  "slice-sheet",
  "compose-atlas",
  "compose-cycle",
  "compose-gif",
  "preview",
  "inspect",
  "score",
  "capabilities",
] as const;

export type CliVerb = (typeof CLI_VERBS)[number];

/**
 * The providers this repo's Python CLI can draw with (`sprite-gen gen --provider …`), in the order the
 * CLI prints them. Named here so the tool can say what the CLI takes before it runs, and refuse a name
 * the CLI would only answer with argparse's usage dump (2026-01: a model spent a call on `--provider
 * qwen` against a stale CLI and read the rejection as "this plugin has no Qwen").
 *
 * Kept as the repo's own list, not a guess: `sprite_gen/gen/__init__.py` PROVIDERS is the source, and
 * the shipped CLI answers every name here. Codex and grok run on their logins, the rest on API keys —
 * `DASHSCOPE_API_KEY` (qwen) is the one this plugin already fills from its Qwen setting.
 */
export const CLI_PROVIDERS = [
  "codex",
  "grok",
  "openai",
  "higgsfield",
  "antigravity",
  "gemini",
  "qwen",
  "doubao",
] as const;

export type CliProvider = (typeof CLI_PROVIDERS)[number];

/** The verbs that pick a provider, and so must name one this CLI knows. */
export const PROVIDER_VERBS = ["gen", "gen-set", "logo"] as const;

/** The `--provider` value in a verb's arguments, or "" when the call names none (its own default runs). */
export function providerArg(args: unknown): string {
  if (!Array.isArray(args)) return "";
  for (let index = 0; index < args.length; index += 1) {
    const one = args[index];
    if (typeof one !== "string") continue;
    if (one === "--provider") {
      const next = args[index + 1];
      return typeof next === "string" ? next.trim() : "";
    }
    if (one.startsWith("--provider=")) return one.slice("--provider=".length).trim();
  }
  return "";
}

export type CliErrorCode = "not-found" | "refused" | "timeout" | "failed";

/** A CLI problem with the one sentence a person can act on. */
export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly hint: string;

  constructor(code: CliErrorCode, message: string, hint: string) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.hint = hint;
  }
}

/** A resolved way to invoke the CLI: `command` plus the arguments that come before the verb. */
export interface CliLocation {
  command: string;
  prefix: string[];
  cwd: string;
  /** How it was found, for the settings page and the tool result. */
  how: string;
}

export interface CliOutcome {
  command: string;
  verb: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

/** `a  "b c"` → `["a", "b c"]`. Used only for a command a person typed into the settings. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const char of line) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        out.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }
  if (started) out.push(current);
  return out.map((one) => one.trim()).filter((one) => one !== "");
}

/** The arguments a caller wants, minus the ones that would turn the CLI into something else. */
export function checkVerbArgs(args: unknown): string[] {
  const violations: string[] = [];
  if (args === undefined || args === null) return violations;
  if (!Array.isArray(args)) return ["args 必须是字符串数组"];
  if (args.length > 64) violations.push("args 最多 64 项");
  for (const [index, one] of args.entries()) {
    if (typeof one !== "string") {
      violations.push(`args[${index}] 不是字符串`);
      continue;
    }
    if (one.includes("\u0000") || one.includes("\n") || one.includes("\r")) {
      violations.push(`args[${index}] 含换行或空字符`);
    }
    if (one.length > 4000) violations.push(`args[${index}] 太长`);
  }
  return violations;
}

/** Directories to search for `sprite_gen/cli.py`, nearest first, without repeats. */
function rootsToTry(settings: CliSettings, from: readonly string[]): string[] {
  const starts: string[] = [];
  if (settings.root.trim() !== "") starts.push(path.resolve(settings.root.trim()));
  const env = (process.env["SPRITE_GEN_ROOT"] ?? "").trim();
  if (env !== "") starts.push(path.resolve(env));
  starts.push(...from, process.cwd());

  const roots: string[] = [];
  for (const start of starts) {
    let dir = path.resolve(start);
    for (let depth = 0; depth < 8; depth += 1) {
      if (existsSync(path.join(dir, "sprite_gen", "cli.py"))) {
        if (!roots.includes(dir)) roots.push(dir);
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    // A root named outright is tried even when the walk above found nothing: a person may have
    // configured it for a checkout that is not an ancestor of anything.
    if (existsSync(path.join(start, "sprite_gen", "cli.py")) && !roots.includes(start)) roots.push(start);
  }
  return roots;
}

/**
 * The interpreters worth trying, in order.
 *
 * `python3` first on a POSIX host and `python` first on Windows, because that is the name the platform
 * actually installs; both are tried either way, so a Windows box with only `python3` on `PATH` still works.
 */
function interpreters(settings: CliSettings): string[] {
  const named = settings.python.trim();
  if (named !== "") return [named];
  return process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
}

/** Does `exe` import the vendored package from `root`? One short, silent, no-network check. */
function importsHere(exe: string, root: string): boolean {
  const args = exe === "py" ? ["-3", "-c", "import sprite_gen.cli"] : ["-c", "import sprite_gen.cli"];
  const answer = spawnSync(exe, args, {
    cwd: root,
    env: { ...process.env, PYTHONPATH: root, PYTHONIOENCODING: "utf-8" },
    timeout: 20_000,
    windowsHide: true,
    encoding: "utf8",
  });
  return answer.status === 0;
}

/**
 * Find a working invocation, or explain what was looked for.
 *
 * Order: an explicit command from the settings, then `<python> -m sprite_gen.cli` for a checkout,
 * then a `sprite-gen` script on `PATH`. The checkout comes before `PATH` because it is the one this
 * repository ships and tests against.
 */
export async function locateCli(settings: CliSettings, from: readonly string[] = []): Promise<CliLocation> {
  const explicit = splitCommand(settings.command ?? "");
  const first = explicit[0];
  if (first !== undefined && first !== "") {
    return {
      command: first,
      prefix: explicit.slice(1),
      cwd: settings.root.trim() !== "" ? path.resolve(settings.root.trim()) : process.cwd(),
      how: `设置里指定的命令：${settings.command.trim()}`,
    };
  }

  const roots = rootsToTry(settings, from);
  const tried: string[] = [];
  for (const root of roots) {
    for (const exe of interpreters(settings)) {
      if (!importsHere(exe, root)) {
        tried.push(`${exe} @ ${root}`);
        continue;
      }
      return {
        command: exe,
        prefix: ["-m", "sprite_gen.cli"],
        cwd: root,
        how: `仓库里的 ${path.join(root, "sprite_gen", "cli.py")}，用 ${exe}`,
      };
    }
  }

  const fromPath = spawnSync("sprite-gen", ["--help"], {
    timeout: 20_000,
    windowsHide: true,
    encoding: "utf8",
  });
  // `--help` exits 0 and prints usage; a bare program that is not this CLI (or none at all) does not.
  if (fromPath.status === 0 && /sprite-gen/i.test(`${fromPath.stdout ?? ""}`)) {
    return {
      command: "sprite-gen",
      prefix: [],
      cwd: process.cwd(),
      how: "PATH 里的 sprite-gen（console script）",
    };
  }
  tried.push("sprite-gen @ PATH");

  throw new CliError(
    "not-found",
    `找不到 sprite-gen 命令行。试过：${tried.join("、")}。`,
    "在设置页「sprite-gen CLI（可选）」里填仓库根目录（含 sprite_gen/cli.py）与 Python 解释器，或直接填一条完整命令（例如 venv 里的 python）。",
  );
}

/**
 * One CLI call.
 *
 * stdout and stderr are read as text and capped: a Python traceback can be megabytes, and the model
 * reading the result needs the last screenful of it, not the middle. The child is killed on timeout.
 */
export async function runSpriteGen(
  location: CliLocation,
  verb: string,
  args: readonly string[],
  options: { apiKey?: string; timeoutMs?: number; maxBytes?: number } = {},
): Promise<CliOutcome> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    PYTHONIOENCODING: "utf-8",
    PYTHONPATH: [location.cwd, process.env["PYTHONPATH"] ?? ""].filter((one) => one !== "").join(path.delimiter),
  };
  const key = (options.apiKey ?? "").trim();
  if (key !== "" && !env["DASHSCOPE_API_KEY"]) env["DASHSCOPE_API_KEY"] = key;

  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_CLI_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? 200_000;
  const argv = [...location.prefix, verb, ...args];
  const started = Date.now();

  return await new Promise<CliOutcome>((resolve, reject) => {
    let child;
    try {
      child = spawn(location.command, argv, {
        cwd: location.cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      reject(new CliError("failed", `启动 ${location.command} 失败：${err instanceof Error ? err.message : String(err)}`, "检查设置里的命令或 Python 解释器。")); 
      return;
    }

    const out: Buffer[] = [];
    const errOut: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (outBytes < maxBytes) {
        out.push(chunk);
        outBytes += chunk.length;
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (errBytes < maxBytes) {
        errOut.push(chunk);
        errBytes += chunk.length;
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new CliError("failed", `${location.command} 起不来：${err.message}`, "检查设置里的命令或 Python 解释器。"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const trim = (value: string, bytes: number): string => {
        const text = value.trim();
        if (bytes < maxBytes) return text;
        return `[…前面省略…]\n${text.slice(-Math.floor(maxBytes / 2))}`;
      };
      resolve({
        command: [location.command, ...argv.slice(0, 2)].join(" "),
        verb,
        exitCode: code ?? (timedOut ? 124 : 1),
        stdout: trim(Buffer.concat(out).toString("utf8"), outBytes),
        stderr: trim(Buffer.concat(errOut).toString("utf8"), errBytes),
        durationMs: Date.now() - started,
        timedOut,
      });
    });
  });
}

/**
 * What this PNG's alpha channel actually holds.
 *
 * Three counts instead of one, because "transparent" means three different things to the three parties
 * here: alpha exactly 0 is what a game engine draws nothing on; alpha 1–16 is the veil image models call
 * "transparent" (qwen's own `gen` reports 90% of a still in that band, and this plugin's alpha floor is
 * 16); alpha 255 is ink. Reporting one number would let a still that is 90% veil read as "opaque".
 *
 * `sharp` is imported here and not at the top of this file on purpose: `core/settings.ts` imports this
 * module for the CLI defaults, and the settings page must still load on a machine where the native
 * image library is missing — a page you cannot open cannot fix anything.
 */
export interface AlphaMeasurement {
  hasAlpha: boolean;
  /** alpha === 0 */
  fullyTransparent: number;
  /** 0 < alpha <= floor (the settings' own alphaFloor, 16 by default) */
  nearTransparent: number;
  /** alpha === 255 */
  opaque: number;
  width: number;
  height: number;
}

export async function measureAlphaPng(file: string, floor = 16): Promise<AlphaMeasurement> {
  const sharp = (await import("sharp")).default;
  const image = sharp(file);
  const meta = await image.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (meta.hasAlpha !== true) {
    return { hasAlpha: false, fullyTransparent: 0, nearTransparent: 0, opaque: 1, width, height };
  }
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) return { hasAlpha: false, fullyTransparent: 0, nearTransparent: 0, opaque: 1, width, height };
  let fully = 0;
  let near = 0;
  let opaque = 0;
  for (let index = 3; index < data.length; index += 4) {
    const alpha = data[index] ?? 0;
    if (alpha === 0) fully += 1;
    else if (alpha <= floor) near += 1;
    if (alpha === 255) opaque += 1;
  }
  const pixels = info.width * info.height || 1;
  return {
    hasAlpha: true,
    fullyTransparent: fully / pixels,
    nearTransparent: near / pixels,
    opaque: opaque / pixels,
    width: info.width,
    height: info.height,
  };
}

/**
 * The files a CLI call just wrote: everything in `dir` (one level deep) that was not there before.
 *
 * A CLI names its own outputs, and asking it to name them in a machine-readable way would mean reading
 * its source. Comparing the directory before and after is the honest measurement: it cannot claim a
 * file that did not appear.
 */
export function snapshotDir(dir: string): string[] {
  try {
    if (!statSync(dir).isDirectory()) return [];
    return readdirSync(dir)
      .map((one) => path.join(dir, one))
      .sort();
  } catch {
    return [];
  }
}
