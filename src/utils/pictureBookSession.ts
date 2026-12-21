// An unfinished picture book, as kept in picture_book_sessions (sql/17):
// the studio's choices, the approved plan, every picture by reference with
// its measured metadata, and each job's state — so it can be closed and
// resumed without losing paid work. Also: the job keys that keep a picture
// from being paid for twice, and the check that a book has every picture
// its plan needs before it is made. Pure: no I/O.

import { COVER_SCENE_MAX, parsePictureBookPlan, type PictureBookPlan } from "@/services/pictureBook";
import { parseImageMeta, type ImageMeta } from "@/lib/imageAsset";
import type { Art } from "@/utils/pictureBookLayout";
import { cleanSnapshot, type StyleOverrides, type StyleSnapshot } from "@/lib/styleLibrary";
import { cleanBibleOverrides, cleanBibleSnapshot, type BibleOverrides, type BibleSnapshot } from "@/lib/visualBible";
import { cleanStoryboardState, type StoryboardState } from "@/lib/artDirection";

export const SESSION_VERSION = 1;
/** The cover's index among the pictures (story pages are 0…n-1). */
export const COVER = -1;

/** A picture of the book: where it is, its size, and — when the server measured it — what it really is. */
export type PicArt = Art & { asset?: { id: string; private: boolean }; meta?: ImageMeta };

export type JobStatus = "queued" | "running" | "done" | "failed";
export interface JobState {
  status: JobStatus;
  error?: string;
  /** Whether the provider may have done (and billed) the failed attempt (phase 1E.1). */
  outcome?: "not_started" | "unknown" | "completed_without_image";
  /** The server needs the user's explicit "draw again" before this key is tried again (an unknown outcome). */
  authorize?: boolean;
}

/** Only what a failed job may keep about its failure. */
function failureFields(j: { outcome?: unknown; authorize?: unknown }): Pick<JobState, "outcome" | "authorize"> {
  const outcome = j.outcome === "not_started" || j.outcome === "unknown" || j.outcome === "completed_without_image" ? j.outcome : undefined;
  return { ...(outcome ? { outcome } : {}), ...(j.authorize === true ? { authorize: true } : {}) };
}

export interface SessionSetup {
  source: "own" | "library";
  idea: string;
  taleId: string | null;
  storyLang: string;
  age: string;
  pageCount: number;
  styleId: string;
  paletteId: string;
  trimId: string;
  storyFont: string;
  titleFont: string;
  emphasisColor: string;
  author: string;
  lang2: string;
  heroOn: boolean;
  heroName: string;
  heroLook: string;
  seriesId: string | null;
  narrate: boolean;
  /** The style frozen when the story was written (null before, or for an old session). */
  styleSnapshot: StyleSnapshot | null;
  /** This book's own adjustments to its style. */
  styleOverrides: StyleOverrides;
  /**
   * The Visual Bible version this book uses, frozen (phase 1C) — null: no
   * Bible, every prompt exactly as before. Editing or approving the reusable
   * Bible never changes it; applying a newer version is an explicit action.
   */
  bible: BibleSnapshot | null;
  /** This book's own changes to its Bible (never written back to the Bible). */
  bibleOverrides: BibleOverrides | null;
  /** The edition: a digital book (the default: a themed digital PDF) or a print book (bleed, saddle-stitch rules). */
  output?: "digital" | "print";
  /** The professional edition (Visual Bible and approved storyboard before drawing) or quick creation; absent: quick (an older book). */
  creation?: "pro" | "quick";
  /** The editorial theme a digital book is laid out in (lib/typography.ts DESIGN_PRESETS). */
  themeId?: string;
  /** A digital book's opening pages (assembleEditorialBook frontMatter). */
  frontMatter?: "full" | "compact" | "compact-no-title";
  /** A digital book's closing page shows the cover picture small. */
  closingArt?: boolean;
}

export type SessionStep = "story" | "cast" | "drafts";

export interface SessionState {
  v: number;
  step: SessionStep;
  setup: SessionSetup;
  plan: PictureBookPlan | null;
  /** By cast id. */
  sheets: Record<string, PicArt>;
  /** By picture index (COVER, 0…). */
  drafts: Record<number, PicArt>;
  finals: Record<number, PicArt>;
  /** "sheet:<castId>", "draft:<i>", "final:<i>". */
  jobs: Record<string, JobState>;
  /** How many deliberate redraws each picture has had (part of its job key). */
  attempts: Record<string, number>;
  /**
   * The art direction (phase 1D): the storyboard being edited and the
   * approved version in force (sql/20). Absent in an older session: no
   * storyboard, every picture as before.
   */
  storyboard?: StoryboardState;
}

// ---------------------------------------------------------------- job keys

/** The ledger key of one picture: the same key never pays twice; a redraw bumps `attempt`. */
export function jobKey(sessionId: string, kind: "sheet" | "page" | "final" | "edit", target: string | number, attempt: number): string {
  const t = typeof target === "number" ? (target === COVER ? "cover" : `p${target}`) : target.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 40) || "x";
  return `${sessionId.replace(/[^A-Za-z0-9_]/g, "").slice(0, 64)}:${kind}:${t}:${Math.max(0, Math.floor(attempt)) % 10_000}`;
}

/** The attempts counter's name for a picture. */
export const attemptName = (kind: "sheet" | "page" | "final" | "edit", target: string | number) => `${kind}:${target}`;

// ---------------------------------------------------------------- completeness

export interface BookCheck {
  ok: boolean;
  /** Picture indexes with no picture at all (COVER first, then pages in order). */
  missing: number[];
  /** Pages kept as drafts although finals were made for others. */
  draftsOnly: number[];
}

/**
 * Commercial production makes the whole approved plan: the cover and every
 * story page must have a picture. Nothing is silently left out.
 */
export function checkBook(plan: Pick<PictureBookPlan, "pages">, drafts: Record<number, unknown>, finals: Record<number, unknown>): BookCheck {
  const all = [COVER, ...plan.pages.map((_, i) => i)];
  const missing = all.filter((i) => !finals[i] && !drafts[i]);
  const anyFinal = all.some((i) => finals[i]);
  const draftsOnly = anyFinal ? all.filter((i) => drafts[i] && !finals[i]) : [];
  return { ok: plan.pages.length > 0 && missing.length === 0, missing, draftsOnly };
}

/** How far a session got: pictures drawn (draft or final) of those the book needs. */
export function sessionProgress(state: Pick<SessionState, "plan" | "drafts" | "finals">): { done: number; total: number } {
  if (!state.plan) return { done: 0, total: 0 };
  const all = [COVER, ...state.plan.pages.map((_, i) => i)];
  return { done: all.filter((i) => state.drafts[i] || state.finals[i]).length, total: all.length };
}

// ---------------------------------------------------------------- storing

/** Only stored pictures are kept: an inline (data URL) picture would bloat the row, so it is dropped and drawn again. */
function keepArt(a: PicArt | undefined): PicArt | null {
  if (!a || typeof a.src !== "string" || a.src.startsWith("data:") || !(a.width > 0 && a.height > 0)) return null;
  return { src: a.src.slice(0, 2000), width: a.width, height: a.height, ...(a.asset ? { asset: a.asset } : {}), ...(a.meta ? { meta: a.meta } : {}) };
}

function keepAll<K extends string | number>(map: Record<K, PicArt>): Record<string, PicArt> {
  const out: Record<string, PicArt> = {};
  for (const [k, v] of Object.entries(map) as [string, PicArt][]) {
    const kept = keepArt(v);
    if (kept) out[k] = kept;
  }
  return out;
}

/**
 * The row's state. Never the child's photo (it isn't part of the state at
 * all); jobs that were running come back as queued — they are picked up
 * again under the same key, so a picture that finished meanwhile isn't paid
 * for twice.
 */
export function serializeSession(state: SessionState): SessionState {
  const jobs: Record<string, JobState> = {};
  for (const [k, j] of Object.entries(state.jobs)) jobs[k] = j.status === "running" ? { status: "queued" } : { status: j.status, ...(j.error ? { error: j.error.slice(0, 300) } : {}), ...(j.status === "failed" ? failureFields(j) : {}) };
  return {
    v: SESSION_VERSION,
    step: state.step,
    setup: { ...state.setup, idea: state.setup.idea.slice(0, 6000) },
    plan: state.plan,
    sheets: keepAll(state.sheets),
    drafts: keepAll(state.drafts) as unknown as Record<number, PicArt>,
    finals: keepAll(state.finals) as unknown as Record<number, PicArt>,
    jobs,
    attempts: state.attempts,
    ...(state.storyboard && (state.storyboard.draft || state.storyboard.approved) ? { storyboard: state.storyboard } : {}),
  };
}

const str = (v: unknown, fallback: string, max = 200) => (typeof v === "string" ? v.slice(0, max) : fallback);

function parseArt(raw: unknown): PicArt | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const width = Number(a.width);
  const height = Number(a.height);
  if (typeof a.src !== "string" || !/^https?:\/\//.test(a.src) || !(width > 0 && height > 0)) return null;
  const asset = a.asset && typeof a.asset === "object" && typeof (a.asset as { id?: unknown }).id === "string" ? { id: String((a.asset as { id: string }).id).slice(0, 200), private: (a.asset as { private?: unknown }).private === true } : undefined;
  const meta = parseImageMeta(a.meta) ?? undefined;
  return { src: a.src, width, height, ...(asset ? { asset } : {}), ...(meta ? { meta } : {}) };
}

function parseArtMap(raw: unknown, numeric: boolean): Record<string, PicArt> {
  const out: Record<string, PicArt> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (numeric && !/^-?\d{1,3}$/.test(k)) continue;
    const art = parseArt(v);
    if (art) out[k] = art;
  }
  return out;
}

/** A plan as it was kept (bubbles as {who, text}) back through the plan's own cleaner. */
function parsePlan(raw: unknown): PictureBookPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as { pages?: unknown };
  try {
    const pages = (Array.isArray(p.pages) ? p.pages : []).map((pg) => {
      const page = (pg && typeof pg === "object" ? pg : {}) as Record<string, unknown>;
      const bubble = page.bubble && typeof page.bubble === "object" ? (page.bubble as { who?: unknown; text?: unknown }) : null;
      // A page left empty while editing still holds its place: pictures are kept by page index.
      const filled = (v: unknown) => (typeof v === "string" && v.trim() ? v : "…");
      return { ...page, text: filled(page.text), scene: filled(page.scene), bubble: bubble ? bubble.text : "", bubbleBy: bubble ? bubble.who : "" };
    });
    const plan = parsePictureBookPlan({ ...p, pages });
    // The person's cover note (phase 4) is theirs, not the planner's: kept as written, within the studio's limit.
    const cover = (raw as { coverScene?: unknown }).coverScene;
    const withCover = typeof cover === "string" && cover.trim() ? { ...plan, coverScene: cover.slice(0, COVER_SCENE_MAX) } : plan;
    return plan.pages.length === pages.length ? withCover : null;
  } catch {
    return null;
  }
}

function cleanOverrides(raw: unknown): StyleOverrides {
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  const line = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 10).map((x) => x.slice(0, 300)) : undefined);
  const out: StyleOverrides = { masterPrompt: line(o.masterPrompt, 1200), negative: list(o.negative), lighting: line(o.lighting, 300), texture: line(o.texture, 300), composition: list(o.composition), palette: line(o.palette, 300) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as StyleOverrides;
}

/** A stored state, cleaned: anything malformed is dropped rather than trusted. Null when it isn't a session at all. */
export function parseSession(raw: unknown): SessionState | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const setup = (s.setup && typeof s.setup === "object" ? s.setup : {}) as Record<string, unknown>;
  const plan = parsePlan(s.plan);
  const jobs: Record<string, JobState> = {};
  if (s.jobs && typeof s.jobs === "object") {
    for (const [k, v] of Object.entries(s.jobs as Record<string, unknown>)) {
      const j = (v && typeof v === "object" ? v : {}) as { status?: unknown; error?: unknown; outcome?: unknown; authorize?: unknown };
      if (!/^(sheet|draft|final):[A-Za-z0-9_-]{1,40}$/.test(k)) continue;
      const status = j.status === "done" || j.status === "failed" ? j.status : "queued";
      jobs[k] = { status, ...(typeof j.error === "string" ? { error: j.error.slice(0, 300) } : {}), ...(status === "failed" ? failureFields(j) : {}) };
    }
  }
  const attempts: Record<string, number> = {};
  if (s.attempts && typeof s.attempts === "object") {
    for (const [k, v] of Object.entries(s.attempts as Record<string, unknown>)) if (typeof v === "number" && v >= 0 && v < 10_000 && k.length <= 60) attempts[k] = Math.floor(v);
  }
  const ids = new Set(plan?.cast.map((c) => c.id) ?? []);
  const sheets = Object.fromEntries(Object.entries(parseArtMap(s.sheets, false)).filter(([k]) => ids.has(k)));
  const step: SessionStep = s.step === "cast" || s.step === "drafts" ? s.step : "story";
  return {
    v: SESSION_VERSION,
    step: plan ? step : "story",
    setup: {
      source: setup.source === "library" ? "library" : "own",
      idea: str(setup.idea, "", 6000),
      taleId: typeof setup.taleId === "string" ? setup.taleId.slice(0, 60) : null,
      storyLang: str(setup.storyLang, "el", 8),
      age: str(setup.age, "3-5", 8),
      pageCount: Number.isFinite(Number(setup.pageCount)) ? Number(setup.pageCount) : 12,
      styleId: str(setup.styleId, "watercolor", 60),
      paletteId: str(setup.paletteId, "", 60),
      trimId: str(setup.trimId, "8.5x8.5", 20),
      storyFont: str(setup.storyFont, "", 120),
      titleFont: str(setup.titleFont, "", 120),
      emphasisColor: /^#[0-9a-f]{6}$/i.test(String(setup.emphasisColor)) ? String(setup.emphasisColor) : "#c2410c",
      author: str(setup.author, "", 60),
      lang2: str(setup.lang2, "", 8),
      heroOn: setup.heroOn === true,
      heroName: str(setup.heroName, "", 30),
      heroLook: str(setup.heroLook, "", 200),
      seriesId: typeof setup.seriesId === "string" ? setup.seriesId.slice(0, 40) : null,
      narrate: setup.narrate !== false,
      styleSnapshot: cleanSnapshot(setup.styleSnapshot),
      styleOverrides: cleanOverrides(setup.styleOverrides),
      ...bibleOf(setup),
      output: setup.output === "print" ? "print" : "digital",
      creation: setup.creation === "pro" ? "pro" : "quick",
      themeId: str(setup.themeId, "classic-storybook", 40),
      frontMatter: setup.frontMatter === "compact" || setup.frontMatter === "compact-no-title" ? setup.frontMatter : "full",
      closingArt: setup.closingArt !== false,
    },
    plan,
    sheets,
    drafts: parseArtMap(s.drafts, true) as unknown as Record<number, PicArt>,
    finals: parseArtMap(s.finals, true) as unknown as Record<number, PicArt>,
    jobs,
    attempts,
    storyboard: plan ? cleanStoryboardState(s.storyboard) : { draft: null, approved: null },
  };
}

/** A session's Bible and the book's overrides, cleaned (none in an older session). */
function bibleOf(setup: Record<string, unknown>): Pick<SessionSetup, "bible" | "bibleOverrides"> {
  const bible = cleanBibleSnapshot(setup.bible);
  return { bible, bibleOverrides: bible ? cleanBibleOverrides(setup.bibleOverrides, bible.content) : null };
}
