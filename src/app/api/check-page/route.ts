// The AI quality look at one picture (services/pageCheck.ts): Gemini Flash
// lists clear problems — gray shading, text, a subject cut off, drawing
// mistakes… No AI credits (it costs ~$0.004 of the Google credit, recorded
// on the counter). Signed-in only; 503 when Google isn't usable, so the
// browser simply carries on without the check.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { googleImageConfigured } from "@/services/googleImage";
import { googleCreditsOk, recordGoogleTextSpend } from "@/lib/aiSpend";
import { ageValue, imageFromDataUrl } from "@/lib/imageInput";
import { checkPagePicture } from "@/services/pageCheck";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const image = imageFromDataUrl(body.image);
  if (!image) return NextResponse.json({ error: "image must be a PNG, JPEG or WebP data URL under 4 MB" }, { status: 400 });

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to use AI features." }, { status: 401 });
  const rate = takeRate("aiCheck", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);
  if (!googleImageConfigured() || !(await googleCreditsOk())) return NextResponse.json({ error: "The AI check isn't available right now." }, { status: 503 });

  try {
    const { problems, spend } = await checkPagePicture(image, {
      style: body.style === "color" ? "color" : "lineart",
      subject: typeof body.subject === "string" ? body.subject.slice(0, 300) : undefined,
      age: ageValue(body.age),
    });
    await recordGoogleTextSpend(spend);
    return NextResponse.json({ problems });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "The check failed" }, { status: 502 });
  }
}
