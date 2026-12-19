// A picture changed in words ("put a hat on the cat", "remove the trees"):
// the picture goes to Google (Nano Banana) with the change, everything else
// kept; OpenAI's image edit takes over when Google can't. One AI image
// credit, refunded on failure; Google's cost goes on the credit counter.
//
// With a `jobKey` (the picture-book studio, Pagewright 2.0 phase 1A.1) the
// change goes through the job ledger like every other studio picture: the
// same key never draws or charges twice, the result is stored server-side
// (private when the picture it changes is private) and comes back as a
// reference with measured metadata. Without one it answers as it always
// has — the picture inline — for the editor and the AI Studio.

import { NextResponse } from "next/server";
import { editPictureWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend } from "@/lib/aiSpend";
import { imageFromDataUrl } from "@/lib/imageInput";
import { GOOGLE_RATIOS } from "@/lib/googleCost";
import { validJobKey } from "@/lib/imageJobs";
import { editSize, runLedgeredEdit, type EditJobDeps, type EditRequest } from "@/lib/editJob";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { cleanBibleOverrides, cleanBibleSnapshot, effectiveBible, validEntityId } from "@/lib/visualBible";
import { verifyBibleVersion, type VersionReader } from "@/lib/approvedVersions";
import { editKeepLines } from "@/services/bibleArt";

const RATIOS = new Set(GOOGLE_RATIOS.map(([w, h]) => `${w}:${h}`));
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return fail("Request body must be valid JSON", 400);
  }
  const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 500) : "";
  if (!instruction) return fail("Say what to change.", 400);
  const ratio = typeof body.ratio === "string" && RATIOS.has(body.ratio) ? body.ratio : "1:1";
  const style = body.style === "color" ? "color" : "lineart";
  const quality = body.quality === "print" ? "print" : "draft";
  // An explicit Pro size ("2K") is checked before anything is charged; left out, the default applies as before.
  const sized = editSize(body, quality);
  if ("error" in sized) return fail(sized.error, 400);
  if (body.jobKey !== undefined) {
    if (!validJobKey(body.jobKey) || !body.jobKey.includes(":edit:")) return fail("jobKey is malformed", 400);
    return ledgered(body, body.jobKey, { instruction, ratio, style, quality, ...sized });
  }

  // The plain path, unchanged: the picture inline, in and out.
  const picture = imageFromDataUrl(body.image);
  if (!picture) return fail("image must be a PNG, JPEG or WebP data URL under 4 MB", 400);
  const grant = await reserveCredits("ai_image", 1);
  if (!grant.ok) return fail(grant.error, grant.status, { used: grant.used, limit: grant.limit });
  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    const { spend, ...result } = await editPictureWithFallback(picture, instruction, { googleReady, style, ratio, quality });
    await recordGoogleSpend(grant.eventId, spend);
    return NextResponse.json({ src: result.dataUri, width: result.width, height: result.height, provider: result.provider });
  } catch (err) {
    await grant.refund();
    return fail(err instanceof Error ? err.message : "The change failed", 502, { refunded: 1 });
  }
}

async function ledgered(body: Record<string, unknown>, jobKey: string, req: EditRequest) {
  const supabase = (await createServerSupabaseClient()) as unknown as EditJobDeps["supabase"];
  // A picture-book page drawn with a Visual Bible (phase 1D): its approved identities are kept through the change.
  if (body.guard != null) {
    const g = body.guard && typeof body.guard === "object" ? (body.guard as Record<string, unknown>) : {};
    const bible = cleanBibleSnapshot(g.bible);
    if (!bible || bible.bibleId === "local" || bible.version < 1) return fail("guard must carry an approved Visual Bible version", 400);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return fail("Sign in to use AI features.", 401);
    const refused = await verifyBibleVersion(supabase as unknown as VersionReader, bible);
    if (refused) return fail(refused.error, refused.status);
    const content = effectiveBible(bible.content, cleanBibleOverrides(g.bibleOverrides, bible.content));
    const pageNumber = Number(g.pageNumber);
    const keep = editKeepLines(content, {
      pageNumber: Number.isInteger(pageNumber) && pageNumber >= 0 && pageNumber <= 999 ? pageNumber : 0,
      scene: typeof g.scene === "string" ? g.scene.slice(0, 500) : "",
      cast: (Array.isArray(g.cast) ? g.cast : []).filter(validEntityId).slice(0, 5),
    });
    if (keep.length) req = { ...req, keep };
  }
  const answer = await runLedgeredEdit(
    { supabase, edit: editPictureWithFallback, googleReady: async () => googleImageConfigured() && (await googleCreditsOk()), onVercel: Boolean(process.env.VERCEL) },
    body,
    jobKey,
    req
  );
  return NextResponse.json(answer.body, { status: answer.status });
}
