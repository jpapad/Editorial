// Nano Banana (Gemini image models) through Google Cloud's Agent Platform
// (formerly Vertex AI), so pictures are billed to the Google Cloud project
// — and its free-trial credit — rather than to an AI Studio key.
//
// Server-only: reads GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION and
// GOOGLE_SERVICE_ACCOUNT_KEY_B64 (the service account's JSON key, base64)
// from process.env. Never import this from a "use client" component.

import { googleClient, googleConfigured, googleError } from "@/services/googleClient";
import { estimateGoogleCost, googleAspectRatio, googleModelFor, GOOGLE_IMAGE_MODELS, type GoogleImageSize, type GoogleSpend, type ImageQuality } from "@/lib/googleCost";

const DRAFT_TIMEOUT_MS = 60_000;
const PRINT_TIMEOUT_MS = 120_000; // Pro thinks before drawing: ~20 s a picture
const PRINT_4K_TIMEOUT_MS = 180_000;
/** Waits before each retry after a 429 (quota): a burst of pictures clears in seconds. Exported for tests. */
export const RATE_LIMIT_WAITS_MS: number[] = [4_000, 12_000];

/** True when the GOOGLE_* variables are set (see .env.local.example). */
export const googleImageConfigured = googleConfigured;

export interface GoogleImageRequest {
  prompt: string;
  aspectRatio?: "square" | "portrait" | "landscape";
  quality?: ImageQuality;
  /** Pictures sent along with the prompt: a character to keep, or a photo to redraw. */
  images?: { data: Buffer; mimeType: string }[];
  /** Pick the Pro model even without `quality: "print"` (a character reference wants it; a photo doesn't). */
  usePro?: boolean;
  /** An exact Google ratio ("2:3", "4:5"…), overriding `aspectRatio`. */
  ratio?: string;
  /** Pro only (Flash draws 1024 px): default 2K; 4K for pictures printed as pixels (googleCost.printImageSize). */
  size?: GoogleImageSize;
}

export interface GoogleImageResult {
  dataUri: string;
  width: number;
  height: number;
  spend: GoogleSpend;
}

/** Width/height from a PNG's IHDR chunk; null for anything else. */
export function pngSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/**
 * One picture. Throws a user-safe Error on failure (the raw error goes to
 * the server log only), so callers can fall back to another provider.
 */
export async function generateGoogleImage(request: GoogleImageRequest): Promise<GoogleImageResult> {
  const quality = request.quality ?? "draft";
  const model = googleModelFor(quality, Boolean(request.usePro), { GOOGLE_IMAGE_MODEL: process.env.GOOGLE_IMAGE_MODEL, GOOGLE_IMAGE_MODEL_PRINT: process.env.GOOGLE_IMAGE_MODEL_PRINT });
  const isPro = model === (process.env.GOOGLE_IMAGE_MODEL_PRINT || GOOGLE_IMAGE_MODELS.print);
  const aspectRatio = request.ratio || googleAspectRatio(request.aspectRatio);
  const contents = request.images?.length
    ? [{ role: "user", parts: [...request.images.map((img) => ({ inlineData: { data: img.data.toString("base64"), mimeType: img.mimeType } })), { text: request.prompt }] }]
    : request.prompt;

  const ai = googleClient(); // a missing/bad configuration throws its own clear message
  let response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await ai.models.generateContent({
        model,
        contents,
        config: {
          responseModalities: ["IMAGE"],
          imageConfig: isPro ? { aspectRatio, imageSize: request.size ?? "2K" } : { aspectRatio },
          httpOptions: { timeout: !isPro ? DRAFT_TIMEOUT_MS : request.size === "4K" ? PRINT_4K_TIMEOUT_MS : PRINT_TIMEOUT_MS },
        },
      });
      break;
    } catch (err) {
      // 429: too many pictures at once for the project's quota — it clears within seconds, so wait and try again.
      const wait = RATE_LIMIT_WAITS_MS[attempt];
      if ((err as { status?: number }).status === 429 && wait !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      throw googleError(model, err, "googleImage");
    }
  }

  const candidate = response.candidates?.[0];
  const image = candidate?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!image?.data) {
    // A refusal (safety) or an empty answer: nothing drawn, but Google may still bill the prompt.
    throw new Error(`Google (${model}) returned no picture${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}.`);
  }
  const bytes = Buffer.from(image.data, "base64");
  const mimeType = image.mimeType || "image/png";
  const size = pngSize(bytes) ?? { width: 1024, height: 1024 };
  return { dataUri: `data:${mimeType};base64,${image.data}`, width: size.width, height: size.height, spend: estimateGoogleCost(model, response.usageMetadata) };
}
