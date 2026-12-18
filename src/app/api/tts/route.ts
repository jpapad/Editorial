// Read-aloud with a natural Google voice (services/googleTts.ts), for
// lib/kidSound.ts's speak(). Open to signed-out use — children on /kids and
// share links aren't signed in — so it is rate-limited per IP, bounded in
// length, and repeated phrases ("Well done!", color names) are served from
// memory. 503 when Google isn't set up: the browser's own voice is used.

import { NextResponse } from "next/server";
import { requesterKey, takeRate, tooManyRequests } from "@/lib/rateLimit";
import { googleConfigured } from "@/services/googleClient";
import { synthesizeSpeech, TTS_LOCALES, TTS_TEXT_MAX, TTS_USD_PER_CHAR } from "@/services/googleTts";
import { googleCreditsOk, recordGoogleTextSpend } from "@/lib/aiSpend";

const CACHE_MAX = 300;
const cache = new Map<string, Buffer>();

function mp3(bytes: Buffer) {
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=86400" } });
}

export async function POST(request: Request) {
  let body: { text?: unknown; lang?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim().replace(/\s+/g, " ").slice(0, TTS_TEXT_MAX) : "";
  const lang = typeof body.lang === "string" && TTS_LOCALES[body.lang] ? body.lang : "en";
  if (!text) return NextResponse.json({ error: "Nothing to read." }, { status: 400 });
  if (!googleConfigured()) return NextResponse.json({ error: "Read-aloud voices aren't set up." }, { status: 503 });

  const key = `${lang}:${text}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit); // most recently used last
    return mp3(hit);
  }

  const rate = takeRate("tts", requesterKey(request));
  if (!rate.ok) return tooManyRequests(rate.retryAfter);
  if (!(await googleCreditsOk().catch(() => true))) return NextResponse.json({ error: "The Google credit has run out." }, { status: 503 });

  try {
    const audio = await synthesizeSpeech(text, lang);
    cache.set(key, audio);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    // Counted for signed-in users (record_ai_text_spend needs a user); children's requests aren't.
    await recordGoogleTextSpend({ model: "cloud-text-to-speech", kind: "text", inputTokens: text.length, outputTokens: 0, costUsd: Math.round(text.length * TTS_USD_PER_CHAR * 100_000) / 100_000 });
    return mp3(audio);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Text-to-speech failed" }, { status: 502 });
  }
}
