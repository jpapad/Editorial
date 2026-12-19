// Pacing image requests to a provider (Pagewright 2.0, phase 1E.1). The live
// benchmark hit Google's 429 after seven Flash requests about 8.5 s apart,
// and ran clean at one request a minute — one observation, not a safe
// interval: quotas differ by project, model and region, and change. So the
// numbers here are provisional defaults, each one overridable without a
// code change (PW_PACE_* variables, read once), and the pacer adapts: a 429
// opens a cool-down (the provider's Retry-After when it gives one, else an
// exponential back-off) during which no new request to that model starts.
//
// SCOPE — process-local. Each server instance keeps its own pacer, so on a
// host with several instances the real rate is a small multiple of these
// limits. The per-user cap on concurrently running jobs (imageJobs.ts,
// read from the shared ledger) is the durable part; a project-wide shared
// scheduler (a queue or a Postgres-backed token bucket) needs new
// infrastructure and is proposed for a later, approved phase
// (docs/pagewright-2/phase-1e-plan.md §3).

export type ModelClass = "flash" | "pro";

export interface PacingRule {
  /** Requests to this model in flight at once (per instance). */
  maxConcurrent: number;
  /** At least this long between the starts of two requests (per instance). */
  minIntervalMs: number;
  /** The first cool-down after a 429 without Retry-After; doubled on each 429 in a row. */
  cooldownMs: number;
  /** The longest a cool-down grows. */
  maxCooldownMs: number;
  /** A request that would wait longer than this for its turn is refused instead (the caller says "try later"). */
  maxQueueWaitMs: number;
}

/** Provisional, conservative defaults (see the scope note above). */
export const DEFAULT_PACING: Record<ModelClass, PacingRule> = {
  flash: { maxConcurrent: 2, minIntervalMs: 1_500, cooldownMs: 15_000, maxCooldownMs: 120_000, maxQueueWaitMs: 45_000 },
  pro: { maxConcurrent: 1, minIntervalMs: 3_000, cooldownMs: 30_000, maxCooldownMs: 180_000, maxQueueWaitMs: 60_000 },
};

const ENV_KEYS: Record<keyof PacingRule, string> = { maxConcurrent: "CONCURRENCY", minIntervalMs: "MIN_INTERVAL_MS", cooldownMs: "COOLDOWN_MS", maxCooldownMs: "MAX_COOLDOWN_MS", maxQueueWaitMs: "MAX_WAIT_MS" };

/** The rules with any PW_PACE_<FLASH|PRO>_<KEY> overrides applied (whole numbers ≥ 0; concurrency ≥ 1). */
export function pacingFromEnv(env: Record<string, string | undefined> = process.env): Record<ModelClass, PacingRule> {
  const out = { flash: { ...DEFAULT_PACING.flash }, pro: { ...DEFAULT_PACING.pro } };
  for (const cls of ["flash", "pro"] as const)
    for (const [field, suffix] of Object.entries(ENV_KEYS) as [keyof PacingRule, string][]) {
      const raw = env[`PW_PACE_${cls.toUpperCase()}_${suffix}`];
      const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
      if (Number.isInteger(n) && n >= (field === "maxConcurrent" ? 1 : 0) && n <= 3_600_000) out[cls][field] = n;
    }
  return out;
}

export class PacingRefused extends Error {
  /** How long until a request could start, ms. */
  constructor(readonly waitMs: number, readonly reason: "cooldown" | "busy") {
    super(reason === "cooldown" ? "The image provider asked us to slow down — try again shortly." : "Too many pictures are being drawn at once — try again shortly.");
    this.name = "PacingRefused";
  }
}

interface ModelState {
  inFlight: number;
  lastStart: number;
  cooldownUntil: number;
  streak: number;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/**
 * One pacer per process. `acquire` waits for a turn (bounded) and hands
 * back a release; `rateLimited` records a provider 429.
 */
export class ProviderPacer {
  private readonly state = new Map<string, ModelState>();
  constructor(private readonly rules: Record<ModelClass, PacingRule> = pacingFromEnv(), private readonly clock: Clock = realClock) {}

  private s(model: string): ModelState {
    let st = this.state.get(model);
    if (!st) this.state.set(model, (st = { inFlight: 0, lastStart: -Infinity, cooldownUntil: 0, streak: 0 }));
    return st;
  }

  /** How long until `model` could start a request now (0: at once). */
  waitFor(model: string, cls: ModelClass): number {
    const st = this.s(model);
    const r = this.rules[cls];
    const now = this.clock.now();
    return Math.max(0, st.cooldownUntil - now, st.lastStart + r.minIntervalMs - now);
  }

  /**
   * Waits for a turn: no cool-down, under the concurrency limit, and the
   * minimum interval since the last start. Refuses (PacingRefused) rather
   * than wait past `maxQueueWaitMs` or `deadlineAt`.
   */
  async acquire(model: string, cls: ModelClass, opts: { deadlineAt?: number } = {}): Promise<{ release: () => void; waitedMs: number }> {
    const r = this.rules[cls];
    const st = this.s(model);
    const start = this.clock.now();
    const limit = Math.min(start + r.maxQueueWaitMs, opts.deadlineAt ?? Infinity);
    for (;;) {
      const now = this.clock.now();
      const wait = this.waitFor(model, cls);
      if (wait === 0 && st.inFlight < r.maxConcurrent) {
        st.inFlight++;
        st.lastStart = now;
        let released = false;
        return {
          waitedMs: now - start,
          release: () => {
            if (released) return;
            released = true;
            st.inFlight = Math.max(0, st.inFlight - 1);
          },
        };
      }
      const step = wait > 0 ? wait : 250;
      if (now + step > limit) throw new PacingRefused(Math.max(step, 1), st.cooldownUntil > now ? "cooldown" : "busy");
      await this.clock.sleep(step);
    }
  }

  /** A provider 429: no new request to this model until the cool-down ends. Returns the cool-down, ms. */
  rateLimited(model: string, cls: ModelClass, retryAfterMs?: number): number {
    const st = this.s(model);
    const r = this.rules[cls];
    st.streak++;
    const backoff = Math.min(r.maxCooldownMs, r.cooldownMs * 2 ** (st.streak - 1));
    const ms = retryAfterMs !== undefined ? Math.min(r.maxCooldownMs, Math.max(retryAfterMs, 1_000)) : backoff;
    st.cooldownUntil = Math.max(st.cooldownUntil, this.clock.now() + ms);
    return ms;
  }

  /** A request that got an answer: the 429 streak ends. */
  succeeded(model: string) {
    this.s(model).streak = 0;
  }

  /** For tests and diagnostics. */
  snapshot(model: string): Readonly<ModelState> {
    return { ...this.s(model) };
  }
}

let shared: ProviderPacer | null = null;
/** The process's pacer (created on first use, with the environment's overrides). */
export function providerPacer(): ProviderPacer {
  return (shared ??= new ProviderPacer());
}
/** Test hook. */
export function resetProviderPacer(p: ProviderPacer | null = null) {
  shared = p;
}
