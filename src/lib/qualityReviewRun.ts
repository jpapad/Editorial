// The quality review of one stored picture (Pagewright 2.0, phase 1E) —
// what /api/quality-review runs (kept apart from the route so it can be
// tested against a real database):
// deterministic technical checks, editorial heuristics on the page it goes
// on, the manual continuity checklist from the approved Visual Bible and
// storyboard, and — for a coloring page — the print-size coloring checks.
//
// No AI, no paid call of any kind: everything here is measured from the
// picture's own bytes. Owner only: the picture is read from the user's own
// folder and its bytes must hash to the id it is stored under (a picture is
// never reviewed under another picture's name). The review is kept in
// image_quality_reviews (sql/21) — a fresh inspection refreshes only the
// automatic findings; a person's answers, overrides and the review state
// (moved only by decisions) are kept. Without sql/21 the findings are still
// returned, with persisted: false.

import { createHash } from "node:crypto";
import { ownAssetPath, readOwnAsset, type StorageLike } from "@/lib/serverAssets";
import { imageDimensions } from "@/lib/imageAsset";
import { decodePng } from "@/lib/pngDecode";
import { editorialFindings, inspectImage } from "@/lib/imageInspection";
import { placementGeometry } from "@/lib/editorialGeometry";
import { continuityChecklist } from "@/lib/continuityReview";
import { coloringFindings, downscalePixels, type ColoringAge } from "@/lib/coloringProfile";
import { assetSha, cleanFindings, initialState, mergeFindings, REVIEW_ENGINE_VERSION, type Finding, type ReviewCategory, type VersionRef } from "@/lib/qualityReview";
import { COMPOSITIONS, type Composition } from "@/lib/artDirection";
import { loadApprovedStoryboard, type VersionReader } from "@/lib/approvedVersions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanBibleContent, freezeBible, type BibleContent } from "@/lib/visualBible";
import { pageLayout, textPlace } from "@/lib/pictureBookStyles";
import { getTrimSize, TRIM_SIZES } from "@/utils/trimSizes";

const CATEGORIES: ReviewCategory[] = ["picture-book", "coloring", "cover", "sheet"];
const RATIO = /^\d{1,2}:\d{1,2}$/;
const SUBJECT = /^[a-z]{2,12}:[A-Za-z0-9_-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type RunAnswer = { status: number; body: Record<string, unknown> };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}): RunAnswer => ({ status, body: { error, ...extra } });
const isMissingTable = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export interface RunDeps {
  userId: string;
  /** The signed-in user's own client (every read and write runs under their RLS) — also its Storage. */
  supabase: unknown;
}

export async function runQualityReview(body: Record<string, unknown>, deps: RunDeps): Promise<RunAnswer> {
  const category = CATEGORIES.includes(body.category as ReviewCategory) ? (body.category as ReviewCategory) : null;
  if (!category) return fail("category must be picture-book, coloring, cover or sheet", 400);
  const subject = typeof body.subject === "string" && SUBJECT.test(body.subject) ? body.subject : null;
  if (!subject) return fail("subject is malformed", 400);
  const stage = body.stage === "draft" || body.stage === "reference" ? body.stage : "final";
  const sessionId = typeof body.sessionId === "string" && UUID.test(body.sessionId) ? body.sessionId : null;

  const userId = deps.userId;
  // sql/19–21 tables aren't in the generated types; every read and write below runs under the user's own RLS.
  const db = deps.supabase as SupabaseClient;
  const supabase = deps.supabase;
  // The picture: only from the user's own folder, and only if its bytes are the ones its id names.
  const assetId = typeof body.assetId === "string" ? body.assetId : "";
  if (!ownAssetPath(assetId, userId)) return fail("Only your own stored pictures can be reviewed.", 403);
  const bytes = await readOwnAsset(supabase as unknown as StorageLike, userId, assetId);
  if (!bytes) return fail("The picture couldn't be read from storage.", 404);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== assetSha(assetId)) return fail("The stored picture doesn't match its id — it was not reviewed.", 409);

  // The approved versions it is judged against: read from the database, never trusted from the browser.
  let bible: BibleContent | null = null;
  let bibleRef: VersionRef | null = null;
  const b = body.bible && typeof body.bible === "object" ? (body.bible as Record<string, unknown>) : null;
  if (b) {
    const id = str(b.bibleId, 40), version = Number(b.version), fp = str(b.fingerprint, 80);
    if (!UUID.test(id) || !Number.isInteger(version) || version < 1) return fail("bible must be an approved Visual Bible version", 400);
    const { data, error } = await db.from("visual_bible_versions").select("content, fingerprint").eq("bible_id", id).eq("version", version).maybeSingle();
    if (error && !isMissingTable(error.message)) return fail("The Visual Bible couldn't be checked — try again.", 503);
    const row = data as { content: unknown; fingerprint: string } | null;
    if (row) {
      const content = cleanBibleContent(row.content);
      if (row.fingerprint !== fp || freezeBible(id, version, content).fingerprint !== row.fingerprint) return fail("This Visual Bible version doesn't match what was approved.", 400);
      bible = content;
      bibleRef = { id, version, fingerprint: fp };
    }
  }
  const page = Number.isInteger(body.page) && (body.page as number) >= 0 && (body.page as number) <= 999 ? (body.page as number) : 0;
  let scene = null;
  let storyboardRef: VersionRef | null = null;
  if (sessionId && Number.isInteger(body.storyboardVersion) && (body.storyboardVersion as number) >= 1) {
    const sb = await loadApprovedStoryboard(supabase as unknown as VersionReader, sessionId, body.storyboardVersion as number);
    if ("error" in sb) return fail(sb.error, sb.status);
    scene = sb.content.scenes.find((s) => s.page === page) ?? null;
    storyboardRef = { id: sessionId, version: sb.version, fingerprint: sb.fingerprint };
  }

  // Where it goes on the page.
  const lay = body.layout && typeof body.layout === "object" ? (body.layout as Record<string, unknown>) : null;
  const trimId = lay && TRIM_SIZES.some((t) => t.id === lay.trimId) ? String(lay.trimId) : null;

  // Pixels: PNG decoded here; JPEG/WebP measured from the header only (their pixel checks are "not evaluated").
  const header = imageDimensions(bytes);
  let pixels: ReturnType<typeof decodePng> | null = null;
  if (header?.mime === "image/png") pixels = decodePng(bytes);
  const decoded = pixels && pixels.ok ? pixels.png : null;
  const width = decoded?.width ?? header?.width ?? 0, height = decoded?.height ?? header?.height ?? 0;
  const placement = trimId && width && height && category !== "sheet" ? placementGeometry({ imageWidth: width, imageHeight: height, trimId, layout: pageLayout(lay?.layout), textPlace: textPlace(lay?.textPlace), composition: COMPOSITIONS.includes(lay?.composition as Composition) ? (lay?.composition as Composition) : scene?.composition }) : null;

  // Other pictures of the same book, for duplicates (their hashes were kept with their reviews).
  let others: { subject: string; dHash: string }[] = [];
  let previous: { id: string; asset_id: string } | null = null;
  let persistable = true;
  if (sessionId) {
    const { data, error } = await db.from("image_quality_reviews").select("id, subject, asset_id, provenance, updated_at").eq("session_id", sessionId).eq("engine_version", REVIEW_ENGINE_VERSION).order("updated_at", { ascending: false }).limit(200);
    if (error) persistable = !isMissingTable(error.message);
    const rows = (Array.isArray(data) ? data : []) as { id: string; subject: string; asset_id: string; provenance: { dHash?: unknown } }[];
    others = rows.filter((r) => r.subject !== subject && r.asset_id !== assetId && typeof r.provenance?.dHash === "string").map((r) => ({ subject: r.subject, dHash: r.provenance.dHash as string }));
    previous = rows.find((r) => r.subject === subject && r.asset_id !== assetId) ?? null;
  }

  const meta = body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : {};
  const requestedSize = meta.requestedSize === "1K" || meta.requestedSize === "2K" || meta.requestedSize === "4K" ? meta.requestedSize : undefined;
  const inspected = inspectImage({
    bytes,
    pixels: decoded,
    decodeError: pixels && !pixels.ok ? pixels.reason : header && header.mime !== "image/png" ? `${header.mime} pixels aren't decoded on the server` : undefined,
    header: header ? { width: header.width, height: header.height } : null,
    category,
    stage,
    meta: requestedSize ? ({ requestedSize, requestedQuality: meta.requestedQuality === "high" ? "high" : "standard" } as never) : null,
    expectedRatio: typeof body.expectedRatio === "string" && RATIO.test(body.expectedRatio) ? body.expectedRatio : undefined,
    placement,
    others,
  });
  const findings: Finding[] = [...inspected.findings];
  if (inspected.grid && placement && category !== "coloring") findings.push(...editorialFindings(inspected.grid, placement));
  if (category !== "coloring" && category !== "sheet") findings.push(...continuityChecklist({ bible, scene, page, pageScene: str(body.pageScene, 600), cast: Array.isArray(body.cast) ? body.cast.filter((c): c is string => typeof c === "string").slice(0, 8) : [] }));
  if (category === "coloring" && decoded) {
    const c = body.coloring && typeof body.coloring === "object" ? (body.coloring as Record<string, unknown>) : {};
    const age: ColoringAge = c.age === "3-5" || c.age === "9+" ? c.age : "6-8";
    const trim = getTrimSize(trimId ?? undefined);
    const longMm = (Math.max(trim.widthPt, trim.heightPt) / 72) * 25.4;
    findings.push(...coloringFindings({ pixels: downscalePixels(decoded), age, style: str(c.style, 60) || undefined, printLongSideMm: longMm, toTrim: Boolean(trimId) }).findings);
  } else if (category === "coloring") findings.push({ code: "coloring.pixels", category: "coloring", result: "not_evaluated", severity: "major", method: "not_evaluated", message: "The coloring checks need a PNG; this picture's pixels weren't decoded here." });

  const provenance = {
    computedBy: "server",
    dHash: inspected.dHash,
    width,
    height,
    format: header?.mime ?? null,
    ...(typeof meta.provider === "string" ? { provider: meta.provider.slice(0, 20) } : {}),
    ...(typeof meta.model === "string" ? { model: meta.model.slice(0, 60) } : {}),
    ...(typeof meta.promptVersion === "string" ? { promptVersion: meta.promptVersion.slice(0, 60) } : {}),
    ...(requestedSize ? { requestedSize } : {}),
    placement: placement ? { trimId, layout: placement.layout, ppi: placement.ppi, fit: placement.fit } : null,
    versionsChecked: { bible: Boolean(bibleRef), storyboard: Boolean(storyboardRef) },
  };

  // Keep it: refresh the automatic findings of an existing review; never touch its state.
  const answer = (row: { id?: string; state: string; findings: Finding[] }, persisted: boolean): RunAnswer =>
    ({ status: 200, body: { persisted, review: { id: row.id ?? null, assetId, imageSha256: sha, subject, category, engineVersion: REVIEW_ENGINE_VERSION, bible: bibleRef, storyboard: storyboardRef, state: row.state, findings: row.findings, provenance, previousReviewId: previous?.id ?? null } } });
  if (!persistable) return answer({ state: initialState(findings), findings }, false);
  const { data: existing, error: readError } = await db.from("image_quality_reviews").select("id, state, findings").eq("asset_id", assetId).eq("engine_version", REVIEW_ENGINE_VERSION).maybeSingle();
  if (readError) return isMissingTable(readError.message) ? answer({ state: initialState(findings), findings }, false) : fail("The review couldn't be saved — try again.", 503);
  if (existing) {
    const row = existing as { id: string; state: string; findings: unknown };
    const merged = mergeFindings(findings, cleanFindings(row.findings));
    const { error } = await db.from("image_quality_reviews").update({ findings: merged, provenance, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) return fail("The review couldn't be saved — try again.", 503);
    return answer({ id: row.id, state: row.state, findings: merged }, true);
  }
  const { data: inserted, error } = await db
    .from("image_quality_reviews")
    .insert({ session_id: sessionId, subject, asset_id: assetId, image_sha256: sha, category, engine_version: REVIEW_ENGINE_VERSION, bible: bibleRef, storyboard: storyboardRef, findings, provenance, previous_review_id: previous?.id ?? null })
    .select("id, state, findings")
    .single();
  if (error || !inserted) return isMissingTable(error?.message ?? "") ? answer({ state: initialState(findings), findings }, false) : fail("The review couldn't be saved — try again.", 503);
  const row = inserted as { id: string; state: string; findings: unknown };
  return answer({ id: row.id, state: row.state, findings: cleanFindings(row.findings) }, true);
}
