/**
 * One error type for every provider, so a host never has to read a vendor error body.
 *
 * A provider failure is either a credential problem (`missing-credential`, `auth`), a
 * request problem the caller can fix (`bad-request`), or something worth retrying
 * (`rate-limit`, `server`, `network`, `timeout`).
 */
export type ProviderErrorCode =
  | "missing-credential"
  | "auth"
  | "bad-request"
  | "rate-limit"
  | "server"
  | "network"
  | "timeout"
  | "bad-response";

export interface ProviderErrorInit {
  provider: string;
  code: ProviderErrorCode;
  message: string;
  /** HTTP status, when there was one. */
  status?: number;
  /** Overrides the default derived from `code`. */
  retryable?: boolean;
  /** The parsed vendor error body or the raw text, for a log line. */
  detail?: unknown;
  cause?: unknown;
}

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set<ProviderErrorCode>([
  "rate-limit",
  "server",
  "network",
  "timeout",
]);

export class ProviderError extends Error {
  readonly provider: string;
  readonly code: ProviderErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly detail?: unknown;

  constructor(init: ProviderErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "ProviderError";
    this.provider = init.provider;
    this.code = init.code;
    this.status = init.status;
    this.retryable = init.retryable ?? RETRYABLE.has(init.code);
    this.detail = init.detail;
  }

  toJSON(): Record<string, unknown> {
    return {
      error: "ProviderError",
      provider: this.provider,
      code: this.code,
      message: this.message,
      status: this.status,
      retryable: this.retryable,
      detail: this.detail,
    };
  }
}

function codeForStatus(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate-limit";
  if (status >= 500) return "server";
  return "bad-request";
}

/** Pull a human-readable message out of whatever the vendor sent back. */
export function vendorMessage(bodyText: string): string {
  const text = bodyText.trim();
  if (!text) return "(empty body)";
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const candidates: unknown[] = [
        (obj["error"] as Record<string, unknown> | undefined)?.["message"],
        obj["message"],
        (obj["output"] as Record<string, unknown> | undefined)?.["message"],
        obj["code"],
      ];
      for (const candidate of candidates) {
        if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
      }
    }
  } catch {
    // not JSON: the raw text is the message
  }
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

/** Normalize a non-2xx HTTP answer into a ProviderError. */
export function httpError(provider: string, status: number, bodyText: string): ProviderError {
  const code = codeForStatus(status);
  let detail: unknown = bodyText;
  try {
    detail = JSON.parse(bodyText);
  } catch {
    // keep the text
  }
  return new ProviderError({
    provider,
    code,
    status,
    message: `${provider}: HTTP ${status} — ${vendorMessage(bodyText)}`,
    detail,
  });
}
