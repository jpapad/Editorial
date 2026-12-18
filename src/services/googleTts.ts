// Google Cloud Text-to-Speech: natural voices for reading pages and stories
// aloud to children (lib/kidSound.ts → /api/tts). Same service account and
// project as the Gemini calls, so it's billed to the Google credit.
// Needs "Cloud Text-to-Speech API" enabled on the project.
//
// Server-only. Prices (December 2026): ~$16 per 1M characters for the
// natural (Neural/WaveNet/Chirp) voices — a page of a story is a fraction
// of a cent.

import { GoogleAuth } from "google-auth-library";

const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
export const TTS_USD_PER_CHAR = 16 / 1_000_000;
export const TTS_TEXT_MAX = 600;

/** Our language codes → Google's locales. */
export const TTS_LOCALES: Record<string, string> = { el: "el-GR", en: "en-US", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT" };

let auth: GoogleAuth | null = null;

function googleAuth(): GoogleAuth {
  if (auth) return auth;
  const keyB64 = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64;
  if (!keyB64) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY_B64 is not set — see .env.local.example");
  const credentials = JSON.parse(Buffer.from(keyB64, "base64").toString("utf8"));
  auth = new GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  return auth;
}

/** The voice for a locale: GOOGLE_TTS_VOICE_EL etc. names one; otherwise Google's default for the language. */
export function ttsVoice(lang: string, env: Record<string, string | undefined> = process.env): { languageCode: string; name?: string } {
  const languageCode = TTS_LOCALES[lang] ?? TTS_LOCALES.en;
  const name = env[`GOOGLE_TTS_VOICE_${lang.toUpperCase()}`]?.trim();
  return name ? { languageCode, name } : { languageCode };
}

/** MP3 bytes of `text` read aloud, a little slower than normal for young listeners. Throws a user-safe Error. */
export async function synthesizeSpeech(text: string, lang: string): Promise<Buffer> {
  const client = await googleAuth().getClient();
  const { token } = await client.getAccessToken();
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-goog-user-project": process.env.GOOGLE_CLOUD_PROJECT ?? "" },
    body: JSON.stringify({ input: { text: text.slice(0, TTS_TEXT_MAX) }, voice: ttsVoice(lang), audioConfig: { audioEncoding: "MP3", speakingRate: 0.92 } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error(`[googleTts] HTTP ${response.status}`, detail.slice(0, 500));
    throw new Error(response.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/i.test(detail) ? "Cloud Text-to-Speech API isn't enabled on the Google Cloud project." : `Text-to-speech failed (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as { audioContent?: string };
  if (!body.audioContent) throw new Error("Text-to-speech returned no audio.");
  return Buffer.from(body.audioContent, "base64");
}
