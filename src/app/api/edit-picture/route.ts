// A picture changed in words ("put a hat on the cat", "remove the trees"):
// the picture goes to Google (Nano Banana) with the change, everything else
// kept; OpenAI's image edit takes over when Google can't. One AI image
// credit, refunded on failure; Google's cost goes on the credit counter.

import { NextResponse } from "next/server";
import { editPictureWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend } from "@/lib/aiSpend";
import { imageFromDataUrl } from "@/lib/imageInput";
import { GOOGLE_RATIOS } from "@/lib/googleCost";

const RATIOS = new Set(GOOGLE_RATIOS.map(([w, h]) => `${w}:${h}`));

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const picture = imageFromDataUrl(body.image);
  if (!picture) return NextResponse.json({ error: "image must be a PNG, JPEG or WebP data URL under 4 MB" }, { status: 400 });
  const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 500) : "";
  if (!instruction) return NextResponse.json({ error: "Say what to change." }, { status: 400 });
  const ratio = typeof body.ratio === "string" && RATIOS.has(body.ratio) ? body.ratio : "1:1";

  const grant = await reserveCredits("ai_image", 1);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });
  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    const { spend, ...result } = await editPictureWithFallback(picture, instruction, {
      googleReady,
      style: body.style === "color" ? "color" : "lineart",
      ratio,
      quality: body.quality === "print" ? "print" : "draft",
    });
    await recordGoogleSpend(grant.eventId, spend);
    return NextResponse.json({ src: result.dataUri, width: result.width, height: result.height, provider: result.provider });
  } catch (err) {
    await grant.refund();
    return NextResponse.json({ error: err instanceof Error ? err.message : "The change failed", refunded: 1 }, { status: 502 });
  }
}
