// Pagewright 2.0, phase 1E.1 — generation reliability, from the live
// benchmark's real failures (Google 429 "Resource exhausted"; a Pro 4K 504
// "Deadline expired" after 183 s). Everything here is mocked: a fake Google
// client, a fake clock, a fake ledger. No network (the egress guard blocks it).
import { classifyAppResponse, classifyProviderError, failureSummary, parseRetryAfter } from "../../src/lib/providerFailure";
import { DEFAULT_PACING, PacingRefused, pacingFromEnv, ProviderPacer, type Clock } from "../../src/lib/providerPacing";
import { generateGoogleImage, RATE_LIMIT_WAITS_MS, REQUEST_BUDGET_MS, setGoogleImageTestDeps } from "../../src/services/googleImage";
import { pictureBookArtWithFallback, editPictureWithFallback } from "../../src/services/aiGenerator";
import { claimJob, claimRefusal, finishJob, jobDecision, maxRunningJobs, providerBilling, STALE_RUNNING_MS, storedFailure, type JobRow, type JobsDb } from "../../src/lib/imageJobs";
import { parseSession, serializeSession } from "../../src/utils/pictureBookSession";
let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

// ---- a fake clock: sleeping moves time on at once
function fakeClock(start = 1_000_000): Clock & { t: number; slept: number[] } {
  const c = { t: start, slept: [] as number[], now: () => c.t, sleep: async (ms: number) => { c.slept.push(ms); c.t += ms; } };
  return c;
}

// ---- 1. classification
const e429 = Object.assign(new Error("Resource exhausted. Please try again later."), { status: 429 });
const e504 = Object.assign(new Error("Deadline expired before operation could complete."), { status: 504 });
const c429 = classifyProviderError(e429);
ok(c429.kind === "rate_limited" && c429.outcome === "not_started" && c429.autoRetryable && c429.fallbackAllowed, "a provider 429 is a refusal before any work (not 'out of credit'): retry or fall back allowed");
ok(!/credit|money|funds/i.test(failureSummary(c429)) || /not your credit/i.test(failureSummary(c429)), "the 429 summary never says money ran out", failureSummary(c429));
const c504 = classifyProviderError(e504);
ok(c504.kind === "provider_timeout" && c504.outcome === "unknown" && !c504.autoRetryable && !c504.fallbackAllowed, "a provider 504 (the benchmark's F6) has an UNKNOWN outcome: no automatic retry, no fallback");
ok(classifyProviderError(Object.assign(new Error("x"), { status: 503 })).outcome === "not_started", "503 unavailable: nothing started");
ok(classifyProviderError(Object.assign(new Error("x"), { status: 500 })).outcome === "unknown", "500: outcome unknown");
ok(classifyProviderError(Object.assign(new Error("x"), { status: 403 })).kind === "refused", "403: refused");
ok(classifyProviderError(Object.assign(new Error("The operation was aborted due to timeout"), { name: "AbortError" })).kind === "provider_timeout", "our own client timeout is a timeout (outcome unknown), not a cancellation");
ok(classifyProviderError(Object.assign(new Error("aborted"), { name: "AbortError" })).kind === "cancelled", "a user abort is a cancellation");
ok(classifyProviderError(Object.assign(new Error("aborted"), { name: "AbortError" }), { sent: false }).outcome === "not_started", "an abort before sending: nothing started");
ok(classifyProviderError(new Error("fetch failed: ECONNRESET")).outcome === "unknown", "a dropped connection mid-flight: outcome unknown");
ok(classifyProviderError(new Error("Google (m) returned no picture (SAFETY).")).outcome === "completed_without_image", "an answer without a picture: completed without image (the prompt may be billed)");
ok(classifyAppResponse(502, { failure: c504 }).kind === "provider_timeout", "the app's 502 carries the provider's own classification (504 inside)");
ok(classifyAppResponse(504, {}).kind === "gateway" && classifyAppResponse(undefined, null).kind === "network", "the app's own gateway error and a lost connection are kept apart from the provider's");
ok(parseRetryAfter("7") === 7000 && parseRetryAfter(3) === 3000 && parseRetryAfter(new Date(Date.now() + 10_000).toUTCString())! > 8000 && parseRetryAfter("soon") === undefined, "Retry-After as seconds or a date");
ok(classifyProviderError(Object.assign(new Error("x"), { status: 429, retryAfter: "9" })).retryAfterMs === 9000, "a provider's Retry-After is kept");
ok(providerBilling(c429) === "not_expected" && providerBilling(c504) === "possible", "billing: not expected after a refusal, possible after a timeout (never 'reversed')");

// ---- 2. pacing
{
  const clock = fakeClock();
  const pacer = new ProviderPacer({ ...DEFAULT_PACING, flash: { maxConcurrent: 1, minIntervalMs: 1000, cooldownMs: 10_000, maxCooldownMs: 40_000, maxQueueWaitMs: 30_000 } }, clock);
  const a = await pacer.acquire("flash-m", "flash");
  ok(a.waitedMs === 0, "the first request starts at once");
  a.release();
  const b = await pacer.acquire("flash-m", "flash");
  ok(b.waitedMs >= 1000, "the next waits for the minimum interval", String(b.waitedMs));
  b.release();
  const cd = pacer.rateLimited("flash-m", "flash");
  ok(cd === 10_000 && pacer.waitFor("flash-m", "flash") >= 10_000, "a 429 opens a cool-down (no Retry-After: the configured back-off)");
  ok(pacer.rateLimited("flash-m", "flash") === 20_000 && pacer.rateLimited("flash-m", "flash") === 40_000 && pacer.rateLimited("flash-m", "flash") === 40_000, "consecutive 429s back off exponentially, capped");
  pacer.succeeded("flash-m");
  ok(pacer.snapshot("flash-m").streak === 0, "an answer ends the 429 streak");
  const refused = await pacer.acquire("flash-m", "flash").then(() => null, (e) => e);
  ok(refused instanceof PacingRefused && refused.reason === "cooldown", "a request that would wait past the queue limit is refused, not left hanging");
  const clock2 = fakeClock();
  const p2 = new ProviderPacer(DEFAULT_PACING, clock2);
  p2.rateLimited("m", "pro", 7000);
  ok(p2.waitFor("m", "pro") === 7000, "a provider Retry-After sets the cool-down");
  const one = await p2.acquire("m", "pro");
  const second = p2.acquire("m", "pro", { deadlineAt: clock2.now() + 2000 }).then(() => "got", (e) => (e instanceof PacingRefused ? e.reason : String(e)));
  ok((await second) === "busy", "Pro: one at a time per instance — a second waits, bounded by its deadline");
  one.release();
  const env = pacingFromEnv({ PW_PACE_FLASH_CONCURRENCY: "4", PW_PACE_PRO_MIN_INTERVAL_MS: "60000", PW_PACE_FLASH_MIN_INTERVAL_MS: "-5", PW_PACE_PRO_CONCURRENCY: "0" });
  ok(env.flash.maxConcurrent === 4 && env.pro.minIntervalMs === 60_000 && env.flash.minIntervalMs === DEFAULT_PACING.flash.minIntervalMs && env.pro.maxConcurrent === DEFAULT_PACING.pro.maxConcurrent, "limits are overridable without code changes; invalid values are ignored");
}

// ---- 3. the Google call: one SDK request per attempt, 429 only retried within budget, 504 never
process.env.GOOGLE_CLOUD_PROJECT = "test-project";
process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64 = Buffer.from("{}").toString("base64");
const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString("base64");
};
const answer = (w = 1024, h = 1024) => ({ candidates: [{ content: { parts: [{ inlineData: { data: png(w, h) } }] } }], usageMetadata: { candidatesTokenCount: 1290, promptTokenCount: 100 } });
type Params = { model: string; config: Record<string, unknown> };
function fakeGoogle(script: (n: number, p: Params) => unknown) {
  const calls: Params[] = [];
  return {
    calls,
    generate: async (p: Params) => {
      calls.push(p);
      const r = script(calls.length, p);
      if (r instanceof Error) throw r;
      return r as ReturnType<typeof answer>;
    },
  };
}
{
  const clock = fakeClock();
  const g = fakeGoogle((n) => (n === 1 ? Object.assign(new Error("Resource exhausted"), { status: 429 }) : answer()));
  const r = await generateGoogleImage({ prompt: "p", quality: "draft" }, { generate: g.generate as never, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now });
  ok(r.attempts === 2 && g.calls.length === 2, "a 429 is tried again once the cool-down passes (the provider did no work)");
  ok(clock.slept.some((ms) => ms >= RATE_LIMIT_WAITS_MS[0]), "…after waiting at least the back-off", JSON.stringify(clock.slept));
  ok(g.calls.every((c) => !("retryOptions" in ((c.config.httpOptions ?? {}) as object))), "the SDK gets no retryOptions: exactly one HTTP request per attempt (no hidden retries)");
}
{
  const clock = fakeClock();
  const g = fakeGoogle(() => Object.assign(new Error("Resource exhausted"), { status: 429 }));
  const err = await generateGoogleImage({ prompt: "p" }, { generate: g.generate as never, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now }).then(() => null, (e) => e);
  ok(err && err.failure?.kind === "rate_limited" && g.calls.length === RATE_LIMIT_WAITS_MS.length + 1, "429 after 429: bounded (initial + 2), then it gives up with the classification", String(g.calls.length));
  ok(/quota reached/.test(err?.message ?? "") && !/credit/i.test(err?.message ?? ""), "the message says quota/capacity, not credit", err?.message);
}
{
  const clock = fakeClock();
  const g = fakeGoogle(() => Object.assign(new Error("Deadline expired before operation could complete."), { status: 504 }));
  const err = await generateGoogleImage({ prompt: "p", quality: "print", size: "4K" }, { generate: g.generate as never, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now }).then(() => null, (e) => e);
  ok(g.calls.length === 1 && err?.failure?.kind === "provider_timeout" && err.failure.outcome === "unknown", "a Pro 4K 504 is NOT retried: one request, outcome unknown");
  ok((g.calls[0].config.httpOptions as { timeout: number }).timeout === 180_000 && (g.calls[0].config.imageConfig as { imageSize: string }).imageSize === "4K", "4K keeps its bounded 180 s deadline and size");
}
{
  // A 429 whose Retry-After wouldn't leave room for a whole new 4K attempt inside the budget: no retry.
  const clock = fakeClock();
  const g = fakeGoogle(() => Object.assign(new Error("Resource exhausted"), { status: 429, retryAfter: String(Math.round(REQUEST_BUDGET_MS / 1000)) }));
  await generateGoogleImage({ prompt: "p", quality: "print", size: "4K" }, { generate: g.generate as never, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now }).catch(() => null);
  ok(g.calls.length === 1, "a retry is only made if the wait plus a new attempt fit the request budget");
}
{
  const g = fakeGoogle(() => ({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }));
  const err = await generateGoogleImage({ prompt: "p" }, { generate: g.generate as never, pacer: new ProviderPacer(DEFAULT_PACING, fakeClock()) }).then(() => null, (e) => e);
  ok(err?.failure?.outcome === "completed_without_image" && g.calls.length === 1, "a safety refusal is not retried and keeps 'completed without image'");
}

// ---- 4. fallback: never after an unknown outcome
const openAiCalls: string[] = [];
globalThis.fetch = (async (url: string) => {
  openAiCalls.push(String(url));
  const bytes = Buffer.from(png(1024, 1024), "base64");
  return new Response(JSON.stringify({ data: [{ b64_json: bytes.toString("base64") }] }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
process.env.OPENAI_API_KEY = "sk-test-real";
{
  const clock = fakeClock();
  setGoogleImageTestDeps({ generate: async () => { throw Object.assign(new Error("Deadline expired before operation could complete."), { status: 504 }); }, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now });
  openAiCalls.length = 0;
  const err = await pictureBookArtWithFallback("x", [], { googleReady: true, ratio: "1:1", quality: "print" }).then(() => null, (e) => e);
  ok(err?.failure?.kind === "provider_timeout" && openAiCalls.length === 0, "after a Google timeout the picture is NOT silently redrawn by OpenAI (a second possibly billed picture)");
  const err2 = await editPictureWithFallback({ data: Buffer.from("x"), mimeType: "image/png" }, "x", { googleReady: true, style: "color", ratio: "1:1", quality: "print" }).then(() => null, (e) => e);
  ok(err2?.failure?.outcome === "unknown" && openAiCalls.length === 0, "the same for a change in words");
}
{
  const clock = fakeClock();
  setGoogleImageTestDeps({ generate: async () => { throw Object.assign(new Error("Permission denied"), { status: 403 }); }, pacer: new ProviderPacer(DEFAULT_PACING, clock), sleep: clock.sleep, now: clock.now });
  openAiCalls.length = 0;
  const r = await pictureBookArtWithFallback("x", [], { googleReady: true, ratio: "1:1", quality: "draft" }).then((x) => x, () => null);
  ok(r?.provider === "openai" && openAiCalls.length === 1, "after a definite refusal (403) another provider still takes over, as before");
}
setGoogleImageTestDeps({});
{
  // A broken Google configuration fails before anything is sent: the fallback still works.
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64 = "%%%not-base64%%%";
  openAiCalls.length = 0;
  const r = await pictureBookArtWithFallback("x", [], { googleReady: true, ratio: "1:1", quality: "draft" }).then((x) => x, (e) => e);
  ok((r as { provider?: string }).provider === "openai", "a Google configuration error (nothing sent) still falls back", String((r as Error).message ?? ""));
}

// ---- 5. the ledger: unknown outcomes need the user's say-so
const now = Date.now();
const failedRow = (failure?: object): JobRow => ({ status: "failed", result: { error: "x", ...(failure ? { failure } : {}) }, updated_at: new Date(now - 1000).toISOString() });
ok(jobDecision(failedRow(c504), now).action === "authorize", "a failed job whose outcome is unknown (504) is not drawn again by itself");
ok(jobDecision(failedRow(c504), now, undefined, { retryAuthorized: true }).action === "run", "…only when the user explicitly authorizes it");
ok(jobDecision(failedRow(c429), now).action === "run", "a refused job (429) may be drawn again (nothing was done)");
ok(jobDecision(failedRow(), now).action === "run", "an older failed row without a classification behaves as before");
const stale: JobRow = { status: "running", result: null, updated_at: new Date(now - STALE_RUNNING_MS - 1000).toISOString() };
ok(jobDecision(stale, now).action === "authorize" && jobDecision(stale, now, undefined, { retryAuthorized: true }).action === "run", "a job that never reported back (stale) needs authorization too");
ok(jobDecision({ status: "running", result: null, updated_at: new Date(now).toISOString() }, now).action === "busy", "a live running job is still 'busy' (no double draw)");
ok(storedFailure({ error: "x", failure: c504 })?.kind === "provider_timeout" && storedFailure({ error: "x" }) === null, "the stored classification is read back");
const r428 = claimRefusal({ action: "authorize", reason: "unknown_outcome", failure: c504 });
ok(r428?.status === 428 && r428.extra.authorize === true && /second charge/.test(r428.error), "the route answers 428 with an explanation of the possible second charge");
const rBusy = claimRefusal({ action: "user_busy", running: 3 });
ok(rBusy?.status === 429 && rBusy.extra.userBusy === true && rBusy.headers?.["Retry-After"] === "15" && !/credit/i.test(rBusy.error), "the per-user limit answers 429 'busy' with Retry-After — never 'out of credits'");
ok(maxRunningJobs({}) === 3 && maxRunningJobs({ PW_MAX_RUNNING_JOBS: "5" }) === 5 && maxRunningJobs({ PW_MAX_RUNNING_JOBS: "0" }) === 3, "the per-user limit is provisional and overridable");

// A fake ledger table (one user, as RLS would show it) for claimJob's durable per-user limit and races.
function fakeLedger(rows: Record<string, JobRow & { job_key?: string }>) {
  const db = {
    rows,
    from() {
      let filters: [string, unknown][] = [];
      let mode: "select" | "update" = "select";
      let patch: Record<string, unknown> = {};
      const q = {
        select() { return q; },
        eq(c: string, v: unknown) { filters.push([c, v]); return q; },
        in(c: string, v: unknown[]) { filters.push([c, { in: v }]); return q; },
        maybeSingle: async () => { const k = filters.find(([c]) => c === "job_key")?.[1] as string; return { data: rows[k] ?? null, error: null }; },
        insert: async (row: Record<string, unknown>) => { const k = row.job_key as string; if (rows[k]) return { error: { message: "duplicate key", code: "23505" } }; rows[k] = row as unknown as JobRow; return { error: null }; },
        update(p: Record<string, unknown>) { mode = "update"; patch = p; return q; },
        then(resolve: (v: unknown) => void) {
          const match = (k: string, r: JobRow) => filters.every(([c, v]) => (c === "job_key" ? k === v : c === "status" ? (typeof v === "object" ? (v as { in: unknown[] }).in.includes(r.status) : r.status === v) : c === "updated_at" ? r.updated_at === v : true));
          const hits = Object.entries(rows).filter(([k, r]) => match(k, r));
          if (mode === "update") for (const [k] of hits) rows[k] = { ...rows[k], ...patch } as JobRow;
          filters = [];
          resolve({ data: hits.map(([k, r]) => ({ job_key: k, updated_at: r.updated_at })), error: null });
        },
      };
      return q;
    },
  };
  return db as unknown as JobsDb & { rows: typeof rows };
}
{
  const t = new Date().toISOString();
  const db = fakeLedger({ a: { status: "running", result: null, updated_at: t }, b: { status: "running", result: null, updated_at: t }, c: { status: "running", result: null, updated_at: t } });
  const claim = await claimJob(db, "s:page:p1:0", "h");
  ok(claim.action === "user_busy", "a fourth picture while three of the user's run is refused — durable: counted from the shared ledger, not one process", claim.action);
  db.rows.c = { ...db.rows.c, status: "done", result: null };
  const claim2 = await claimJob(db, "s:page:p1:0", "h");
  ok(claim2.action === "run" && db.rows["s:page:p1:0"]?.status === "running", "with a slot free it is claimed (and recorded running)");
  const twin = await claimJob(db, "s:page:p1:0", "h");
  ok(twin.action === "busy", "a concurrent second request with the same key is 'busy': one picture, one charge");
  await finishJob(db, "s:page:p1:0", { failed: "Deadline expired", failure: c504 });
  const again = await claimJob(db, "s:page:p1:0", "h");
  ok(again.action === "authorize", "after a recorded 504 the same key needs the user's authorization", again.action);
  const authorized = await claimJob(db, "s:page:p1:0", "h", { retryAuthorized: true });
  ok(authorized.action === "run", "…and is taken over once they give it");
}

// ---- 6. the studio session keeps the outcome across a resume
{
  const base = parseSession({ v: 1, step: "drafts", setup: {}, plan: null, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} })!;
  const st = parseSession(JSON.parse(JSON.stringify(serializeSession({ ...base, jobs: { "final:2": { status: "failed", error: "Deadline expired", outcome: "unknown", authorize: true }, "draft:1": { status: "running" }, "draft:3": { status: "failed", outcome: "bogus" as never, authorize: "yes" as never } } }))))!;
  ok(st.jobs["final:2"]?.authorize === true && st.jobs["final:2"]?.outcome === "unknown", "a final with an unknown outcome is still marked after closing and resuming the studio");
  ok(st.jobs["draft:1"]?.status === "queued", "a picture running when the studio closed comes back queued (its key decides on the server)");
  ok(st.jobs["draft:3"]?.outcome === undefined && st.jobs["draft:3"]?.authorize === undefined, "malformed failure fields are dropped");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
