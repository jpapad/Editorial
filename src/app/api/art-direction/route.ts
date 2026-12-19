// AI-assisted art direction for storyboard pages (Pagewright 2.0, phase 1D,
// services/artDirector.ts). Signed-in only, and only on an explicit
// "Suggest with AI" — the studio never calls it on load or resume. One text
// call under the same rules as the story planner (/api/plan-picture-book):
// the text rate limit, Google's cost on the counter, no image credits.
// The book's Visual Bible version is checked as the picture route checks
// it; whatever the model invents is dropped and listed in `rejected`.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { NoTextProviderError, suggestDirectionWithAi } from "@/services/textAi";
import { buildDirectionPrompt, MAX_SUGGEST_PAGES, parseDirectionSuggestion } from "@/services/artDirector";
import { cleanBibleOverrides, cleanBibleSnapshot, effectiveBible, validEntityId } from "@/lib/visualBible";
import { verifyBibleVersion, type VersionReader } from "@/lib/approvedVersions";
import { pageLayout, shot, textPlace } from "@/lib/pictureBookStyles";
import type { AgeBand, DirectedPage } from "@/lib/artDirection";

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return fail("Request body must be valid JSON", 400);
  }
  const bible = cleanBibleSnapshot(body.bible);
  if (!bible || bible.bibleId === "local" || bible.version < 1) return fail("bible must be an approved Visual Bible version", 400);
  const pages: DirectedPage[] = (Array.isArray(body.pages) ? body.pages : []).slice(0, MAX_SUGGEST_PAGES).map((raw) => {
    const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return { scene: str(p.scene, 500), text: str(p.text, 420), cast: [...new Set((Array.isArray(p.cast) ? p.cast : []).filter(validEntityId))].slice(0, 5), shot: shot(p.shot), layout: pageLayout(p.layout), textPlace: textPlace(p.textPlace) };
  });
  if (!pages.length || pages.some((p) => !p.scene)) return fail("Send the book's pages, each with its picture note.", 400);
  const targets = [...new Set((Array.isArray(body.targets) ? body.targets : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= pages.length))];
  if (!targets.length) return fail("Say which pages to direct.", 400);
  const names: Record<string, string> = {};
  for (const [id, name] of Object.entries(body.names && typeof body.names === "object" ? (body.names as Record<string, unknown>) : {}).slice(0, 40)) if (validEntityId(id)) names[id] = str(name, 60) || id;

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail("Sign in to use AI features.", 401);
  const refused = await verifyBibleVersion(supabase as unknown as VersionReader, bible);
  if (refused) return fail(refused.error, refused.status);
  const rate = takeRate("aiText", requesterKey(request, auth.user.id));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);

  const content = effectiveBible(bible.content, cleanBibleOverrides(body.bibleOverrides, bible.content));
  for (const c of content.characters) names[c.id] ??= c.name;
  const req = { bible: content, pages, targets, category: body.category === "coloring" ? ("coloring" as const) : ("picture-book" as const), age: body.age === "3-5" || body.age === "6-8" || body.age === "9+" ? (body.age as AgeBand) : undefined, names };
  try {
    const suggestion = await suggestDirectionWithAi(buildDirectionPrompt(req), (raw) => {
      const parsed = parseDirectionSuggestion(raw, req);
      if (!parsed.scenes.length) throw new Error("The suggestion had no usable scenes.");
      return parsed;
    });
    return NextResponse.json(suggestion);
  } catch (err) {
    const message = err instanceof Error ? err.message : "The suggestion failed";
    // The storyboard keeps its own (deterministic) direction: nothing is lost.
    return fail(message, err instanceof NoTextProviderError || /is not set/.test(message) ? 503 : 502, { fallback: "deterministic" });
  }
}
