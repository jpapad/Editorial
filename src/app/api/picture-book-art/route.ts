// One picture-book picture (services/pictureBook.ts):
//   kind "sheet": a character's model sheet, from words only (a photo of a
//                 child is refused with 403 — turned off for privacy);
//   kind "page":  a story page drawn from the cast's model sheets;
//   kind "final": a page repainted over its approved draft (the Pro model, 4K).
// One AI image credit, refunded on failure; Google's cost goes on the counter.

import { NextResponse } from "next/server";
import { pictureBookArtWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend, recordGoogleTextSpend } from "@/lib/aiSpend";
import { ageValue, imageFromDataUrl } from "@/lib/imageInput";
import { GOOGLE_RATIOS } from "@/lib/googleCost";
import { checkPhotoSafety } from "@/services/photoSafety";
import { buildFinalPrompt, buildPagePrompt, buildSheetPrompt, MAX_CAST, type ArtLook, type PageArtRequest } from "@/services/pictureBook";
import { artStyle, pageLayout, palette, shot, textPlace } from "@/lib/pictureBookStyles";

const PHOTO_HERO_OFF = "Drawing a character from a photo is turned off. Describe the child in words instead.";
const RATIOS = new Set(GOOGLE_RATIOS.map(([w, h]) => `${w}:${h}`));
/** Model sheets and drafts go along as small JPEGs, so a whole request stays well under hosting body limits. */
const MAX_REF_BYTES = 1_500_000;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function castOf(v: unknown): { name: string; look: string }[] {
  return (Array.isArray(v) ? v : [])
    .map((c) => (c && typeof c === "object" ? (c as Record<string, unknown>) : {}))
    .map((c) => ({ name: str(c.name, 60), look: str(c.look, 500) }))
    .filter((c) => c.name && c.look)
    .slice(0, MAX_CAST);
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  // Privacy containment: a character drawn from a photo of a child is turned off.
  // Refused before any credit, safety check, AI call or upload — also for older
  // clients that still send one. Words-only heroes keep working.
  if (body.photo !== undefined) {
    return NextResponse.json({ error: PHOTO_HERO_OFF, photoDisabled: true }, { status: 403 });
  }
  const kind = body.kind === "sheet" || body.kind === "final" ? body.kind : body.kind === "page" ? "page" : null;
  if (!kind) return NextResponse.json({ error: "kind must be sheet, page or final" }, { status: 400 });
  const look: ArtLook = { style: artStyle(body.style).id, palette: palette(body.palette).id, age: ageValue(body.age) };
  const ratio = typeof body.ratio === "string" && RATIOS.has(body.ratio) ? body.ratio : kind === "sheet" ? "3:2" : "1:1";

  let prompt: string;
  let images: { data: Buffer; mimeType: string }[] = [];
  let photo: { data: Buffer; mimeType: string } | null = null;
  if (kind === "sheet") {
    const member = { name: str((body.member as Record<string, unknown> | undefined)?.name, 60), look: str((body.member as Record<string, unknown> | undefined)?.look, 500) };
    if (body.photo !== undefined) {
      photo = imageFromDataUrl(body.photo, 4_000_000);
      if (!photo) return NextResponse.json({ error: "photo must be a JPEG, PNG or WebP data URL under 4 MB" }, { status: 400 });
    }
    if (!member.look && !photo) return NextResponse.json({ error: "Describe the character first." }, { status: 400 });
    prompt = buildSheetPrompt({ name: member.name || "the hero", look: member.look || "the child in the photo" }, look, Boolean(photo));
    if (photo) images = [photo];
  } else {
    const p = body.page && typeof body.page === "object" ? (body.page as Record<string, unknown>) : {};
    const page: PageArtRequest = {
      scene: str(p.scene, 500),
      shot: shot(p.shot),
      layout: pageLayout(p.layout),
      textPlace: textPlace(p.textPlace),
      cast: castOf(p.cast),
      avoid: (Array.isArray(p.avoid) ? p.avoid : []).map((a) => str(a, 240)).filter(Boolean).slice(0, 6),
    };
    if (!page.scene) return NextResponse.json({ error: "Describe the page's picture first." }, { status: 400 });
    const sheets = (Array.isArray(body.sheets) ? body.sheets : []).slice(0, MAX_CAST).map((s) => imageFromDataUrl(s, MAX_REF_BYTES));
    if (sheets.some((s) => !s)) return NextResponse.json({ error: "Each model sheet must be a PNG, JPEG or WebP data URL under 1.5 MB" }, { status: 400 });
    if (kind === "final") {
      const draft = imageFromDataUrl(body.draft, 3_000_000);
      if (!draft) return NextResponse.json({ error: "The draft picture is missing." }, { status: 400 });
      images = [draft, ...(sheets as { data: Buffer; mimeType: string }[])];
      prompt = buildFinalPrompt(page, look);
    } else {
      images = sheets as { data: Buffer; mimeType: string }[];
      // Only the cast members whose sheet came along are named as attached.
      prompt = buildPagePrompt({ ...page, cast: page.cast.slice(0, images.length) }, look);
    }
  }

  const grant = await reserveCredits(photo ? "ai_photo" : "ai_image", 1);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });
  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    if (photo && googleReady) {
      const verdict = await checkPhotoSafety(photo).catch((err: Error) => {
        console.warn("[picture-book-art] safety check skipped:", err.message);
        return null;
      });
      if (verdict) await recordGoogleTextSpend(verdict.spend);
      if (verdict && !verdict.safe) {
        await grant.refund();
        return NextResponse.json({ error: "This photo can't be used for a children's book. Try another one, or describe the child in words.", refunded: 1, unsafe: true }, { status: 422 });
      }
    }
    const quality = kind === "final" ? "print" : body.quality === "print" ? "print" : "draft";
    const { spend, ...result } = await pictureBookArtWithFallback(prompt, images, { googleReady, ratio, quality });
    await recordGoogleSpend(grant.eventId, spend);
    return NextResponse.json({ src: result.dataUri, width: result.width, height: result.height, provider: result.provider });
  } catch (err) {
    await grant.refund();
    return NextResponse.json({ error: err instanceof Error ? err.message : "The picture failed", refunded: 1 }, { status: 502 });
  }
}
