// "Change it with words" through the job ledger (Pagewright 2.0, phase
// 1A.1): the studio's edits by job key. Moved out of
// /api/edit-picture/route.ts so the whole flow — who is asking, their
// picture, the ledger, the credit, the provider, storage — can be tested
// against a real database with the AI mocked (tests/unit/edit-route-
// integration.test.mts). The route passes the real cookie client and
// provider; the behaviour is unchanged.
// Node only.

import type { PictureBookArtResult } from "@/services/aiGenerator";
import { reserveCreditsWith, type CreditsClient } from "@/lib/aiCredits";
import { recordGoogleSpendWith } from "@/lib/aiSpend";
import { PICTURE_BOOK_PROMPT_VERSION, sizeTier, type ImageMeta } from "@/lib/imageAsset";
import { claimJob, claimRefusal, finishJob, providerBilling, requestHash, type JobResult, type JobsDb } from "@/lib/imageJobs";
import { classifyProviderError } from "@/lib/providerFailure";
import { isPrivateId, loadReference, MAX_INLINE_BYTES, pictureAnswer, storePicture, type Reference, type StorageLike } from "@/lib/serverAssets";

export interface EditRequest {
  instruction: string;
  ratio: string;
  style: "lineart" | "color";
  quality: "draft" | "print";
  /** Approved identities to keep (a picture-book page drawn with a Visual Bible, phase 1D); absent for every other edit. */
  keep?: string[];
  /** An explicitly asked Pro pixel size (only "2K", see editSize); absent means the default, so older requests hash as before. */
  size?: EditSize;
}

/** The one pixel size a studio edit may ask for instead of the default (4K for color, 2K for line art). */
export type EditSize = "2K";

/**
 * Checks an optional `size` on an edit request, before anything is charged or drawn.
 * Absent: the default size (unchanged behaviour). "2K": only for a ledgered (jobKey) print-quality edit,
 * the only kind that reaches the Pro model's size choice. Anything else is refused.
 */
export function editSize(body: Record<string, unknown>, quality: "draft" | "print"): { size?: EditSize } | { error: string } {
  if (body.size === undefined) return {};
  if (body.size !== "2K") return { error: 'size must be "2K", or left out for the default' };
  if (body.jobKey === undefined) return { error: "size is only for studio edits sent with a jobKey" };
  if (quality !== "print") return { error: "size applies only to print-quality edits" };
  return { size: "2K" };
}

export interface EditJobDeps {
  /** The signed-in user's client: auth, the ledger table, credit functions and storage, all under their RLS. */
  supabase: CreditsClient & JobsDb & StorageLike;
  /** The provider call (editPictureWithFallback in the route; a mock in tests). */
  edit: (picture: { data: Buffer; mimeType: string }, instruction: string, options: { googleReady: boolean; style: "lineart" | "color"; ratio: string; quality: "draft" | "print"; keep?: string[]; size?: EditSize }) => Promise<PictureBookArtResult>;
  googleReady: () => Promise<boolean>;
  /** On Vercel an inline answer must stay under the response limit. */
  onVercel?: boolean;
}

export interface EditAnswer {
  status: number;
  body: Record<string, unknown>;
}

const fail = (error: string, status: number, extra: Record<string, unknown> = {}): EditAnswer => ({ status, body: { error, ...extra } });

export async function runLedgeredEdit(deps: EditJobDeps, body: Record<string, unknown>, jobKey: string, req: EditRequest): Promise<EditAnswer> {
  const { supabase } = deps;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail("Sign in to use AI features.", 401);
  const userId = auth.user.id;

  // The picture to change: by storage id (from the user's own folder only) or inline.
  const source: Reference | null = await loadReference(supabase, userId, { asset: body.imageAsset, src: body.image }, { maxBytes: 4_000_000, maxSide: 2048 });
  if (!source) return fail("The picture to change couldn't be read.", 400);
  const hash = requestHash(["edit", req, source.id === "inline" ? requestHash([source.data.toString("base64")]) : source.id]);
  const claim = await claimJob(supabase, jobKey, hash, { retryAuthorized: body.retry === "authorized" });
  const refused = claimRefusal(claim);
  if (refused) return fail(refused.error, refused.status, refused.extra);
  if (claim.action === "replay") return { status: 200, body: await pictureAnswer(supabase, userId, claim.result, true) };
  const giveUp = async (message: string) => {
    if (claim.ledger) await finishJob(supabase, jobKey, { failed: message });
  };

  const grant = await reserveCreditsWith(supabase, "ai_image", 1);
  if (!grant.ok) {
    await giveUp(grant.error);
    return fail(grant.error, grant.status, { used: grant.used, limit: grant.limit });
  }
  try {
    const googleReady = await deps.googleReady();
    const art = await deps.edit({ data: source.data, mimeType: source.mimeType }, req.instruction, { googleReady, style: req.style, ratio: req.ratio, quality: req.quality, ...(req.keep?.length ? { keep: req.keep } : {}), ...(req.size ? { size: req.size } : {}) });
    await recordGoogleSpendWith(supabase, grant.eventId, art.spend);
    const meta: ImageMeta = {
      provider: art.provider,
      model: art.model,
      width: art.width,
      height: art.height,
      requestedQuality: req.quality,
      requestedSize: art.requestedSize,
      deliveredSize: sizeTier(art.width, art.height),
      costUsd: art.spend ? art.spend.costUsd : null,
      promptVersion: PICTURE_BOOK_PROMPT_VERSION,
      referenceIds: [source.id],
      createdAt: new Date().toISOString(),
    };
    // A change of a private picture (one showing a child from a photo) stays private.
    const privateArt = isPrivateId(source.id);
    const stored = await storePicture(supabase, userId, art.dataUri, { private: privateArt });
    if (!stored) {
      if (privateArt || (deps.onVercel && art.dataUri.length >= MAX_INLINE_BYTES)) {
        await grant.refund();
        await giveUp("storage unavailable");
        return fail("The picture is too big to send back without storage (sql/07_image_storage.sql).", 507, { refunded: 1 });
      }
      await giveUp("kept inline (no storage)");
      return { status: 200, body: { asset: { id: "inline", url: art.dataUri, private: false }, meta, src: art.dataUri, width: art.width, height: art.height, provider: art.provider } };
    }
    const result: JobResult = { asset: { id: stored.id, url: stored.url, private: stored.private }, meta };
    if (claim.ledger) await finishJob(supabase, jobKey, { result });
    return { status: 200, body: await pictureAnswer(supabase, userId, result, false) };
  } catch (err) {
    await grant.refund();
    const message = err instanceof Error ? err.message : "The change failed";
    // Kept with its classification: an unknown outcome is never drawn again without the user's say-so.
    const failure = classifyProviderError(err);
    if (claim.ledger) await finishJob(supabase, jobKey, { failed: message, failure });
    // The app credit is refunded; whether the provider billed is a separate question, answered honestly.
    return fail(message, 502, { refunded: 1, failure, providerBilling: providerBilling(failure) });
  }
}
