// Photo → coloring page (AI). Takes a (client-downscaled) photo as a data
// URL and returns a line-art PNG data URL from services/aiGenerator.ts's
// photoToLineArtWithFallback: Google (Nano Banana) while its credit lasts,
// else OpenAI. Node runtime (the services read their keys from process.env).
// Temporarily OFF for privacy (lib/features.ts PHOTO_TO_LINE_ART_ENABLED): every
// request gets 403 before anything else.

import { NextResponse } from "next/server";
import { photoToLineArtWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend, recordGoogleTextSpend } from "@/lib/aiSpend";
import { checkPhotoSafety } from "@/services/photoSafety";
import { PHOTO_TO_LINE_ART_ENABLED } from "@/lib/features";

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);

const PHOTO_TO_LINE_ART_OFF = "Turning a photo into a coloring page is turned off for now. Draw or describe the picture instead.";

export async function POST(request: Request) {
  // Privacy containment: refused before the body is even read — no credit,
  // safety check, AI call or upload — so older clients can't get around it.
  if (!PHOTO_TO_LINE_ART_ENABLED) return NextResponse.json({ error: PHOTO_TO_LINE_ART_OFF, photoDisabled: true }, { status: 403 });
  let body: { photo?: unknown; note?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const match = typeof body.photo === "string" ? body.photo.match(/^data:(image\/[a-z]+);base64,(.+)$/) : null;
  if (!match || !ACCEPTED.has(match[1])) return NextResponse.json({ error: "photo must be a JPEG, PNG or WebP data URL" }, { status: 400 });
  const data = Buffer.from(match[2], "base64");
  if (data.length === 0 || data.length > MAX_BYTES) return NextResponse.json({ error: "photo must be under 8 MB" }, { status: 400 });
  const note = typeof body.note === "string" ? body.note.slice(0, 300) : undefined;

  const grant = await reserveCredits("ai_photo", 1);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });

  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    // A kids' app: look at the photo before drawing it (skipped when Google is off — OpenAI moderates its own edits).
    if (googleReady) {
      const verdict = await checkPhotoSafety({ data, mimeType: match[1] }).catch((err: Error) => {
        console.warn("[photo-to-line-art] safety check skipped:", err.message);
        return null;
      });
      if (verdict) await recordGoogleTextSpend(verdict.spend);
      if (verdict && !verdict.safe) {
        console.warn("[photo-to-line-art] photo refused:", verdict.reason);
        await grant.refund();
        return NextResponse.json({ error: "This photo can't be turned into a coloring page for children. Try another one.", refunded: 1, unsafe: true }, { status: 422 });
      }
    }
    const { spend, ...result } = await photoToLineArtWithFallback({ data, mimeType: match[1] }, note, { googleReady });
    await recordGoogleSpend(grant.eventId, spend);
    return NextResponse.json(result);
  } catch (err) {
    await grant.refund();
    return NextResponse.json({ error: err instanceof Error ? err.message : "Generation failed", refunded: 1 }, { status: 502 });
  }
}
