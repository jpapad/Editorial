// Real integration point for the editor's "Generate with AI" stamp option
// (see AiGeneratePanel.tsx) — calls services/aiGenerator.ts, which is
// Node-only (reads the GOOGLE_* variables, FAL_KEY and OPENAI_API_KEY from
// process.env), so it has to run here rather than in the browser. Route
// Handlers run in the Node runtime by default, which is required — do not
// add `export const runtime = "edge"`.
//
// Google (Nano Banana) draws first while its credit lasts; each picture's
// cost goes on the credit counter (lib/aiSpend.ts, sql/13_ai_spend.sql).
// Fal / OpenAI take over when Google isn't set up, is out of credit or fails.

import { NextResponse } from "next/server";
import { cleanSnapshot, composeStylePrompt } from "@/lib/styleLibrary";
import { generateLineArtWithFallback, imageProvider, type LineArtRequest } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend } from "@/lib/aiSpend";
import { ageValue, imageFromDataUrl } from "@/lib/imageInput";

interface GenerateRequestBody extends LineArtRequest {
  count?: number;
  /** Fallback provider after Google (default: OpenAI when its key is set, else Fal). */
  provider?: "fal" | "openai";
  /** "print": Google's Pro model (2K line art, 4K color) even without a character reference (slower, ~3-6× the cost). */
  quality?: "draft" | "print";
  /** PNG data URL of the book's character, to draw them the same way (Google or OpenAI). */
  characterRef?: string;
  /** PNG data URL of a finished page of the same book, whose style this one follows (Google only). */
  styleRef?: string;
  /** After the AI check found problems: what this redraw must avoid (lib/pageProblems.ts). */
  avoid?: string[];
  /** A library style snapshot (lib/styleLibrary.ts), cleaned before use. */
  styleSpec?: unknown;
}

interface GenerateResultItem {
  ok: boolean;
  svgMarkup?: string;
  promptUsed?: string;
  error?: string;
}

const MAX_COUNT = 4;

export async function POST(request: Request) {
  let body: GenerateRequestBody;
  try {
    body = (await request.json()) as GenerateRequestBody;
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  if (!body || typeof body.subject !== "string" || body.subject.trim() === "") {
    return NextResponse.json({ error: "subject is required" }, { status: 400 });
  }

  const count = Math.min(Math.max(body.count ?? MAX_COUNT, 1), MAX_COUNT);

  // A library style: line-art styles only for coloring pages, color styles only for color pages.
  const styleSpec = body.styleSpec === undefined ? null : cleanSnapshot(body.styleSpec);
  if (body.styleSpec !== undefined && (!styleSpec || styleSpec.output !== (body.style === "color" ? "color" : "lineart"))) {
    return NextResponse.json({ error: "styleSpec doesn't fit this kind of picture" }, { status: 400 });
  }

  // One credit per image, reserved before any provider call; failures are refunded below.
  const grant = await reserveCredits("ai_image", count);
  if (!grant.ok) return NextResponse.json({ error: grant.error, used: grant.used, limit: grant.limit }, { status: grant.status });

  const lineArt: LineArtRequest = {
    subject: body.subject.slice(0, 300),
    theme: typeof body.theme === "string" ? body.theme.slice(0, 200) : undefined,
    aspectRatio: body.aspectRatio,
    character: typeof body.character === "string" && body.character.trim() ? body.character.trim().slice(0, 400) : undefined,
    style: body.style === "color" ? "color" : "lineart",
    age: ageValue(body.age),
    avoid: Array.isArray(body.avoid) ? body.avoid.filter((a): a is string => typeof a === "string" && a.trim() !== "").slice(0, 6).map((a) => a.slice(0, 240)) : undefined,
    styleNote: styleSpec ? composeStylePrompt(styleSpec) : undefined,
  };
  // With a reference picture of the character, every page is drawn from it.
  const reference = imageFromDataUrl(body.characterRef);
  const styleRef = imageFromDataUrl(body.styleRef);
  const googleReady = googleImageConfigured() && (await googleCreditsOk());
  const options = { googleReady, preferred: body.provider === "openai" || body.provider === "fal" ? body.provider : (imageProvider() ?? "fal"), reference, styleRef, quality: body.quality === "print" ? ("print" as const) : ("draft" as const) };
  const requests = Array.from({ length: count }, () => generateLineArtWithFallback(lineArt, options));

  const settled = await Promise.allSettled(requests);
  await Promise.all(settled.map((r) => (r.status === "fulfilled" ? recordGoogleSpend(grant.eventId, r.value.spend) : undefined)));
  const results: GenerateResultItem[] = settled.map((r) =>
    r.status === "fulfilled"
      ? { ok: true, svgMarkup: r.value.svgMarkup, promptUsed: r.value.promptUsed }
      : { ok: false, error: r.reason instanceof Error ? r.reason.message : "Generation failed" }
  );

  const refunded = results.filter((r) => !r.ok).length;
  await grant.refund(refunded);
  return NextResponse.json({ results, refunded });
}
