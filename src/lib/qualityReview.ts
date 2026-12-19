// A picture's quality review (Pagewright 2.0, phase 1E.2): a versioned
// record tied to ONE stored picture (its storage id and sha256) and to the
// Bible and storyboard versions it was judged against. Findings say how they
// were reached — automatic (measured), heuristic (a statistic that hints),
// manual (a person's judgment) or not evaluated — and missing evidence is
// never a pass. A picture being generated is not a picture being approved:
// the review's state is separate from the job's. Decisions are an
// append-only log (sql/21) and change the state only through these rules,
// which the database trigger enforces too. Pure: no I/O.

export const REVIEW_ENGINE_VERSION = "qc-2026.12.1";

export type ReviewCategory = "picture-book" | "coloring" | "cover" | "sheet";
export type FindingCategory = "technical" | "character" | "environment" | "object" | "editorial" | "coloring";
export type FindingResult = "not_evaluated" | "passed" | "warning" | "failed" | "needs_human";
export type Severity = "info" | "minor" | "major" | "critical";
export type Method = "automatic" | "heuristic" | "manual" | "not_evaluated";
export type ReviewState = "unreviewed" | "needs_review" | "approved" | "rejected" | "correction_requested";
export type Decision = "approve" | "reject" | "request_correction" | "review_again" | "override" | "annotate";
/** A person's answer to a manual (semantic) item. "obscured" is not "missing". */
export type HumanAnswer = "present" | "missing" | "obscured" | "wrong" | "not_applicable";

export interface Finding {
  /** Stable within the engine version ("tech.decode", "char.pip.mark", …). */
  code: string;
  category: FindingCategory;
  result: FindingResult;
  severity: Severity;
  method: Method;
  /** Plain words: what was found, or what to look for. */
  message: string;
  /** What it rests on: measured numbers, the rule it comes from, a region. */
  evidence?: Record<string, unknown>;
  /** A technical failure no artistic approval may bypass. */
  hard?: boolean;
  /** For a manual item: can it be seen in this picture at all? */
  observability?: "expected" | "may_be_hidden";
  /** A person's answer, for a manual item. */
  human?: { answer: HumanAnswer; note?: string; at: string };
  /** A person overrode this (non-hard) finding, with a reason. */
  overridden?: { reason: string; at: string };
}

export interface ReviewProvenance {
  provider?: string;
  model?: string;
  promptVersion?: string;
  requestedSize?: string;
  deliveredSize?: string;
  width?: number;
  height?: number;
  referenceIds?: string[];
  createdAt?: string;
  /** Who computed the automatic findings and where ("server"). */
  computedBy: string;
}

export interface VersionRef {
  id: string;
  version: number;
  fingerprint: string;
}

export interface QualityReview {
  id?: string;
  assetId: string;
  imageSha256: string;
  subject: string;
  category: ReviewCategory;
  engineVersion: string;
  bible: VersionRef | null;
  storyboard: VersionRef | null;
  state: ReviewState;
  findings: Finding[];
  provenance: ReviewProvenance;
  previousReviewId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface DecisionEntry {
  decision: Decision;
  findingCode?: string | null;
  reason?: string | null;
  annotation?: Record<string, unknown> | null;
  createdAt?: string;
}

const ASSET = /^(book-images|book-private)\/([0-9a-f-]{36})\/([0-9a-f]{64})\.(png|jpg|webp)$/;

/** The sha256 inside a stored picture's id (the id IS the hash of its bytes). */
export function assetSha(assetId: string): string | null {
  return ASSET.exec(assetId)?.[3] ?? null;
}
/** The owner folder of a stored picture. */
export function assetOwner(assetId: string): string | null {
  return ASSET.exec(assetId)?.[2] ?? null;
}

/**
 * New automatic findings merged with what a person already said on the
 * same picture: manual answers and overrides are kept (by code); automatic
 * findings are replaced by the fresh measurement.
 */
export function mergeFindings(fresh: Finding[], previous: Finding[] | null | undefined): Finding[] {
  const old = new Map((previous ?? []).map((f) => [f.code, f]));
  return fresh.map((f) => {
    const was = old.get(f.code);
    if (!was) return f;
    const human = f.method === "manual" && was.human ? { human: was.human, result: resultFromAnswer(was.human.answer, f) } : {};
    const overridden = !f.hard && was.overridden ? { overridden: was.overridden } : {};
    return { ...f, ...human, ...overridden };
  });
}

/** A manual item's result once a person answered it. "obscured" stays undecided — it isn't missing. */
export function resultFromAnswer(answer: HumanAnswer, f: Pick<Finding, "result">): FindingResult {
  switch (answer) {
    case "present":
    case "not_applicable":
      return "passed";
    case "missing":
    case "wrong":
      return "failed";
    case "obscured":
      return "not_evaluated";
    default:
      return f.result;
  }
}

/** Findings a person still has to look at: failures, warnings, "needs a person", and manual checks nobody has
 *  answered yet (missing evidence is never a pass). A manual answer of "obscured" closes the item without passing it. */
export function openFindings(findings: Finding[]): Finding[] {
  return findings.filter((f) => !f.overridden && (f.result === "failed" || f.result === "warning" || f.result === "needs_human" || (f.method === "manual" && f.result === "not_evaluated" && !f.human)));
}
export const hardFailures = (findings: Finding[]) => findings.filter((f) => f.hard && f.result === "failed");

/** The state a fresh inspection gives (before any decision): anything open needs a person. */
export function initialState(findings: Finding[]): ReviewState {
  return openFindings(findings).length ? "needs_review" : "unreviewed";
}

export type DecisionCheck = { ok: true; state: ReviewState } | { ok: false; error: string };

/**
 * What a decision does to a review (mirrored by the sql/21 trigger):
 *  * approve — refused while a hard technical failure stands; with anything
 *    else still open it needs a reason (the person's explicit judgment);
 *  * override — one non-hard finding, with a reason (never a hard one);
 *  * reject / request_correction — always allowed (correction needs a word on what);
 *  * review_again — back to needs_review; annotate — no state change.
 */
export function applyDecision(review: Pick<QualityReview, "state" | "findings">, d: DecisionEntry): DecisionCheck {
  const reason = (d.reason ?? "").trim();
  switch (d.decision) {
    case "approve": {
      if (hardFailures(review.findings).length) return { ok: false, error: "A technical failure can't be approved: the picture must be fixed or redrawn." };
      if (openFindings(review.findings).length && reason.length < 3) return { ok: false, error: "Some findings are still open: say why the picture is approved anyway." };
      return { ok: true, state: "approved" };
    }
    case "override": {
      const f = review.findings.find((x) => x.code === d.findingCode);
      if (!f) return { ok: false, error: "No such finding." };
      if (f.hard) return { ok: false, error: "A technical failure can't be overridden." };
      if (reason.length < 3) return { ok: false, error: "An override needs a reason." };
      return { ok: true, state: review.state };
    }
    case "reject":
      return { ok: true, state: "rejected" };
    case "request_correction":
      if (reason.length < 3 && !d.findingCode) return { ok: false, error: "Say what to correct." };
      return { ok: true, state: "correction_requested" };
    case "review_again":
      return { ok: true, state: "needs_review" };
    case "annotate":
      return { ok: true, state: review.state };
    default:
      return { ok: false, error: "Unknown decision." };
  }
}

/**
 * Whether a review still speaks for the picture in the book: the same
 * picture (hash), the same Bible and storyboard versions. A different
 * picture never inherits an approval.
 */
export function reviewStatus(review: Pick<QualityReview, "imageSha256" | "bible" | "storyboard" | "engineVersion">, current: { assetId: string | null; bible: VersionRef | null; storyboard: VersionRef | null }): "current" | "other_image" | "stale_versions" | "stale_engine" {
  if (!current.assetId || assetSha(current.assetId) !== review.imageSha256) return "other_image";
  const same = (a: VersionRef | null, b: VersionRef | null) => (!a && !b) || Boolean(a && b && a.id === b.id && a.version === b.version && a.fingerprint === b.fingerprint);
  if (!same(review.bible, current.bible) || !same(review.storyboard, current.storyboard)) return "stale_versions";
  if (review.engineVersion !== REVIEW_ENGINE_VERSION) return "stale_engine";
  return "current";
}

export interface BookProgress {
  total: number;
  approved: number;
  open: number;
  rejected: number;
  correction: number;
  unreviewed: number;
  hard: number;
}

/** A book's review progress, over the pictures it will print (an absent or stale review counts as unreviewed). */
export function bookProgress(items: { review: Pick<QualityReview, "state" | "findings"> | null; current: boolean }[]): BookProgress {
  const p: BookProgress = { total: items.length, approved: 0, open: 0, rejected: 0, correction: 0, unreviewed: 0, hard: 0 };
  for (const { review, current } of items) {
    if (!review || !current) {
      p.unreviewed++;
      continue;
    }
    if (hardFailures(review.findings).length) p.hard++;
    if (review.state === "approved") p.approved++;
    else if (review.state === "rejected") p.rejected++;
    else if (review.state === "correction_requested") p.correction++;
    else if (review.state === "needs_review") p.open++;
    else p.unreviewed++;
  }
  return p;
}

/**
 * The professional workflow's final-approval guard (only for books with an
 * approved storyboard — legacy books are never gated): blocked by rejected
 * pictures, requested corrections or hard failures; a warning for pictures
 * nobody reviewed yet.
 */
export function finalGate(p: BookProgress): { block: boolean; warn: boolean } {
  return { block: p.rejected + p.correction + p.hard > 0, warn: p.unreviewed + p.open > 0 };
}

/** Only well-formed findings survive a round trip through the database or the browser. */
export function cleanFindings(raw: unknown): Finding[] {
  if (!Array.isArray(raw)) return [];
  const one = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return raw.slice(0, 200).flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const f = x as Record<string, unknown>;
    if (typeof f.code !== "string" || typeof f.message !== "string") return [];
    const human = f.human && typeof f.human === "object" ? (f.human as Record<string, unknown>) : null;
    const ov = f.overridden && typeof f.overridden === "object" ? (f.overridden as Record<string, unknown>) : null;
    return [
      {
        code: f.code.slice(0, 80),
        category: one(f.category, ["technical", "character", "environment", "object", "editorial", "coloring"] as const, "technical"),
        result: one(f.result, ["not_evaluated", "passed", "warning", "failed", "needs_human"] as const, "not_evaluated"),
        severity: one(f.severity, ["info", "minor", "major", "critical"] as const, "info"),
        method: one(f.method, ["automatic", "heuristic", "manual", "not_evaluated"] as const, "not_evaluated"),
        message: f.message.slice(0, 500),
        ...(f.evidence && typeof f.evidence === "object" ? { evidence: f.evidence as Record<string, unknown> } : {}),
        ...(f.hard === true ? { hard: true } : {}),
        ...(f.observability === "expected" || f.observability === "may_be_hidden" ? { observability: f.observability } : {}),
        ...(human && typeof human.at === "string" ? { human: { answer: one(human.answer, ["present", "missing", "obscured", "wrong", "not_applicable"] as const, "obscured"), ...(typeof human.note === "string" ? { note: human.note.slice(0, 500) } : {}), at: human.at.slice(0, 40) } } : {}),
        ...(ov && typeof ov.reason === "string" && typeof ov.at === "string" ? { overridden: { reason: ov.reason.slice(0, 500), at: ov.at.slice(0, 40) } } : {}),
      } satisfies Finding,
    ];
  });
}
