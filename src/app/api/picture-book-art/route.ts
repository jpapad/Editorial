// One picture-book picture (services/pictureBook.ts):
//   kind "sheet": a character's model sheet, from words only. A photo of a
//                 child is refused with 403 before anything else (privacy
//                 containment, d9ea839), whatever FEATURES.photoHero says;
//                 the photo path further down stays unreachable until that
//                 guard is removed in a reviewed change;
//   kind "page":  a story page drawn from the cast's model sheets;
//   kind "final": a page repainted over its approved draft (the Pro model, 4K).
//
// Production rules (Pagewright 2.0, phase 1A):
//  * the picture goes straight into the user's storage folder and the answer
//    is a reference plus measured metadata — never a 4K base64 body;
//  * references (sheets, the draft) come in as storage ids, matched to the
//    cast by id, never by position;
//  * a `jobKey` that already finished hands back its picture with no new
//    charge (lib/imageJobs.ts);
//  * the metadata says which provider and model really drew it and its real
//    size — a fallback picture is never passed off as the 4K asked for.
// One AI image credit, refunded on failure; Google's cost goes on the counter.

import { NextResponse } from "next/server";
import { pictureBookArtWithFallback } from "@/services/aiGenerator";
import { googleImageConfigured } from "@/services/googleImage";
import { reserveCredits } from "@/lib/aiCredits";
import { googleCreditsOk, recordGoogleSpend, recordGoogleTextSpend } from "@/lib/aiSpend";
import { ageValue, imageFromDataUrl } from "@/lib/imageInput";
import { GOOGLE_RATIOS } from "@/lib/googleCost";
import { PICTURE_BOOK_PROMPT_VERSION, sizeTier, type ImageMeta } from "@/lib/imageAsset";
import { claimJob, claimRefusal, finishJob, providerBilling, requestHash, validJobKey, type JobResult, type JobsDb } from "@/lib/imageJobs";
import { classifyProviderError } from "@/lib/providerFailure";
import { isPrivateId, loadReference, MAX_INLINE_BYTES, ownAssetPath, pictureAnswer, storePicture, type Reference, type StorageLike } from "@/lib/serverAssets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { FEATURES } from "@/lib/features";
import { checkPhotoSafety } from "@/services/photoSafety";
import { buildFinalPrompt, buildPagePrompt, buildSheetPrompt, MAX_CAST, type ArtLook, type PageArtRequest } from "@/services/pictureBook";
import { artStyle, pageLayout, palette, shot, textPlace } from "@/lib/pictureBookStyles";
import { cleanSnapshot, presetById } from "@/lib/styleLibrary";
import { BIBLE_PROMPT_VERSION, cleanBibleOverrides, cleanBibleSnapshot, effectiveBible, validEntityId, type BibleSnapshot } from "@/lib/visualBible";
import { composeBibleArt, type BibleArtRequest } from "@/services/bibleArt";
import { compositionGeometry, DIRECTION_PROMPT_VERSION } from "@/lib/artDirection";
import { loadApprovedStoryboard, verifyBibleVersion, type VersionReader } from "@/lib/approvedVersions";

const PHOTO_HERO_OFF = "Drawing a character from a photo is turned off. Describe the child in words instead.";
const RATIOS = new Set(GOOGLE_RATIOS.map(([w, h]) => `${w}:${h}`));
/** References go to the model as JPEGs this small: plenty to keep a character, and a request stays light. */
const SHEET_REF = { maxBytes: 1_500_000, maxSide: 1024 };
const DRAFT_REF = { maxBytes: 3_000_000, maxSide: 1600 };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const castKey = (v: unknown) => str(v, 24).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

function castOf(v: unknown): { id: string; name: string; look: string }[] {
  return (Array.isArray(v) ? v : [])
    .map((c) => (c && typeof c === "object" ? (c as Record<string, unknown>) : {}))
    .map((c, i) => ({ id: castKey(c.id) || `#${i}`, name: str(c.name, 60), look: str(c.look, 500) }))
    .filter((c) => c.name && c.look)
    .slice(0, MAX_CAST);
}

const fail = (error: string, status: number, extra: Record<string, unknown> = {}, headers?: Record<string, string>) => NextResponse.json({ error, ...extra }, { status, headers });

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return fail("Request body must be valid JSON", 400);
  }
  // Privacy containment: a character drawn from a photo of a child is turned off.
  // Refused before any credit, safety check, AI call or upload — also for older
  // clients that still send one. Words-only heroes keep working.
  if (body.photo !== undefined) {
    return NextResponse.json({ error: PHOTO_HERO_OFF, photoDisabled: true }, { status: 403 });
  }
  const kind = body.kind === "sheet" || body.kind === "final" ? body.kind : body.kind === "page" ? "page" : null;
  if (!kind) return fail("kind must be sheet, page or final", 400);
  if (body.jobKey !== undefined && !validJobKey(body.jobKey)) return fail("jobKey is malformed", 400);
  const jobKey = body.jobKey as string | undefined;
  // A library style id is kept as it is (the classic ids resolve as before); a book's frozen style comes as `styleSpec`.
  const spec = body.styleSpec === undefined ? undefined : cleanSnapshot(body.styleSpec);
  if (body.styleSpec !== undefined && (!spec || spec.output !== "color")) return fail("styleSpec must be a full-color style", 400);
  const library = presetById(body.style);
  const look: ArtLook = { style: library?.id ?? artStyle(body.style).id, palette: library && library.family !== "classic" ? String(body.palette ?? "").slice(0, 64) : palette(body.palette).id, age: ageValue(body.age), ...(spec ? { spec } : {}) };
  const ratio = typeof body.ratio === "string" && RATIOS.has(body.ratio) ? body.ratio : kind === "sheet" ? "3:2" : "1:1";
  const quality = kind === "final" ? "print" : body.quality === "print" ? "print" : "draft";
  // A Visual Bible version (phase 1C), frozen in the book. Without one nothing below changes.
  const bible = body.bible == null ? null : cleanBibleSnapshot(body.bible);
  if (body.bible != null && (!bible || bible.bibleId === "local" || bible.version < 1)) return fail("bible must be an approved Visual Bible version", 400);
  // An approved art direction (phase 1D): only the version is sent — the server reads the storyboard itself.
  const d = body.direction && typeof body.direction === "object" ? (body.direction as Record<string, unknown>) : null;
  const direction = d && typeof d.sessionId === "string" && /^[0-9a-f-]{36}$/.test(d.sessionId) && Number.isInteger(d.version) && (d.version as number) >= 1 ? { sessionId: d.sessionId, version: d.version as number } : null;
  if (body.direction != null && (!direction || !bible)) return fail("direction must name an approved storyboard version, sent with the book's Visual Bible", 400);

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail("Sign in to use AI features.", 401);
  const userId = auth.user.id;
  const storage = supabase as unknown as StorageLike;
  const jobs = supabase as unknown as JobsDb;

  // ---- what to draw, and the pictures that go along
  let prompt: string;
  let images: Reference[] = [];
  let photo: { data: Buffer; mimeType: string } | null = null;
  let bibleMeta: Pick<ImageMeta, "bible" | "missingReferences" | "droppedReferences" | "direction"> | null = null;
  if (bible) {
    const drawn = await drawWithBible(body, { kind, bible, look, quality, userId, storage, supabase, ratio, direction });
    if ("error" in drawn) return fail(drawn.error, drawn.status);
    ({ prompt, images, meta: bibleMeta } = drawn);
  } else if (kind === "sheet") {
    const m = (body.member && typeof body.member === "object" ? body.member : {}) as Record<string, unknown>;
    const member = { name: str(m.name, 60), look: str(m.look, 500) };
    if (body.photo !== undefined) {
      if (!FEATURES.photoHero) return fail("Personalised books from a photo aren't turned on. Describe the child in words instead.", 403);
      if (body.consent !== true) return fail("Confirm that you are the child's parent or guardian, or have their permission, to use a photo.", 400);
      photo = imageFromDataUrl(body.photo, 4_000_000);
      if (!photo) return fail("photo must be a JPEG, PNG or WebP data URL under 4 MB", 400);
    }
    if (!member.look && !photo) return fail("Describe the character first.", 400);
    prompt = buildSheetPrompt({ name: member.name || "the hero", look: member.look || "the child in the photo" }, look, Boolean(photo));
    if (photo) images = [{ ...photo, id: "photo" }];
  } else {
    const p = (body.page && typeof body.page === "object" ? body.page : {}) as Record<string, unknown>;
    const cast = castOf(p.cast);
    const page: Omit<PageArtRequest, "cast"> = {
      ...(p.cover === true ? { cover: true } : {}),
      scene: str(p.scene, 500),
      shot: shot(p.shot),
      layout: pageLayout(p.layout),
      textPlace: textPlace(p.textPlace),
      avoid: (Array.isArray(p.avoid) ? p.avoid : []).map((a) => str(a, 240)).filter(Boolean).slice(0, 6),
    };
    if (!page.scene) return fail("Describe the page's picture first.", 400);
    // Sheets by cast id: [{ castId, asset }] (or, from an older page, plain data URLs in cast order).
    const raw = (Array.isArray(body.sheets) ? body.sheets : []).slice(0, MAX_CAST);
    const byId = new Map<string, Reference>();
    for (const [i, s] of raw.entries()) {
      const entry = typeof s === "string" ? { castId: cast[i]?.id, src: s } : s && typeof s === "object" ? (s as Record<string, unknown>) : {};
      const id = castKey(entry.castId);
      if (!id || !cast.some((c) => c.id === id) || byId.has(id)) return fail("Each model sheet must name a character in the picture.", 400);
      const ref = await loadReference(storage, userId, entry, SHEET_REF);
      if (!ref) return fail("A model sheet couldn't be read — draw it again.", 400);
      byId.set(id, ref);
    }
    const members = cast.map((c) => ({ id: c.id, name: c.name, look: c.look, sheet: byId.has(c.id) }));
    const sheets = members.filter((c) => c.sheet).map((c) => byId.get(c.id)!);
    if (kind === "final") {
      const draft = await loadReference(storage, userId, { asset: body.draftAsset, src: body.draft }, DRAFT_REF);
      if (!draft) return fail("The draft picture is missing.", 400);
      images = [draft, ...sheets];
      prompt = buildFinalPrompt({ ...page, cast: members }, look);
    } else {
      images = sheets;
      prompt = buildPagePrompt({ ...page, cast: members }, look);
    }
  }

  // ---- already drawn under this key? Hand it back, no new charge.
  // A photo's bytes are fingerprinted, never stored. A Bible's version and fingerprint are part of the request (absent: the hash is as before).
  const hash = requestHash([kind, prompt, ratio, quality, images.map((r) => (r.id === "photo" || r.id === "inline" ? requestHash([r.data.toString("base64")]) : r.id)), ...(bibleMeta?.bible ? [`bible:${bibleMeta.bible.id}:${bibleMeta.bible.version}:${bibleMeta.bible.fingerprint}`] : []), ...(bibleMeta?.direction ? [`direction:${bibleMeta.direction.id}:${bibleMeta.direction.version}:${bibleMeta.direction.fingerprint}`] : [])]);
  // `retry: "authorized"`: the user explicitly asked to draw again a picture whose last attempt has an unknown outcome.
  const claim = jobKey ? await claimJob(jobs, jobKey, hash, { retryAuthorized: body.retry === "authorized" }) : { action: "run" as const, existing: false, ledger: false };
  const refused = claimRefusal(claim);
  if (refused) return fail(refused.error, refused.status, refused.extra, refused.headers);
  if (claim.action === "replay") return NextResponse.json(await pictureAnswer(storage, userId, claim.result, true));
  const ledger = Boolean(jobKey && claim.ledger);
  const giveUp = async (message: string) => {
    if (ledger) await finishJob(jobs, jobKey!, { failed: message });
  };

  const googleReady = googleImageConfigured() && (await googleCreditsOk());
  if (photo) {
    // Fails closed: a photo of a child is used only when the safety check really ran and passed.
    if (!googleReady) {
      await giveUp("photo check unavailable");
      return fail("The photo check isn't available right now, so the photo can't be used. Describe the child in words instead.", 503, { unsafe: false, photoCheck: "unavailable" });
    }
    const verdict = await checkPhotoSafety(photo).catch((err: Error) => {
      console.warn("[picture-book-art] safety check failed:", err.message);
      return null;
    });
    if (verdict) await recordGoogleTextSpend(verdict.spend);
    if (!verdict) {
      await giveUp("photo check failed");
      return fail("The photo check couldn't run, so the photo can't be used. Try again, or describe the child in words.", 503, { photoCheck: "unavailable" });
    }
    if (!verdict.safe) {
      await giveUp("photo refused");
      return fail("This photo can't be used for a children's book. Try another one, or describe the child in words.", 422, { unsafe: true });
    }
  }

  const grant = await reserveCredits(photo ? "ai_photo" : "ai_image", 1);
  if (!grant.ok) {
    await giveUp(grant.error);
    return fail(grant.error, grant.status, { used: grant.used, limit: grant.limit });
  }
  try {
    const art = await pictureBookArtWithFallback(prompt, images.map(({ data, mimeType }) => ({ data, mimeType })), { googleReady, ratio, quality });
    await recordGoogleSpend(grant.eventId, art.spend);
    const meta: ImageMeta = {
      provider: art.provider,
      model: art.model,
      width: art.width,
      height: art.height,
      requestedQuality: quality,
      requestedSize: art.requestedSize ?? (quality === "print" ? "4K" : undefined),
      deliveredSize: sizeTier(art.width, art.height),
      costUsd: art.spend ? art.spend.costUsd : null,
      promptVersion: bibleMeta?.direction ? DIRECTION_PROMPT_VERSION : bibleMeta ? BIBLE_PROMPT_VERSION : PICTURE_BOOK_PROMPT_VERSION,
      referenceIds: images.map((r) => r.id),
      createdAt: new Date().toISOString(),
      ...(bibleMeta ?? {}),
    };
    // A sheet drawn from a child's photo — and anything drawn from such a sheet — is theirs alone:
    // the private bucket, signed links only.
    const privateArt = Boolean(photo) || images.some((r) => isPrivateId(r.id));
    const stored = await storePicture(storage, userId, art.dataUri, { private: privateArt });
    if (!stored) {
      const inlineOk = !privateArt && (!process.env.VERCEL || art.dataUri.length < MAX_INLINE_BYTES);
      if (!inlineOk) {
        await grant.refund();
        await giveUp("storage unavailable");
        return fail(privateArt ? "There's nowhere private to keep this picture yet (sql/17_picture_book_sessions.sql). Describe the child in words instead." : "The picture is too big to send back without storage (sql/07_image_storage.sql).", 507, { refunded: 1 });
      }
      // No storage (a fresh project): the picture comes back inline, marked as such, and isn't replayable.
      if (ledger) await finishJob(jobs, jobKey!, { failed: "kept inline (no storage)" });
      return NextResponse.json({ asset: { id: "inline", url: art.dataUri, private: false }, meta, src: art.dataUri, width: art.width, height: art.height, provider: art.provider });
    }
    const result: JobResult = { asset: { id: stored.id, url: stored.url, private: stored.private }, meta };
    if (ledger) await finishJob(jobs, jobKey!, { result });
    return NextResponse.json(await pictureAnswer(storage, userId, result, false));
  } catch (err) {
    await grant.refund();
    const message = err instanceof Error ? err.message : "The picture failed";
    // Kept with its classification (phase 1E.1): an unknown outcome is never drawn again without the user's say-so.
    const failure = classifyProviderError(err);
    if (ledger) await finishJob(jobs, jobKey!, { failed: message, failure });
    // The app credit is refunded; whether the provider billed is reported separately, never assumed reversed.
    return fail(message, 502, { refunded: 1, failure, providerBilling: providerBilling(failure) });
  }
}

// ---------------------------------------------------------------- Visual Bible (phase 1C)

type Drawn = { prompt: string; images: Reference[]; meta: Pick<ImageMeta, "bible" | "missingReferences" | "droppedReferences" | "direction"> } | { error: string; status: number };

/**
 * The prompt and pictures for a picture drawn with a Visual Bible:
 *  * the version must be the user's own and unchanged (checked against
 *    visual_bible_versions — another user's Bible is invisible to RLS);
 *  * every picture is a storage id in the user's own folder — anything else
 *    is refused before anything is fetched;
 *  * a picture that can't be read (deleted) is left out and reported, and
 *    nothing takes its place;
 *  * a photo of a child is never part of a Bible;
 *  * an art direction (phase 1D) is read from the approved storyboard
 *    version itself, and refused (422) when the page changed since it was
 *    approved or it was approved with another Bible version — nothing is
 *    ever drawn silently against a stale plan.
 */
async function drawWithBible(
  body: Record<string, unknown>,
  ctx: {
    kind: "sheet" | "page" | "final";
    bible: BibleSnapshot;
    look: ArtLook;
    quality: "draft" | "print";
    userId: string;
    storage: StorageLike;
    supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
    ratio: string;
    direction: { sessionId: string; version: number } | null;
  },
): Promise<Drawn> {
  const { kind, bible, userId, storage } = ctx;
  if (body.photo !== undefined) return { error: "A Visual Bible character is drawn from its description and approved pictures, not from a photo.", status: 400 };
  const db = ctx.supabase as unknown as VersionReader;
  const refused = await verifyBibleVersion(db, bible);
  if (refused) return refused;
  if (ctx.direction && kind === "sheet") return { error: "A storyboard directs story pages, not model sheets.", status: 400 };

  const content = effectiveBible(bible.content, cleanBibleOverrides(body.bibleOverrides, bible.content));
  let request: BibleArtRequest;
  if (kind === "sheet") {
    const m = (body.member && typeof body.member === "object" ? body.member : {}) as Record<string, unknown>;
    const id = castKey(m.id);
    const character = content.characters.find((c) => c.id === id);
    // A character the story added outside the Bible is drawn from its own words, under the Bible's rules.
    const member = character ? { id: character.id, name: character.name, look: str(m.look, 500) } : { id: id || "hero", name: str(m.name, 60) || "the hero", look: str(m.look, 500) };
    if (!character && !member.look) return { error: "Describe the character first.", status: 400 };
    request = { kind, snapshot: bible, bible: content, look: ctx.look, category: "picture-book", quality: ctx.quality, member };
  } else {
    const p = (body.page && typeof body.page === "object" ? body.page : {}) as Record<string, unknown>;
    const cast = castOf(p.cast);
    const pageNumber = Number(p.pageNumber);
    const scene = str(p.scene, 500);
    if (!scene) return { error: "Describe the page's picture first.", status: 400 };
    const sheets: Record<string, string> = {};
    for (const s of (Array.isArray(body.sheets) ? body.sheets : []).slice(0, MAX_CAST)) {
      const entry = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
      const id = castKey(entry.castId);
      if (!id || !cast.some((c) => c.id === id) || sheets[id]) return { error: "Each model sheet must name a character in the picture.", status: 400 };
      if (!ownAssetPath(entry.asset, userId)) return { error: "A model sheet must be one of your own stored pictures.", status: 400 };
      sheets[id] = entry.asset as string;
    }
    request = {
      kind,
      snapshot: bible,
      bible: content,
      look: ctx.look,
      category: "picture-book",
      quality: ctx.quality,
      sheets,
      page: {
        scene,
        shot: shot(p.shot),
        layout: pageLayout(p.layout),
        textPlace: textPlace(p.textPlace),
        avoid: (Array.isArray(p.avoid) ? p.avoid : []).map((a) => str(a, 240)).filter(Boolean).slice(0, 6),
        cast,
        pageNumber: Number.isInteger(pageNumber) && pageNumber >= 0 && pageNumber <= 999 ? pageNumber : 0,
        location: validEntityId(p.location) ? p.location : undefined,
        props: (Array.isArray(p.props) ? p.props : []).filter(validEntityId).slice(0, 8),
      },
    };
    if (ctx.direction) {
      const page = request.page!;
      const approved = await loadApprovedStoryboard(db, ctx.direction.sessionId, ctx.direction.version);
      if ("error" in approved) return approved;
      const sb = approved.content;
      if (!sb.bible || sb.bible.id !== bible.bibleId || sb.bible.version !== bible.version || sb.bible.fingerprint !== bible.fingerprint) return { error: "The storyboard was approved with another Visual Bible version — approve the storyboard again.", status: 422 };
      const scene = page.pageNumber >= 1 ? sb.scenes[page.pageNumber - 1] : undefined;
      if (!scene) return { error: "This page has no scene in the approved storyboard.", status: 400 };
      if (scene.status !== "approved") return { error: "This page's scene isn't approved in the storyboard.", status: 422 };
      const geometry = compositionGeometry(sb.trim, scene.frame.layout, scene.frame.textPlace, scene.composition);
      const sameCast = scene.characters.map((c) => c.id).join() === page.cast.map((c) => c.id).join();
      if (scene.frame.shot !== page.shot || scene.frame.layout !== page.layout || scene.frame.textPlace !== page.textPlace || !sameCast || geometry.ratio !== ctx.ratio)
        return { error: "This page changed since the storyboard was approved — approve the storyboard again.", status: 422 };
      request.direction = { snapshot: { id: approved.sessionId, version: approved.version, fingerprint: approved.fingerprint }, scene, geometry };
    }
  }

  // Every picture the selection could send must be the user's own — checked before anything is read.
  let plan = composeBibleArt(request);
  if ([...plan.references.refs, ...plan.references.dropped].some((r) => !ownAssetPath(r.asset, userId))) return { error: "A Visual Bible picture isn't one of your own pictures.", status: 400 };
  const loaded = new Map<string, Reference>();
  const unavailable = new Set<string>();
  // Load what the plan sends; an unreadable picture is left out and the plan made again (bounded: each round loses one more picture).
  for (let round = 0; round <= MAX_CAST * 4; round++) {
    const toLoad = plan.references.refs.filter((r) => !loaded.has(r.asset));
    if (!toLoad.length) break;
    for (const r of toLoad) {
      const ref = await loadReference(storage, userId, { asset: r.asset }, SHEET_REF);
      if (ref) loaded.set(r.asset, ref);
      else unavailable.add(r.asset);
    }
    if (unavailable.size) plan = composeBibleArt({ ...request, unavailable });
  }
  const refs = plan.references.refs.map((r) => loaded.get(r.asset)).filter((r): r is Reference => Boolean(r));
  if (refs.length !== plan.references.refs.length) return { error: "The Visual Bible pictures couldn't be read — try again.", status: 503 };
  let images = refs;
  if (kind === "final") {
    const draft = await loadReference(storage, userId, { asset: body.draftAsset, src: body.draft }, DRAFT_REF);
    if (!draft) return { error: "The draft picture is missing.", status: 400 };
    images = [draft, ...refs];
  }
  return {
    prompt: plan.prompt,
    images,
    meta: {
      bible: { id: bible.bibleId, version: bible.version, fingerprint: bible.fingerprint },
      missingReferences: plan.manifest.missing.map((m) => `${m.entityId}:${m.reason}`),
      droppedReferences: plan.manifest.dropped.map((d) => d.asset),
      ...(request.direction ? { direction: request.direction.snapshot } : {}),
    },
  };
}
