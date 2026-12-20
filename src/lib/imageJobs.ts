// The picture-job ledger (sql/17 → ai_image_jobs): each picture the studio
// asks for carries a job key — "<session>:<kind>:<target>:<attempt>". A
// key that already finished returns its stored result without a new
// charge, so a retry after a dropped connection, a resume after closing
// the studio, or "draw the rest" after a cancel never pays twice for the
// same picture. A deliberate redraw bumps the attempt: a new key, a new
// picture. Node only (AI routes); the decision itself is pure and tested.

import { createHash } from "node:crypto";
import { parseImageMeta, type ImageMeta } from "@/lib/imageAsset";
import type { ProviderFailure } from "@/lib/providerFailure";

/** A running job older than this is taken to have died (a function's own limit is 300 s). */
export const STALE_RUNNING_MS = 5 * 60 * 1000;
/**
 * Pictures one user may have drawing at once, across every server instance
 * (read from the shared ledger, so it holds where a process-local limit
 * can't). Provisional; PW_MAX_RUNNING_JOBS overrides it.
 */
export const MAX_RUNNING_JOBS = 3;
export function maxRunningJobs(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.PW_MAX_RUNNING_JOBS);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : MAX_RUNNING_JOBS;
}

const KEY = /^[A-Za-z0-9_-]{1,64}:(sheet|page|final|edit):[A-Za-z0-9_-]{1,40}:\d{1,4}$/;

/**
 * A fingerprint of what a request asks for (its prompt, settings and the ids
 * of the pictures sent along). A key that finished for one request is never
 * handed back for a different one: that is a conflict, not a replay.
 */
export function requestHash(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

export function validJobKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
}

export interface JobResult {
  asset: { id: string; url: string; private: boolean };
  meta: ImageMeta;
}

export interface JobRow {
  status: "running" | "done" | "failed";
  result: unknown;
  updated_at: string;
  /** requestHash() of the request that made it (null on rows from before it was kept). */
  request_hash?: string | null;
}

export type JobDecision =
  | { action: "replay"; result: JobResult }
  | { action: "busy" }
  | { action: "conflict" }
  | { action: "run"; existing: boolean }
  /** The last attempt's outcome is unknown (the provider may have drawn and billed it): only the user may ask again. */
  | { action: "authorize"; reason: "unknown_outcome" | "stale_running"; failure?: ProviderFailure };

/** The classification a failed row keeps (absent on rows from before phase 1E). */
export function storedFailure(result: unknown): ProviderFailure | null {
  const f = result && typeof result === "object" ? (result as { failure?: unknown }).failure : null;
  return f && typeof f === "object" && typeof (f as ProviderFailure).kind === "string" && typeof (f as ProviderFailure).outcome === "string" ? (f as ProviderFailure) : null;
}

/**
 * What to do with a request whose key is already in the ledger (or not).
 * `retryAuthorized`: the user explicitly asked to draw again a picture whose
 * last attempt has an unknown outcome — knowing it may be billed twice.
 */
export function jobDecision(row: JobRow | null, now: number = Date.now(), hash?: string, opts: { retryAuthorized?: boolean } = {}): JobDecision {
  if (!row) return { action: "run", existing: false };
  // The same key, asked for something else: never hand back (or overwrite) another request's picture.
  // (A failed key can be taken over by a changed request: nothing of the old one is kept.)
  if (hash && row.request_hash && row.request_hash !== hash && row.status !== "failed") return { action: "conflict" };
  if (row.status === "done") {
    const result = parseJobResult(row.result);
    // A stored result that doesn't parse is drawn again rather than handed back broken.
    return result ? { action: "replay", result } : { action: "run", existing: true };
  }
  if (row.status === "running" && now - Date.parse(row.updated_at) < STALE_RUNNING_MS) return { action: "busy" };
  // A run that never reported back (its process died) or a failure whose outcome is unknown
  // (a timeout, a dropped connection): never drawn again without the user's say-so.
  if (row.status === "running" && !opts.retryAuthorized) return { action: "authorize", reason: "stale_running" };
  const failure = row.status === "failed" ? storedFailure(row.result) : null;
  if (failure && failure.outcome === "unknown" && !opts.retryAuthorized) return { action: "authorize", reason: "unknown_outcome", failure };
  return { action: "run", existing: true };
}

export function parseJobResult(raw: unknown): JobResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { asset?: Record<string, unknown>; meta?: unknown };
  const meta = parseImageMeta(r.meta);
  const a = r.asset;
  if (!meta || !a || typeof a.id !== "string" || typeof a.url !== "string" || a.id === "inline") return null;
  return { asset: { id: a.id, url: a.url, private: a.private === true }, meta };
}

// ---- I/O (the cookie client: RLS keeps each user to their own rows)

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string } | null }>;
interface Query<T> extends Result<T> {
  eq(column: string, value: unknown): Query<T>;
  in(column: string, values: unknown[]): Query<T>;
  select(columns: string): Result<unknown[]>;
  maybeSingle(): Result<T>;
}
export interface JobsDb {
  from(table: "ai_image_jobs"): {
    select(columns: string): Query<JobRow>;
    insert(row: Record<string, unknown>): Result<unknown>;
    update(row: Record<string, unknown>): Query<unknown>;
  };
}

const missing = (message: string) => /ai_image_jobs/.test(message) && /(does not exist|schema cache|Could not find)/i.test(message);

/**
 * Claims a key for this request. `ledger: false` — the table isn't there
 * yet (sql/17 not run): the picture is drawn as before, without protection.
 */
export async function claimJob(db: JobsDb, key: string, hash?: string, opts: { retryAuthorized?: boolean; maxRunning?: number } = {}): Promise<(JobDecision | { action: "user_busy"; running: number }) & { ledger: boolean }> {
  const { data, error } = await db.from("ai_image_jobs").select("status, result, updated_at, request_hash").eq("job_key", key).maybeSingle();
  if (error) {
    if (!missing(error.message)) console.error("[imageJobs] lookup failed:", error.message);
    return { action: "run", existing: false, ledger: false };
  }
  const decision = jobDecision(data, Date.now(), hash, opts);
  if (decision.action !== "run") return { ...decision, ledger: true };
  // The user's own pictures in flight, from the shared ledger (every instance sees the same rows).
  const limit = opts.maxRunning ?? maxRunningJobs();
  const since = new Date(Date.now() - STALE_RUNNING_MS).toISOString();
  const { data: running } = await (db.from("ai_image_jobs").select("job_key, updated_at") as unknown as Query<{ job_key: string; updated_at: string }[]>).eq("status", "running");
  const active = (Array.isArray(running) ? running : []).filter((r) => r.job_key !== key && r.updated_at >= since).length;
  if (active >= limit) return { action: "user_busy", running: active, ledger: true };
  const now = new Date().toISOString();
  if (!decision.existing) {
    const { error: insertError } = await db.from("ai_image_jobs").insert({ job_key: key, status: "running", updated_at: now, request_hash: hash ?? null });
    // Someone else (a double click, a retry) claimed it a moment ago: the primary key lets only one in.
    if (insertError) return /duplicate|23505/i.test(`${insertError.message} ${insertError.code ?? ""}`) ? { action: "busy", ledger: true } : { action: "run", existing: false, ledger: false };
    return { ...decision, ledger: true };
  }
  // A failed or stale job: taken over only if nobody changed it since we read it
  // (compare-and-set on updated_at), so two retries racing can't both draw.
  const { data: taken, error: updateError } = await db
    .from("ai_image_jobs")
    .update({ status: "running", result: null, updated_at: now, request_hash: hash ?? null })
    .eq("job_key", key)
    .eq("updated_at", data!.updated_at)
    .in("status", ["failed", "running"])
    .select("job_key");
  if (updateError) return { action: "run", existing: true, ledger: false };
  return (taken?.length ?? 0) > 0 ? { ...decision, ledger: true } : { action: "busy", ledger: true };
}

export async function finishJob(db: JobsDb, key: string, outcome: { result: JobResult } | { failed: string; failure?: ProviderFailure }): Promise<void> {
  const row = "result" in outcome ? { status: "done", result: outcome.result } : { status: "failed", result: { error: outcome.failed.slice(0, 300), ...(outcome.failure ? { failure: outcome.failure, failedAt: new Date().toISOString() } : {}) } };
  const { error } = await db.from("ai_image_jobs").update({ ...row, updated_at: new Date().toISOString() }).eq("job_key", key);
  if (error && !missing(error.message)) console.error("[imageJobs] couldn't record a job:", error.message);
}

/**
 * The answer for a claim that doesn't draw (phase 1E.1): still drawing
 * (409), another request's key (412), the user's own pictures already in
 * flight (429, retry shortly — nothing charged), or an attempt whose outcome
 * is unknown and needs the user's explicit "draw again" (428). Null: draw.
 */
export function claimRefusal(claim: { action: string; reason?: string; failure?: ProviderFailure; running?: number }): { error: string; status: number; extra: Record<string, unknown>; headers?: Record<string, string> } | null {
  switch (claim.action) {
    case "busy":
      return { error: "This picture is still being drawn — try again in a moment.", status: 409, extra: { busy: true } };
    case "conflict":
      return { error: "This job key was already used for a different picture — use Redraw for a new one.", status: 412, extra: { conflict: true } };
    case "user_busy":
      return { error: "Several of your pictures are already being drawn — this one will start when one finishes.", status: 429, extra: { userBusy: true, running: claim.running }, headers: { "Retry-After": "15" } };
    case "authorize":
      return {
        error:
          claim.reason === "stale_running"
            ? "The last attempt at this picture never reported back. The provider may have drawn — and billed — it. Draw it again only if you accept a possible second charge."
            : "The last attempt at this picture timed out or lost its connection. The provider may have drawn — and billed — it. Draw it again only if you accept a possible second charge.",
        status: 428,
        extra: { authorize: true, reason: claim.reason, ...(claim.failure ? { failure: claim.failure } : {}) },
      };
    default:
      return null;
  }
}

/** Whether a failed request may still be billed by the provider — never "refunded" there just because our credit was. */
export function providerBilling(failure: ProviderFailure): "not_expected" | "possible" {
  return failure.outcome === "not_started" ? "not_expected" : "possible";
}
