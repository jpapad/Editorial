// What a failed image request means (Pagewright 2.0, phase 1E.1), from the
// live benchmark's real failures: Google 429 "Resource exhausted" (refused
// before any work) and a Pro 4K 504 "Deadline expired" after 183 s (nobody
// can say whether Google finished, or billed). Pure: no I/O.
//
// The classification keeps apart what callers used to lump together as
// "failed": a request the provider refused (nothing drawn, normally not
// billed), a request whose outcome is UNKNOWN (a timeout, a dropped
// connection mid-flight: the provider may have drawn and billed it), the
// app's own gateway errors, a cancellation, and a picture refused for
// safety (the prompt may be billed). Only a refusal may move on to another
// provider or be tried again without asking; an unknown outcome never is.
// A 429 is a capacity or quota answer — it never says money ran out.

export type FailureKind =
  /** The provider's 429: per-minute capacity or quota (not "out of credit"). */
  | "rate_limited"
  /** The provider's 504 / DEADLINE_EXCEEDED, or our own client timeout while waiting. */
  | "provider_timeout"
  /** The provider's 503: not accepting work right now. */
  | "provider_unavailable"
  /** Any other provider 5xx. */
  | "provider_error"
  /** 400/401/403/404 and friends: the request or the account was refused. */
  | "refused"
  /** An answer came back without a picture (a safety refusal or an empty answer). */
  | "no_image"
  /** The connection dropped (reset, DNS, socket) — before or after sending, we can't tell. */
  | "network"
  /** Stopped by the user (or the browser closing the request). */
  | "cancelled"
  /** Our own gateway (an app 502/503/504 seen by the browser). */
  | "gateway"
  | "unknown";

/** Did the provider do (and possibly bill) the work? */
export type UpstreamOutcome = "not_started" | "unknown" | "completed_without_image";

export interface ProviderFailure {
  kind: FailureKind;
  outcome: UpstreamOutcome;
  /** HTTP status as reported by the provider (not the app's own status). */
  providerStatus?: number;
  /** How long the provider asked us to wait, when it said (ms). */
  retryAfterMs?: number;
  /** Safe to try again (same key) without asking the user: only when nothing can have been done or billed. */
  autoRetryable: boolean;
  /** Another provider may be tried in its place without asking: only when this one certainly did nothing. */
  fallbackAllowed: boolean;
  /** Requests sent for this picture before giving up (more than 1 only after 429s). */
  attempts?: number;
}

const NETWORK = /(ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|socket hang up|fetch failed|network|terminated)/i;
const TIMEOUT = /(deadline|timed? ?out|timeout|ETIMEDOUT|UND_ERR_(HEADERS|BODY)_TIMEOUT)/i;

/** Retry-After as milliseconds: seconds, or an HTTP date. */
export function parseRetryAfter(value: unknown, now = Date.now()): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value * 1000);
  if (typeof value !== "string" || !value.trim()) return undefined;
  const secs = Number(value.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/**
 * Classifies a thrown provider error. `sent`: whether the request had
 * already left us (an abort before sending is a plain cancellation).
 */
export function classifyProviderError(err: unknown, opts: { sent?: boolean } = {}): ProviderFailure {
  const e = (err ?? {}) as { status?: unknown; code?: unknown; name?: unknown; message?: unknown; retryAfter?: unknown; headers?: unknown; failure?: unknown };
  if (e.failure && typeof e.failure === "object" && typeof (e.failure as ProviderFailure).kind === "string") return e.failure as ProviderFailure;
  const status = typeof e.status === "number" ? e.status : undefined;
  const message = `${typeof e.message === "string" ? e.message : ""} ${typeof e.code === "string" ? e.code : ""}`;
  const headers = e.headers && typeof (e.headers as { get?: unknown }).get === "function" ? (e.headers as Headers) : null;
  const retryAfterMs = parseRetryAfter(e.retryAfter ?? headers?.get("retry-after"));
  const sent = opts.sent !== false;
  const base = { providerStatus: status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  if (e.name === "AbortError" && !TIMEOUT.test(message)) return { kind: "cancelled", outcome: sent ? "unknown" : "not_started", ...base, autoRetryable: false, fallbackAllowed: false };
  if (status === 429) return { kind: "rate_limited", outcome: "not_started", ...base, autoRetryable: true, fallbackAllowed: true };
  if (status === 504 || (status === undefined && TIMEOUT.test(message)) || /DEADLINE_EXCEEDED/.test(message)) return { kind: "provider_timeout", outcome: "unknown", ...base, autoRetryable: false, fallbackAllowed: false };
  if (status === 503) return { kind: "provider_unavailable", outcome: "not_started", ...base, autoRetryable: false, fallbackAllowed: true };
  if (status !== undefined && status >= 500) return { kind: "provider_error", outcome: "unknown", ...base, autoRetryable: false, fallbackAllowed: false };
  if (status !== undefined && status >= 400) return { kind: "refused", outcome: "not_started", ...base, autoRetryable: false, fallbackAllowed: true };
  if (NETWORK.test(message)) return { kind: "network", outcome: sent ? "unknown" : "not_started", ...base, autoRetryable: false, fallbackAllowed: !sent };
  if (/returned no picture|no image/i.test(message)) return { kind: "no_image", outcome: "completed_without_image", ...base, autoRetryable: false, fallbackAllowed: true };
  return { kind: "unknown", outcome: "unknown", ...base, autoRetryable: false, fallbackAllowed: false };
}

/**
 * What the browser saw from our own API (a status and the JSON body), for
 * the studio: a provider failure the server classified, else our gateway.
 */
export function classifyAppResponse(status: number | undefined, body: unknown): ProviderFailure {
  const b = (body ?? {}) as { failure?: unknown };
  if (b.failure && typeof b.failure === "object" && typeof (b.failure as ProviderFailure).kind === "string") return b.failure as ProviderFailure;
  if (status === undefined) return { kind: "network", outcome: "unknown", autoRetryable: false, fallbackAllowed: false };
  if (status === 502 || status === 503 || status === 504) return { kind: "gateway", outcome: "unknown", autoRetryable: false, fallbackAllowed: false };
  return { kind: "unknown", outcome: "unknown", autoRetryable: false, fallbackAllowed: false };
}

/** Plain words for a failure: no claim beyond what is known (never "out of money", never "not billed" unless refused). */
export function failureSummary(f: ProviderFailure): string {
  switch (f.kind) {
    case "rate_limited":
      return "The provider is at its request limit for now (capacity or quota, not your credit). Nothing was drawn.";
    case "provider_timeout":
      return "The provider didn't answer in time. It may still have drawn — and billed — the picture.";
    case "provider_unavailable":
      return "The provider isn't accepting work right now. Nothing was drawn.";
    case "provider_error":
      return "The provider had an error. Whether it did any work is unknown.";
    case "refused":
      return "The provider refused the request. Nothing was drawn.";
    case "no_image":
      return "The provider answered without a picture (often a safety refusal). The request may still be billed.";
    case "network":
      return "The connection dropped. Whether the picture was drawn is unknown.";
    case "cancelled":
      return "Stopped.";
    case "gateway":
      return "Our server didn't answer in time. The picture may still have been drawn.";
    default:
      return "The picture failed, and whether any work was done is unknown.";
  }
}

/** A thrown Error that carries its classification (and keeps the user-safe message). */
export function withFailure<E extends Error>(err: E, failure: ProviderFailure): E & { failure: ProviderFailure; status?: number } {
  return Object.assign(err, { failure, ...(failure.providerStatus !== undefined ? { status: failure.providerStatus } : {}) });
}
