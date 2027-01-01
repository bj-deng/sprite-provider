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

/** Where a value came from: the process it is running in, or the user environment behind it. */
export type VariableFrom = "process" | "user" | "none";

export interface Variable {
  value: string;
  from: VariableFrom;
}

/** A reader for the user environment; the tests pass their own so no registry is touched. */
export type UserReader = (name: string) => string;

const USER_ENV_KEY = "HKCU\\Environment";

/** The registry is read at most once per name per second: a page render asks for it several times. */
const TTL_MS = 1000;

const seen = new Map<string, { value: string; at: number }>();

/**
 * The value of one variable in `HKCU\Environment`, or "".
 *
 * `reg query` rather than a registry module: it is present on every Windows install, needs no
 * dependency, and a key is plain ASCII. Failures (no reg, no value, a policy that blocks it) are
 * reported as "no value" — the caller then behaves as it did before this file existed.
 */
function readUserRegistry(name: string): string {
  if (process.platform !== "win32") return "";
  // The name travels as an argument to a fixed executable; keep it a name, not a flag or a path.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "";
  try {
    const out = execFileSync("reg", ["query", USER_ENV_KEY, "/v", name], {
      encoding: "utf8",
      timeout: 3000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const line = out.split(/\r?\n/).find((one) => /REG_(SZ|EXPAND_SZ)\b/i.test(one));
    if (!line) return "";
    const at = line.search(/REG_(SZ|EXPAND_SZ)\b/i);
    return line
      .slice(at)
      .replace(/^REG_(SZ|EXPAND_SZ)\s+/i, "")
      .replace(/\s+$/, "");
  } catch {
    return "";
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

  const read = options.readUser ?? readUserRegistry;
  const at = options.now ?? Date.now();
  const cached = options.readUser ? undefined : seen.get(name);
  let value: string;
  if (cached && at - cached.at < TTL_MS) {
    value = cached.value;
  } else {
    value = read(name).trim();
    if (!options.readUser) seen.set(name, { value, at });
  }
  return value ? { value, from: "user" } : { value: "", from: "none" };
}

/** The value alone, for the callers that only need to know whether there is one. */
export function valueOf(name: string): string {
  return lookup(name).value;
}

/** Forget the cached reads; the tests use it between cases. */
export function forget(): void {
  seen.clear();
}
