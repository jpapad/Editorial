// Photo-style listing pictures (Amazon, Etsy) from the book's real cover —
// and a real page for the "being colored" scene: Google's Pro model keeps
// the cover's lettering best, its fast model and OpenAI take over when it
// fails (services/aiGenerator.ts storePhotoWithFallback). One AI image
// credit, refunded on failure.

import { NextResponse } from "next/server";
import { STORE_PHOTO_SCENES, storePhotoWithFallback, type StorePhotoScene } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend } from "@/lib/aiSpend";
import { imageFromDataUrl } from "@/lib/imageInput";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const scene = STORE_PHOTO_SCENES.includes(body.scene as StorePhotoScene) ? (body.scene as StorePhotoScene) : null;
  if (!scene) return NextResponse.json({ error: `scene must be one of ${STORE_PHOTO_SCENES.join(", ")}` }, { status: 400 });
  const cover = imageFromDataUrl(body.cover);
  if (!cover) return NextResponse.json({ error: "cover must be a PNG, JPEG or WebP data URL under 4 MB" }, { status: 400 });
  const page = imageFromDataUrl(body.page);

  const grant = await reserveCredits("ai_image", 1);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });
  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    const result = await storePhotoWithFallback(scene, cover, page, { googleReady });
    await recordGoogleSpend(grant.eventId, result.spend.at(-1));
    return NextResponse.json({ src: result.dataUri, width: result.width, height: result.height, provider: result.provider });
  } catch (err) {
    await grant.refund();
    return NextResponse.json({ error: err instanceof Error ? err.message : "The photo failed", refunded: 1 }, { status: 502 });
  }
}
