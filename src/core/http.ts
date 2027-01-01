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
  /** Extra attempts after the first. Default 2, and only for retryable failures. */
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 180_000;
/**
 * Two extra attempts. An image endpoint answers 503 for upstream hiccups that clear in seconds
 * (measured on the qwen endpoint: the same request that failed twice came back on the next try), and a
 * sheet is two calls, so one hiccup should not throw away the whole run.
 */
const DEFAULT_RETRIES = 3;
/**
 * 1s, 4s, 12s. Measured on the qwen endpoint: an upstream 503 survives the 0.7s/2.1s window it used to
 * have (two consecutive runs died on the second facing of a four-way set) and clears within a minute, so
 * the waits are wide enough to sit it out and still short enough to look like work, not a hang.
 */
const RETRY_DELAYS_MS = [1_000, 4_000, 12_000];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timedOut(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

async function requestOnce<T>(
  url: string,
  makeInit: () => RequestInit,
  opts: RequestOptions,
  timeoutMs: number,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...makeInit(), signal: AbortSignal.timeout(timeoutMs) });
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

/** Send one POST, retrying only what is worth retrying, and parse the answer as JSON. */
async function postWithRetry<T>(
  url: string,
  makeInit: () => RequestInit,
  opts: RequestOptions,
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? DEFAULT_RETRIES;
  let last: ProviderError | undefined;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] ?? 12_000);
    try {
      return await requestOnce<T>(url, makeInit, opts, timeoutMs);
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

/** POST a JSON body, retrying only what is worth retrying. Parses the answer as JSON. */
export async function postJson<T>(
  url: string,
  body: unknown,
  opts: RequestOptions,
): Promise<T> {
  return postWithRetry<T>(
    url,
    () => ({
      method: "POST",
      headers: { "content-type": "application/json", ...opts.headers },
      body: JSON.stringify(body),
    }),
    opts,
  );
}

/**
 * POST a `multipart/form-data` body — the form `/images/edits` takes, and nothing else here does.
 *
 * The boundary is the platform's to write, so `content-type` is never set from here: a caller-supplied
 * one would carry a boundary no body matches, and the endpoint would read an empty request.
 */
export async function postForm<T>(
  url: string,
  form: FormData,
  opts: RequestOptions,
): Promise<T> {
  const headers = { ...opts.headers };
  delete headers["content-type"];
  delete headers["Content-Type"];
  return postWithRetry<T>(url, () => ({ method: "POST", headers, body: form }), opts);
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
