// AI front cover (cover mode → "Cover art with AI"): a finished, full-color
// illustration with the title lettered in, from services/aiGenerator.ts —
// Google's Pro image model while its credit lasts (best at lettering), else
// OpenAI. One AI credit; the picture's cost goes on the Google counter.

import { NextResponse } from "next/server";
import { generateCoverArtWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend } from "@/lib/aiSpend";

const RATIOS = new Set(["2:3", "3:4", "4:5", "1:1", "5:4", "4:3"]);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const title = text(body.title, 120);
  if (!title) return NextResponse.json({ error: "Give the book a title first." }, { status: 400 });

  const grant = await reserveCredits("ai_image", 1);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });

  try {
    const googleReady = googleImageConfigured() && (await googleCreditsOk());
    const { spend, ...art } = await generateCoverArtWithFallback(
      { title, subtitle: text(body.subtitle, 120), author: text(body.author, 80), description: text(body.description, 400), ratio: RATIOS.has(body.ratio as string) ? (body.ratio as string) : "3:4" },
      { googleReady }
    );
    await recordGoogleSpend(grant.eventId, spend);
    return NextResponse.json({ src: art.dataUri, width: art.width, height: art.height });
  } catch (err) {
    await grant.refund();
    return NextResponse.json({ error: err instanceof Error ? err.message : "Generation failed", refunded: 1 }, { status: 502 });
  }
}
