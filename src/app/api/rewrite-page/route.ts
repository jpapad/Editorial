// The writing helper: one picture-book page's words rewritten — simpler,
// funnier, in rhyme, shorter, with the refrain, or just corrected.
// Signed-in only, no AI credits (a small text call).

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { NoTextProviderError, rewriteWithAi } from "@/services/textAi";
import { isStoryLanguage } from "@/services/storyBook";
import { MAX_PAGE_TEXT, REWRITE_ACTIONS, type RewriteAction } from "@/services/pictureBook";
import { ageValue } from "@/lib/imageInput";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_PAGE_TEXT) : "";
  if (!text) return NextResponse.json({ error: "There's no text to change." }, { status: 400 });
  if (!(REWRITE_ACTIONS as readonly unknown[]).includes(body.action)) return NextResponse.json({ error: "Unknown change." }, { status: 400 });

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to use AI features." }, { status: 401 });
  const rate = takeRate("aiText", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);

  try {
    const result = await rewriteWithAi({
      text,
      action: body.action as RewriteAction,
      lang: isStoryLanguage(body.lang) ? body.lang : "el",
      age: ageValue(body.age),
      refrain: typeof body.refrain === "string" ? body.refrain.slice(0, 120) : undefined,
      context: typeof body.context === "string" ? body.context.slice(0, 1200) : undefined,
    });
    return NextResponse.json({ text: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "The rewrite failed";
    return NextResponse.json({ error: message }, { status: err instanceof NoTextProviderError ? 503 : 502 });
  }
}
