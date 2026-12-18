// A safety look at a photo before it becomes a children's coloring page
// (/api/photo-to-line-art): Gemini Flash sees the photo and answers whether
// it's fit for a kids' app. Server-only. When Google isn't usable the check
// is skipped — OpenAI's image edit, the fallback, runs its own moderation.

import { googleClient, googleError } from "@/services/googleClient";
import { estimateGoogleCost, GOOGLE_TEXT_MODELS, type GoogleSpend } from "@/lib/googleCost";

export const PHOTO_CHECK_PROMPT = [
  "You review photos that users upload to a children's coloring-book app; the photo will be redrawn as a black-and-white coloring page for kids.",
  "Answer safe=false only if the photo shows: nudity or sexual content; graphic violence, blood or gore; weapons pointed at people; drugs or drug use; hate symbols; self-harm; or anything else clearly inappropriate for young children.",
  "Ordinary photos are safe: people and children in everyday clothes (swimwear at a beach or pool is fine), families, pets, toys, food, places, vehicles, drawings.",
  'Reply as JSON: {"safe": true|false, "reason": "a few words, in English"}.',
].join(" ");

export const PHOTO_CHECK_SCHEMA = {
  type: "object",
  properties: { safe: { type: "boolean" }, reason: { type: "string" } },
  required: ["safe", "reason"],
  additionalProperties: false,
};

/** The verdict from a model's reply. Anything but an explicit `safe: false` passes — the check must not block ordinary photos on a garbled answer. */
export function parsePhotoCheck(raw: unknown): { safe: boolean; reason: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { safe: o.safe !== false, reason: typeof o.reason === "string" ? o.reason.slice(0, 200) : "" };
}

/** Gemini's verdict on a photo, plus what the look cost. Throws (user-safe) when Google can't be reached. */
export async function checkPhotoSafety(photo: { data: Buffer; mimeType: string }): Promise<{ safe: boolean; reason: string; spend: GoogleSpend }> {
  const model = process.env.GOOGLE_TEXT_MODEL_FAST || GOOGLE_TEXT_MODELS.fast;
  let response;
  try {
    response = await googleClient().models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ inlineData: { data: photo.data.toString("base64"), mimeType: photo.mimeType } }, { text: PHOTO_CHECK_PROMPT }] }],
      config: { responseMimeType: "application/json", responseJsonSchema: PHOTO_CHECK_SCHEMA, maxOutputTokens: 2_000, httpOptions: { timeout: 30_000 } },
    });
  } catch (err) {
    throw googleError(model, err, "photoSafety");
  }
  const spend = estimateGoogleCost(model, response.usageMetadata, "text");
  const finish = response.candidates?.[0]?.finishReason;
  // Google's own filter refusing to even look is as clear a "no" as it gets.
  if (finish === "SAFETY" || finish === "PROHIBITED_CONTENT" || finish === "BLOCKLIST" || finish === "IMAGE_SAFETY") return { safe: false, reason: "blocked by Google's safety filter", spend };
  let verdict: unknown = null;
  try {
    verdict = JSON.parse(response.text ?? "");
  } catch {
    // garbled: treated as safe below
  }
  return { ...parsePhotoCheck(verdict), spend };
}
