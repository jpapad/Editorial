// POST /api/quality-review — the quality review of one stored picture
// (Pagewright 2.0, phase 1E; lib/qualityReviewRun.ts). No AI and no cost:
// measured from the picture's own bytes. Signed-in owner only.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { runQualityReview } from "@/lib/qualityReviewRun";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to review pictures." }, { status: 401 });
  const rate = takeRate("aiCheck", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);
  const { status, body: answer } = await runQualityReview(body, { userId: auth.user.id, supabase });
  return NextResponse.json(answer, { status });
}
