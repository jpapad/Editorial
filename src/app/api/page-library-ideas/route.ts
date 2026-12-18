// Subject ideas for the ready-made page library (services/pageLibrary.ts).
// Supervisors only — they're the ones filling the library on /studio/admin.
// One text call (Gemini first, see textAi.ts), no AI credits.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { libraryIdeasWithAi, NoTextProviderError } from "@/services/textAi";
import { LIBRARY_IDEAS_MAX } from "@/services/pageLibrary";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const category = typeof body.category === "string" ? body.category.trim().slice(0, 80) : "";
  if (!category) return NextResponse.json({ error: "Choose a category first." }, { status: 400 });
  const count = Math.max(1, Math.min(LIBRARY_IDEAS_MAX, Number(body.count) || 12));
  const avoid = Array.isArray(body.avoid) ? body.avoid.filter((s): s is string => typeof s === "string").slice(0, 200) : [];

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to use AI features." }, { status: 401 });
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) return NextResponse.json({ error: "Supervisors only." }, { status: 403 });
  const rate = takeRate("aiText", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);

  try {
    return NextResponse.json({ subjects: await libraryIdeasWithAi(category, count, avoid) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not get ideas";
    return NextResponse.json({ error: message }, { status: err instanceof NoTextProviderError || /is not set/.test(message) ? 503 : 502 });
  }
}
