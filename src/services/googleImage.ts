// Nano Banana (Gemini image models) through Google Cloud's Agent Platform
// (formerly Vertex AI), so pictures are billed to the Google Cloud project
// — and its free-trial credit — rather than to an AI Studio key.
//
// Server-only: reads GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION and
// GOOGLE_SERVICE_ACCOUNT_KEY_B64 (the service account's JSON key, base64)
// from process.env. Never import this from a "use client" component.

import { googleClient, googleConfigured, googleError } from "@/services/googleClient";
import { estimateGoogleCost, googleAspectRatio, googleModelFor, GOOGLE_IMAGE_MODELS, type GoogleImageSize, type GoogleSpend, type ImageQuality } from "@/lib/googleCost";
import { imageDimensions } from "@/lib/imageAsset";
import { classifyProviderError, withFailure, type ProviderFailure } from "@/lib/providerFailure";
import { PacingRefused, providerPacer, type ProviderPacer } from "@/lib/providerPacing";

const DRAFT_TIMEOUT_MS = 60_000;
const PRINT_TIMEOUT_MS = 120_000; // Pro thinks before drawing: ~20 s a picture
const PRINT_4K_TIMEOUT_MS = 180_000;
/**
 * Back-off before each new try after a provider 429 when it gives no
 * Retry-After (a longer Retry-After wins). A 429 is a refusal before any
 * work, so it is the only failure tried again without asking — and only
 * while the whole request still fits its time budget. Exported for tests.
 */
export const RATE_LIMIT_WAITS_MS: number[] = [4_000, 12_000];
/** Everything one picture request may take, waits and retries included (a function's own limit is 300 s). */
export const REQUEST_BUDGET_MS = 280_000;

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
  /** Measured from the returned bytes — never assumed from what was asked. */
  width: number;
  height: number;
  spend: GoogleSpend;
  /** The model that drew it. */
  model: string;
  /** The pixel size asked of the Pro model; undefined for Flash (it has no size choice). */
  requestedSize?: GoogleImageSize;
  /** Requests sent to Google for this picture (more than 1 only after a 429, which is never billed work). */
  attempts: number;
}

/** What generateGoogleImage talks to — the real client by default; tests pass a fake (no network). */
export interface GoogleImageDeps {
  generate?: (params: { model: string; contents: unknown; config: Record<string, unknown> }) => Promise<{ candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] }; finishReason?: string }[]; usageMetadata?: unknown }>;
  pacer?: ProviderPacer;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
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
let testDeps: GoogleImageDeps = {};
/** Test hook: a fake client (and clock) for every call that doesn't pass its own — no network in tests. */
export function setGoogleImageTestDeps(deps: GoogleImageDeps) {
  testDeps = deps;
}

export async function generateGoogleImage(request: GoogleImageRequest, callDeps: GoogleImageDeps = {}): Promise<GoogleImageResult> {
  const deps = { ...testDeps, ...callDeps };
  const quality = request.quality ?? "draft";
  const model = googleModelFor(quality, Boolean(request.usePro), { GOOGLE_IMAGE_MODEL: process.env.GOOGLE_IMAGE_MODEL, GOOGLE_IMAGE_MODEL_PRINT: process.env.GOOGLE_IMAGE_MODEL_PRINT });
  const isPro = model === (process.env.GOOGLE_IMAGE_MODEL_PRINT || GOOGLE_IMAGE_MODELS.print);
  const aspectRatio = request.ratio || googleAspectRatio(request.aspectRatio);
  const contents = request.images?.length
    ? [{ role: "user", parts: [...request.images.map((img) => ({ inlineData: { data: img.data.toString("base64"), mimeType: img.mimeType } })), { text: request.prompt }] }]
    : request.prompt;
  const timeout = !isPro ? DRAFT_TIMEOUT_MS : request.size === "4K" ? PRINT_4K_TIMEOUT_MS : PRINT_TIMEOUT_MS;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pacer = deps.pacer ?? providerPacer();
  const cls = isPro ? "pro" : "flash";
  const deadlineAt = now() + REQUEST_BUDGET_MS;
  // The SDK is given no retryOptions: it sends exactly one HTTP request per call (no hidden retries).
  const generate = deps.generate ?? ((params) => googleClient().models.generateContent(params as Parameters<ReturnType<typeof googleClient>["models"]["generateContent"]>[0]) as ReturnType<NonNullable<GoogleImageDeps["generate"]>>);
  if (!deps.generate && !testDeps.generate) {
    // A missing/bad configuration throws its own clear message, before anything is sent: another provider may take over.
    try {
      googleClient();
    } catch (err) {
      throw withFailure(err instanceof Error ? err : new Error(String(err)), { kind: "refused", outcome: "not_started", autoRetryable: false, fallbackAllowed: true });
    }
  }

  let response: Awaited<ReturnType<NonNullable<GoogleImageDeps["generate"]>>>;
  let attempts = 0;
  for (;;) {
    // Our own pacing first: a model in its cool-down after a 429 isn't asked again until it ends.
    let turn: { release: () => void };
    try {
      turn = await pacer.acquire(model, cls, { deadlineAt: deadlineAt - timeout });
    } catch (err) {
      if (err instanceof PacingRefused) throw withFailure(new Error(`Google (${model}) failed: ${err.message}`), { kind: "rate_limited", outcome: "not_started", retryAfterMs: err.waitMs, autoRetryable: true, fallbackAllowed: true });
      throw err;
    }
    attempts++;
    try {
      response = await generate({
        model,
        contents,
        config: { responseModalities: ["IMAGE"], imageConfig: isPro ? { aspectRatio, imageSize: request.size ?? "2K" } : { aspectRatio }, httpOptions: { timeout } },
      });
      pacer.succeeded(model);
      break;
    } catch (err) {
      const failure: ProviderFailure = classifyProviderError(err);
      if (failure.kind === "rate_limited") {
        const cooldown = pacer.rateLimited(model, cls, failure.retryAfterMs);
        const wait = Math.max(cooldown, RATE_LIMIT_WAITS_MS[attempts - 1] ?? Infinity);
        // Tried again only while it fits the request's budget (the wait plus a whole new attempt).
        if (attempts <= RATE_LIMIT_WAITS_MS.length && now() + wait + timeout <= deadlineAt) {
          console.warn(`[googleImage] ${model}: 429 (attempt ${attempts}), waiting ${Math.round(wait / 1000)} s before trying again`);
          turn.release();
          await sleep(wait);
          continue;
        }
      }
      throw withFailure(googleError(model, err, "googleImage"), { ...failure, ...(attempts > 1 ? { attempts } : {}) });
    } finally {
      turn.release();
    }
  }

  const candidate = response.candidates?.[0];
  const image = candidate?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!image?.data) {
    // A refusal (safety) or an empty answer: nothing drawn, but Google may still bill the prompt.
    throw withFailure(new Error(`Google (${model}) returned no picture${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}.`), { kind: "no_image", outcome: "completed_without_image", autoRetryable: false, fallbackAllowed: true });
  }
  const bytes = Buffer.from(image.data, "base64");
  const size = imageDimensions(bytes);
  const spend = estimateGoogleCost(model, response.usageMetadata as Parameters<typeof estimateGoogleCost>[1]);
  // Unreadable bytes are not a picture: say so rather than guess a size.
  if (!size) throw withFailure(Object.assign(new Error(`Google (${model}) returned a picture that can't be read.`), { spend }), { kind: "no_image", outcome: "completed_without_image", autoRetryable: false, fallbackAllowed: false });
  return { dataUri: `data:${size.mime};base64,${image.data}`, width: size.width, height: size.height, spend, model, requestedSize: isPro ? (request.size ?? "2K") : undefined, attempts };
}
