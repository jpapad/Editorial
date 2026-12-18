// Writes a picture book's story, cast and page plan (services/pictureBook.ts).
// Signed-in only. One text call, no AI credits — the pictures are made (and
// charged) one by one afterwards by /api/picture-book-art.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { NoTextProviderError, planPictureBookWithAi } from "@/services/textAi";
import { isStoryLanguage, MAX_STORY_INPUT } from "@/services/storyBook";
import { MAX_PICTURE_BOOK_PAGES, parseSeriesCast } from "@/services/pictureBook";
import { ageValue } from "@/lib/imageInput";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const idea = typeof body.idea === "string" ? body.idea.trim() : "";
  if (!idea) return NextResponse.json({ error: "Describe the story first." }, { status: 400 });
  if (idea.length > MAX_STORY_INPUT) return NextResponse.json({ error: `Keep the idea under ${MAX_STORY_INPUT} characters.` }, { status: 400 });
  const pages = Math.max(8, Math.min(MAX_PICTURE_BOOK_PAGES, Math.round(Number(body.pages)) || 16));
  const heroRaw = body.hero && typeof body.hero === "object" ? (body.hero as Record<string, unknown>) : null;
  const heroName = typeof heroRaw?.name === "string" ? heroRaw.name.trim().slice(0, 40) : "";
  const hero = heroName ? { name: heroName, look: typeof heroRaw?.look === "string" ? heroRaw.look.trim().slice(0, 300) : undefined } : undefined;

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to use AI features." }, { status: 401 });
  const rate = takeRate("aiText", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);

  try {
    const plan = await planPictureBookWithAi({ idea, lang: isStoryLanguage(body.lang) ? body.lang : "el", pages, age: ageValue(body.age), hero, cast: parseSeriesCast(body.cast) });
    return NextResponse.json({ plan });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Writing the story failed";
    return NextResponse.json({ error: message }, { status: err instanceof NoTextProviderError || /is not set/.test(message) ? 503 : 502 });
  }
}
