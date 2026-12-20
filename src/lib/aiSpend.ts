// The Google credit counter, server side (sql/13_ai_spend.sql and
// 14_ai_text_spend.sql): may the AI routes still use Google, and recording
// what each picture and each Gemini text request cost. All of it goes
// through the signed-in user's cookie client — no service-role key needed.
// Node only (AI API routes).

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { GoogleSpend } from "@/lib/googleCost";

const missing = (message: string) => /(ai_credit_ok|record_ai_spend|record_ai_text_spend)/.test(message) && /(does not exist|Could not find|schema cache)/i.test(message);

/**
 * True while the Google credit has money and days left. Before the
 * migration runs (or if the check itself fails) Google stays on: a broken
 * counter shouldn't switch pictures off.
 */
export async function googleCreditsOk(): Promise<boolean> {
  return googleCreditsOkWith((await createServerSupabaseClient()) as unknown as SpendClient);
}

/** The credit functions' client (the route's cookie client; a test database in tests). */
export interface SpendClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export async function googleCreditsOkWith(supabase: SpendClient): Promise<boolean> {
  const { data, error } = await supabase.rpc("ai_credit_ok", { credit_provider: "google" });
  if (error) {
    if (!missing(error.message)) console.error("[aiSpend] credit check failed:", error.message);
    return true;
  }
  return data !== false;
}

/** Adds one picture's cost to the counter, against the route's credit reservation. Never throws. */
export async function recordGoogleSpend(eventId: number | null, spend: GoogleSpend | undefined): Promise<void> {
  if (!eventId || !spend) return;
  try {
    await recordGoogleSpendWith((await createServerSupabaseClient()) as unknown as SpendClient, eventId, spend);
  } catch (err) {
    console.error("[aiSpend] couldn't record a picture's cost:", err instanceof Error ? err.message : err);
  }
}

export async function recordGoogleSpendWith(supabase: SpendClient, eventId: number | null, spend: GoogleSpend | undefined): Promise<void> {
  if (!eventId || !spend) return;
  try {
    const { error } = await supabase.rpc("record_ai_spend", { credit_event: eventId, spend_model: spend.model, in_tokens: spend.inputTokens, out_tokens: spend.outputTokens, spend_usd: spend.costUsd });
    if (error && !missing(error.message)) console.error("[aiSpend] couldn't record a picture's cost:", error.message);
  } catch (err) {
    console.error("[aiSpend] couldn't record a picture's cost:", err instanceof Error ? err.message : err);
  }
}

/** Adds one Gemini text request's cost to the counter (sql/14_ai_text_spend.sql). Never throws. */
export async function recordGoogleTextSpend(spend: GoogleSpend): Promise<void> {
  try {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.rpc("record_ai_text_spend", { spend_model: spend.model, in_tokens: spend.inputTokens, out_tokens: spend.outputTokens, spend_usd: spend.costUsd });
    if (error && !missing(error.message)) console.error("[aiSpend] couldn't record a text request's cost:", error.message);
  } catch (err) {
    // No request context (scripts/tests) or no Supabase config: nothing to record into.
    console.warn("[aiSpend] text cost not recorded:", err instanceof Error ? err.message : err);
  }
}
