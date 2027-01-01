import { ProviderError, httpError, vendorMessage } from "./errors.js";

/**
 * Thin HTTP helpers shared by every provider: one timeout, one retry, one error shape.
 *
 * Providers call these instead of `fetch` directly so that timeouts, retryable statuses
 * and vendor error bodies behave the same way everywhere.
 */
export interface RequestOptions {
  /** The provider name, carried into every ProviderError. */
  provider: string;
  headers?: Record<string, string>;
  /** Default 180s: image endpoints legitimately take a while. */
  timeoutMs?: number;
  /** Extra attempts after the first. Default 1, and only for retryable failures. */
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_RETRIES = 1;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timedOut(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

async function postJsonOnce<T>(
  url: string,
  body: unknown,
  opts: RequestOptions,
  timeoutMs: number,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...opts.headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (timedOut(err)) {
      throw new ProviderError({
        provider: opts.provider,
        code: "timeout",
        message: `${opts.provider}: no answer within ${timeoutMs}ms from ${url}`,
        cause: err,
      });
    }
    throw new ProviderError({
      provider: opts.provider,
      code: "network",
      message: `${opts.provider}: request to ${url} failed — ${(err as Error).message}`,
      cause: err,
    });
  }

  const text = await res.text();
  if (!res.ok) throw httpError(opts.provider, res.status, text);

  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new ProviderError({
      provider: opts.provider,
      code: "bad-response",
      message: `${opts.provider}: answer was not JSON — ${vendorMessage(text)}`,
      status: res.status,
      detail: text.slice(0, 500),
      cause: err,
    });
  }
}

/** POST a JSON body, retrying only what is worth retrying. Parses the answer as JSON. */
export async function postJson<T>(
  url: string,
  body: unknown,
  opts: RequestOptions,
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? DEFAULT_RETRIES;
  let last: ProviderError | undefined;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(700 * attempt);
    try {
      return await postJsonOnce<T>(url, body, opts, timeoutMs);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      last = err;
      if (!err.retryable || attempt === retries) throw err;
    }
  }

  throw (
    last ??
    new ProviderError({
      provider: opts.provider,
      code: "network",
      message: `${opts.provider}: request failed`,
    })
  );
}

/** Download bytes (a provider that answers with a URL instead of base64). */
export async function fetchBytes(
  url: string,
  opts: { provider: string; timeoutMs?: number },
): Promise<Buffer> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (timedOut(err)) {
      throw new ProviderError({
        provider: opts.provider,
        code: "timeout",
        message: `${opts.provider}: downloading the result timed out after ${timeoutMs}ms`,
        cause: err,
      });
    }
    throw new ProviderError({
      provider: opts.provider,
      code: "network",
      message: `${opts.provider}: downloading the result failed — ${(err as Error).message}`,
      cause: err,
    });
  }
  if (!res.ok) {
    throw httpError(opts.provider, res.status, await res.text());
  }
  return Buffer.from(await res.arrayBuffer());
}
