// Server-side AI credit checks for the AI API routes (Node only — uses the
// cookie-aware Supabase client). The limit is enforced here, before any
// provider is called, so it can't be skipped from the browser.

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { takeRate } from "@/lib/rateLimit";

export type CreditKind = "ai_image" | "ai_photo";

export type CreditGrant =
  | { ok: true; used: number | null; limit: number | null; /** The reservation's usage_events id (null before the migration) — record_ai_spend ties picture costs to it. */ eventId: number | null; refund: (units?: number) => Promise<void> }
  | { ok: false; status: 401 | 429; error: string; used?: number; limit?: number | null };

/** "function … does not exist" — the usage migration hasn't been run; see below. */
function isMissingFunction(message: string): boolean {
  return /consume_ai_credit|refund_ai_credit/.test(message) && /(does not exist|Could not find|schema cache)/i.test(message);
}

/**
 * Reserves `units` credits for the signed-in user. Returns a refund() for
 * credits that end up not producing an image. Until the usage migration
 * (sql/05_usage_and_templates.sql) has been run there's no limit to check: that case is
 * allowed through and logged, so AI keeps working on a fresh project.
 */
export async function reserveCredits(kind: CreditKind, units: number): Promise<CreditGrant> {
  return reserveCreditsWith((await createServerSupabaseClient()) as unknown as CreditsClient, kind, units);
}

/** The few calls credits need: who is signed in, and the credit functions (sql/05, sql/09). */
export interface CreditsClient {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null } }> };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

/** reserveCredits with a given client (the route's cookie client; a test database in tests). */
export async function reserveCreditsWith(supabase: CreditsClient, kind: CreditKind, units: number): Promise<CreditGrant> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, status: 401, error: "Sign in to use AI features." };
  // Bursts are stopped before the monthly limit is even looked at (see rateLimit.ts).
  if (!takeRate("aiImage", `u:${auth.user.id}`).ok) return { ok: false, status: 429, error: "Too many requests — wait a moment and try again." };

  const { data, error } = await supabase.rpc("consume_ai_credit", { credit_kind: kind, credit_units: units });
  if (error) {
    if (isMissingFunction(error.message)) {
      console.warn("[aiCredits] usage migration not run — AI limits are not being enforced.");
      return { ok: true, used: null, limit: null, eventId: null, refund: async () => {} };
    }
    throw new Error(error.message);
  }
  const result = data as { allowed: boolean; used: number; limit: number | null; event_id?: number };
  if (!result.allowed) {
    return { ok: false, status: 429, error: `Monthly AI limit reached (${result.used} of ${result.limit} used). It resets on the 1st.`, used: result.used, limit: result.limit };
  }
  return {
    ok: true,
    used: result.used,
    limit: result.limit,
    eventId: result.event_id ?? null,
    refund: async (refundUnits?: number) => {
      if (!result.event_id || refundUnits === 0) return;
      const { error: refundError } = await supabase.rpc("refund_ai_credit", { credit_event: result.event_id, refund_units: refundUnits ?? null });
      if (refundError) console.error("[aiCredits] refund failed:", refundError.message);
    },
  };
}
