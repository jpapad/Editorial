"use client";

// The studio's side of the quality review (Pagewright 2.0, phase 1E.5):
// ask the server to inspect a stored picture (/api/quality-review — no AI,
// no cost), read a book's reviews and their decision log, and record a
// person's decision (sql/21: the database checks it — a hard technical
// failure can't be approved or overridden, open findings need a reason —
// and moves the state itself). Plus the targeted instruction a correction
// request turns into for "Edit with words": prepared, never sent — drawing
// again is always the person's own click on the paid button.

import { supabase } from "@/lib/supabase/client";
import type { ImageMeta } from "@/lib/imageAsset";
import { cleanFindings, type Decision, type Finding, type QualityReview, type ReviewCategory, type ReviewState } from "@/lib/qualityReview";

export const REVIEWS_MISSING = "Saving quality reviews isn't set up yet (sql/21_quality_reviews.sql) — the findings are shown but not kept.";
const isMissing = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);

export interface InspectRequest {
  assetId: string;
  subject: string;
  category: ReviewCategory;
  stage: "draft" | "final" | "reference";
  sessionId?: string | null;
  page?: number;
  layout?: { trimId: string; layout: string; textPlace: string; composition?: string } | null;
  expectedRatio?: string;
  meta?: Partial<Pick<ImageMeta, "provider" | "model" | "requestedSize" | "requestedQuality" | "promptVersion">> | null;
  bible?: { bibleId: string; version: number; fingerprint: string } | null;
  storyboardVersion?: number | null;
  pageScene?: string;
  cast?: string[];
  coloring?: { age: "3-5" | "6-8" | "9+"; style?: string } | null;
}

export interface InspectAnswer {
  persisted: boolean;
  review: QualityReview & { previousReviewId: string | null };
}

const STATES: ReviewState[] = ["unreviewed", "needs_review", "approved", "rejected", "correction_requested"];

export async function inspectPicture(req: InspectRequest, signal?: AbortSignal): Promise<InspectAnswer> {
  const response = await fetch("/api/quality-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req), signal });
  const body = (await response.json().catch(() => null)) as (InspectAnswer & { error?: string }) | null;
  if (!response.ok || !body?.review) throw new Error(body?.error || `HTTP ${response.status}`);
  return { persisted: Boolean(body.persisted), review: { ...body.review, state: STATES.includes(body.review.state) ? body.review.state : "needs_review", findings: cleanFindings(body.review.findings) } };
}

export interface DecisionRow {
  id: number;
  reviewId: string;
  decision: Decision;
  findingCode: string | null;
  reason: string | null;
  annotation: Record<string, unknown> | null;
  resultingState: ReviewState | null;
  createdAt: string;
}

type ReviewRow = { id: string; asset_id: string; image_sha256: string; subject: string; category: ReviewCategory; engine_version: string; bible: unknown; storyboard: unknown; state: ReviewState; findings: unknown; provenance: unknown; previous_review_id: string | null; created_at: string; updated_at: string };
const fromRow = (r: ReviewRow): QualityReview => ({
  id: r.id,
  assetId: r.asset_id,
  imageSha256: r.image_sha256,
  subject: r.subject,
  category: r.category,
  engineVersion: r.engine_version,
  bible: (r.bible as QualityReview["bible"]) ?? null,
  storyboard: (r.storyboard as QualityReview["storyboard"]) ?? null,
  state: STATES.includes(r.state) ? r.state : "needs_review",
  findings: cleanFindings(r.findings),
  provenance: (r.provenance as QualityReview["provenance"]) ?? { computedBy: "server" },
  previousReviewId: r.previous_review_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** A book's reviews (all its pictures, all engine versions — newest first) and their decisions. Null: sql/21 isn't set up. */
export async function loadBookReviews(sessionId: string): Promise<{ reviews: QualityReview[]; decisions: DecisionRow[] } | null> {
  const db = supabase as unknown as { from(t: string): { select(c: string): { eq(k: string, v: string): { order(c: string, o: object): { limit(n: number): PromiseLike<{ data: unknown; error: { message: string } | null }> } }; in(k: string, v: string[]): { order(c: string, o: object): PromiseLike<{ data: unknown; error: { message: string } | null }> } } } };
  const { data, error } = await db.from("image_quality_reviews").select("*").eq("session_id", sessionId).order("updated_at", { ascending: false }).limit(500);
  if (error) {
    if (isMissing(error.message)) return null;
    throw new Error(error.message);
  }
  const reviews = ((data as ReviewRow[]) ?? []).map(fromRow);
  if (!reviews.length) return { reviews, decisions: [] };
  const d = await db.from("image_review_decisions").select("id, review_id, decision, finding_code, reason, annotation, resulting_state, created_at").in("review_id", reviews.map((r) => r.id!)).order("id", { ascending: true });
  if (d.error) throw new Error(d.error.message);
  const decisions = ((d.data as { id: number; review_id: string; decision: Decision; finding_code: string | null; reason: string | null; annotation: Record<string, unknown> | null; resulting_state: ReviewState | null; created_at: string }[]) ?? []).map((x) => ({ id: x.id, reviewId: x.review_id, decision: x.decision, findingCode: x.finding_code, reason: x.reason, annotation: x.annotation, resultingState: x.resulting_state, createdAt: x.created_at }));
  return { reviews, decisions };
}

/** The picture's content hash, from its stored path (public link or private token); null for anything else (embedded, external). */
export function pictureSha(src: string | undefined): string | null {
  const m = /(?:book-images|book-private)\/[0-9a-f-]{36}\/([0-9a-f]{64})\.(?:png|jpg|webp)/.exec(src ?? "");
  return m ? m[1] : null;
}

/**
 * The latest review findings of each picture, by content hash (phase 2:
 * layout suggestions read them; nothing here changes a review). Only the
 * user's own reviews are visible (RLS). Null: sql/21 isn't set up.
 */
export async function loadFindingsByPicture(shas: string[]): Promise<Record<string, Finding[]> | null> {
  const wanted = [...new Set(shas)].slice(0, 200);
  if (!wanted.length) return {};
  const db = supabase as unknown as { from(t: string): { select(c: string): { in(k: string, v: string[]): { order(c: string, o: object): PromiseLike<{ data: unknown; error: { message: string } | null }> } } } };
  const { data, error } = await db.from("image_quality_reviews").select("image_sha256, findings, updated_at").in("image_sha256", wanted).order("updated_at", { ascending: false });
  if (error) {
    if (isMissing(error.message)) return null;
    throw new Error(error.message);
  }
  const out: Record<string, Finding[]> = {};
  for (const r of (data as { image_sha256: string; findings: unknown }[]) ?? []) if (!out[r.image_sha256]) out[r.image_sha256] = cleanFindings(r.findings);
  return out;
}

/** Records a decision; the database checks it and answers with the review's new state (or refuses, with the reason). */
export async function recordDecision(reviewId: string, decision: Decision, extra: { findingCode?: string; reason?: string; annotation?: Record<string, unknown> } = {}): Promise<ReviewState> {
  const row = { review_id: reviewId, decision, finding_code: extra.findingCode ?? null, reason: extra.reason?.trim() || null, annotation: extra.annotation ?? null };
  const db = supabase as unknown as { from(t: string): { insert(r: object): { select(c: string): { single(): PromiseLike<{ data: unknown; error: { message: string } | null }> } } } };
  const { data, error } = await db.from("image_review_decisions").insert(row).select("resulting_state").single();
  if (error) throw new Error(isMissing(error.message) ? REVIEWS_MISSING : error.message);
  const state = (data as { resulting_state: ReviewState }).resulting_state;
  return STATES.includes(state) ? state : "needs_review";
}

/**
 * The words a correction request becomes, for "Edit with words": one line
 * per selected finding, naming what the Bible expects. Only text — nothing
 * is drawn until the person presses the (paid) edit button themselves.
 */
export function correctionInstruction(findings: Finding[], note?: string): string {
  const lines = findings.slice(0, 6).map((f) => {
    const ev = (f.evidence ?? {}) as Record<string, unknown>;
    if (f.code.startsWith("char.") && f.code.endsWith(".count")) return `Show exactly the characters listed, each once: ${(ev.names as string[] | undefined)?.join(", ") ?? ""}.`.replace(/: \.$/, ".");
    if (typeof ev.trait === "string") return `Keep ${ev.trait} exactly as on the model sheet.`;
    if (typeof ev.state === "string") return `Show it ${ev.state}.`;
    if (typeof ev.notYet === "string") return `It must not be ${ev.notYet} yet on this page.`;
    if (f.code === "edit.text_zone") return "Keep the text area calm and simple — plain sky or background, no detail there — leave everything else unchanged.";
    if (f.code === "edit.gutter") return "Move faces and important objects away from the centre fold.";
    if (f.code === "tech.outer_band") return "Fill the whole picture edge to edge — no border, frame or book mock-up.";
    return f.message.replace(/\s*\(heuristic\)\.?$/, ".");
  });
  const extra = note?.trim() ? [note.trim()] : [];
  return [...lines, ...extra, "Change nothing else."].join(" ").slice(0, 600);
}
