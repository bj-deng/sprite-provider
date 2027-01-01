/**
 * A variable as this process sees it — and, on Windows, the live copy in the user environment.
 *
 * `process.env` is a snapshot taken when the process starts. A variable added afterwards stays
 * invisible for the life of the process, and "install the plugin, then find out it wants a key" is
 * exactly the order a first-time user runs into: they set `DASHSCOPE_API_KEY`, the panel still says
 * not set, and the only way out is restarting the app.
 *
 * Windows keeps the authoritative copy in the registry (`HKCU\Environment`), which is the same place
 * `setx` and the settings UI write. Reading it on demand makes the variable usable immediately after
 * it is set, with no restart and nothing written anywhere. When the snapshot has a value it wins:
 * that is what the process is actually running with.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** Where a value came from: the process it is running in, or the user environment behind it. */
export type VariableFrom = "process" | "user" | "none";

export interface Variable {
  value: string;
  from: VariableFrom;
  /** Why the user environment could not be read, when that is the reason there is no value. */
  error?: string;
}

/** A reader for the user environment; the tests pass their own so no registry is touched. */
export type UserReader = (name: string) => string;

const USER_ENV_KEY = "HKCU\\Environment";

/** The registry is read at most once per name per second: a page render asks for it several times. */
const TTL_MS = 1000;

const seen = new Map<string, { value: string; error?: string; at: number }>();

/**
 * `reg.exe`, by absolute path.
 *
 * A GUI app started from a shortcut does not necessarily inherit the PATH a terminal has, so the bare
 * name can fail with ENOENT where the same call succeeds from a shell — the kind of difference that
 * turns "it works on my machine" into a support thread. The system directory comes from `SystemRoot`;
 * the bare name stays as a last resort.
 */
function regExe(): string {
  const root = process.env["SystemRoot"] ?? process.env["windir"] ?? "C:\\Windows";
  const full = path.join(root, "System32", "reg.exe");
  return existsSync(full) ? full : "reg";
}

/**
 * The value of one variable in `HKCU\Environment`, or "" plus the reason.
 *
 * `reg query` rather than a registry module: it is present on every Windows install, needs no
 * dependency, and a key is plain ASCII. Failures (no reg, no value, a policy that blocks it) are
 * reported as "no value" with `error` filled in — the caller then behaves as it did before this file
 * existed, but can say why.
 */
function readUserRegistry(name: string): { value: string; error?: string } {
  if (process.platform !== "win32") return { value: "" };
  // The name travels as an argument to a fixed executable; keep it a name, not a flag or a path.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { value: "" };
  try {
    const out = execFileSync(regExe(), ["query", USER_ENV_KEY, "/v", name], {
      encoding: "utf8",
      timeout: 3000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const line = out.split(/\r?\n/).find((one) => /REG_(SZ|EXPAND_SZ)\b/i.test(one));
    if (!line) return { value: "" };
    const at = line.search(/REG_(SZ|EXPAND_SZ)\b/i);
    return {
      value: line
        .slice(at)
        .replace(/^REG_(SZ|EXPAND_SZ)\s+/i, "")
        .replace(/\s+$/, ""),
    };
  } catch (err) {
    const one = err as { code?: string; message?: string };
    return { value: "", error: one.code ?? one.message ?? String(err) };
  }
}

/**
 * One variable, snapshot first and user environment second.
 *
 * `readUser` exists for the tests and for a host that has its own idea of the user environment. With
 * it, nothing is cached: a test that changes the answer twice in a row must see both answers.
 */
export function lookup(
  name: string,
  options: { env?: NodeJS.ProcessEnv; readUser?: UserReader; now?: number } = {},
): Variable {
  const env = options.env ?? process.env;
  const snapshot = (env[name] ?? "").trim();
  if (snapshot) return { value: snapshot, from: "process" };

  if (options.readUser) {
    const value = options.readUser(name).trim();
    return value ? { value, from: "user" } : { value: "", from: "none" };
  }

  const at = options.now ?? Date.now();
  const cached = seen.get(name);
  if (cached && at - cached.at < TTL_MS) {
    if (cached.value) return { value: cached.value, from: "user" };
    return cached.error ? { value: "", from: "none", error: cached.error } : { value: "", from: "none" };
  }
  const read = readUserRegistry(name);
  seen.set(name, { value: read.value, error: read.error, at });
  if (read.value) return { value: read.value, from: "user" };
  return read.error ? { value: "", from: "none", error: read.error } : { value: "", from: "none" };
}

/** The value alone, for the callers that only need to know whether there is one. */
export function valueOf(name: string): string {
  return lookup(name).value;
}

/** Forget the cached reads; the tests use it between cases. */
export function forget(): void {
  seen.clear();
}
