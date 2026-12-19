// The art direction of a picture book (Pagewright 2.0, phase 1D): a
// storyboard with one scene direction per story page — its narrative
// purpose, shot type, camera, composition, focal point, planes, light,
// time and weather, and which characters, place and objects (by the Visual
// Bible's stable ids) are in it. Canonical looks are never copied in: they
// stay in the Bible (lib/visualBible.ts) and the prompt takes them there.
//
//   * proposeStoryboard(): a deterministic first plan for the whole book,
//     looking at the sequence (no three pages alike unless on purpose);
//   * continuityReport(): deterministic checks — unknown ids, unapproved
//     changes, contradicting colors or times, impossible compositions;
//   * compositionGeometry(): the picture's shape, safe area, text zone,
//     subject zone, focal point and fold — for the prompt now, and for the
//     layout and PDF engines later (phases 2 and 3);
//   * snapshots: an approved storyboard is frozen (sql/20) and fingerprinted.
// Pure — no I/O.

import { pageLayout, shot as cleanShot, textPlace as cleanTextPlace, type PageLayout, type Shot, type TextPlace } from "@/lib/pictureBookStyles";
import { artRatio } from "@/utils/pictureBookAssemble";
import { getTrimSize } from "@/utils/trimSizes";
import { BIBLE_LIMITS, fingerprint64, mentions, selectForPage, validEntityId, type BibleContent } from "@/lib/visualBible";

export const DIRECTION_SCHEMA_VERSION = 1;
/** Recorded with every picture drawn under an approved art direction. */
export const DIRECTION_PROMPT_VERSION = "pb-direction-2026.12.2";
export const MAX_SCENES = 32;

export const SCENE_KINDS = ["establishing", "medium", "close-up", "portrait", "over-shoulder", "interaction", "action", "detail", "transition", "quiet", "climax", "closing"] as const;
export type SceneKind = (typeof SCENE_KINDS)[number];
export const PURPOSES = ["opening", "setup", "problem", "rising", "turning", "climax", "resolution", "closing", "transition"] as const;
export type Purpose = (typeof PURPOSES)[number];
export const CAMERAS = ["eye-level", "low", "high", "birds-eye"] as const;
export type Camera = (typeof CAMERAS)[number];
export const COMPOSITIONS = ["thirds", "centered", "diagonal", "symmetrical", "frame", "leading-lines"] as const;
export type Composition = (typeof COMPOSITIONS)[number];
export const DEPTHS = ["shallow", "medium", "deep"] as const;
export type Depth = (typeof DEPTHS)[number];
export const TIMES = ["", "dawn", "morning", "midday", "afternoon", "dusk", "night"] as const;
export type TimeOfDay = (typeof TIMES)[number];
export const WEATHERS = ["", "clear", "cloudy", "rain", "snow", "fog", "wind", "storm"] as const;
export type Weather = (typeof WEATHERS)[number];
export const SCENE_STATUSES = ["draft", "approved", "rejected"] as const;
export type SceneStatus = (typeof SCENE_STATUSES)[number];
export type DirectionCategory = "picture-book" | "coloring";
export type AgeBand = "3-5" | "6-8" | "9+";

/** Kinds a coloring page uses: no cinematic shots. */
export const COLORING_KINDS: readonly SceneKind[] = ["establishing", "medium", "close-up", "detail", "interaction", "quiet", "closing"];

export const DIRECTION_LIMITS = { line: 200, scene: 300, characters: 5, props: BIBLE_LIMITS.propsPerPage, restrictions: 6, variations: 8 } as const;

export interface SceneCharacter {
  id: string;
  pose: string;
  expression: string;
}

/** The page's own fields, captured: an approved plan is self-contained, and a page changed since is noticed. */
export interface SceneFrame {
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
}

export interface SceneDirection {
  /** 1-based story page. */
  page: number;
  purpose: Purpose;
  kind: SceneKind;
  /** A short description for the storyboard card (the picture's narrative stays the page's own scene). */
  summary: string;
  tone: string;
  characters: SceneCharacter[];
  interaction: string;
  location: string | null;
  props: string[];
  /** The Bible's approved states and exceptions in force on this page (derived, for display and provenance). */
  variations: string[];
  time: TimeOfDay;
  weather: Weather;
  camera: Camera;
  composition: Composition;
  focal: string;
  foreground: string;
  middleground: string;
  background: string;
  lighting: string;
  depth: Depth;
  restrictions: string[];
  /** A deliberate repetition of the previous pages' shot (a refrain): not flagged. */
  repeatOk: boolean;
  status: SceneStatus;
  frame: SceneFrame;
}

export interface Storyboard {
  schema: number;
  category: DirectionCategory;
  /** The trim size the geometry is computed for. */
  trim: string;
  /** The Visual Bible version this storyboard was planned against (null: none). */
  bible: { id: string; version: number; fingerprint: string } | null;
  scenes: SceneDirection[];
}

export interface StoryboardSnapshot {
  /** The book's session (sql/17) — the storyboard belongs to one book. */
  sessionId: string;
  version: number;
  fingerprint: string;
  content: Storyboard;
}

/** What a session keeps: the editable draft and the approved version in force. */
export interface StoryboardState {
  draft: Storyboard | null;
  approved: StoryboardSnapshot | null;
}

/** The page fields the engine reads (a PictureBookPage, structurally). */
export interface DirectedPage {
  scene: string;
  text?: string;
  cast: readonly string[];
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
}

// ---------------------------------------------------------------- cleaning

const L = DIRECTION_LIMITS;
const line = (v: unknown, max: number = L.line) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const oneOf = <T extends string>(all: readonly T[], v: unknown, fallback: T): T => ((all as readonly unknown[]).includes(v) ? (v as T) : fallback);
const ids = (v: unknown, max: number) => [...new Set(arr(v).filter(validEntityId))].slice(0, max);

/** One scene as received or read back: every field bounded, every enum clamped, ids checked for form. */
export function cleanScene(raw: unknown, page: number): SceneDirection {
  const o = obj(raw);
  const frame = obj(o.frame);
  const seen = new Set<string>();
  const characters: SceneCharacter[] = [];
  for (const c of arr(o.characters)) {
    const x = obj(c);
    if (!validEntityId(x.id) || seen.has(x.id)) continue;
    seen.add(x.id);
    characters.push({ id: x.id, pose: line(x.pose), expression: line(x.expression) });
    if (characters.length >= L.characters) break;
  }
  return {
    page,
    purpose: oneOf(PURPOSES, o.purpose, "rising"),
    kind: oneOf(SCENE_KINDS, o.kind, "medium"),
    summary: line(o.summary, L.scene),
    tone: line(o.tone),
    characters,
    interaction: line(o.interaction),
    location: validEntityId(o.location) ? o.location : null,
    props: ids(o.props, L.props),
    variations: ids(o.variations, L.variations),
    time: oneOf(TIMES, o.time, ""),
    weather: oneOf(WEATHERS, o.weather, ""),
    camera: oneOf(CAMERAS, o.camera, "eye-level"),
    composition: oneOf(COMPOSITIONS, o.composition, "thirds"),
    focal: line(o.focal),
    foreground: line(o.foreground),
    middleground: line(o.middleground),
    background: line(o.background),
    lighting: line(o.lighting),
    depth: oneOf(DEPTHS, o.depth, "medium"),
    restrictions: arr(o.restrictions).map((r) => line(r)).filter(Boolean).slice(0, L.restrictions),
    repeatOk: o.repeatOk === true,
    status: oneOf(SCENE_STATUSES, o.status, "draft"),
    frame: { shot: cleanShot(frame.shot), layout: pageLayout(frame.layout), textPlace: cleanTextPlace(frame.textPlace) },
  };
}

/**
 * A storyboard as received or read back: every field bounded, ids checked
 * for form (their existence is the continuity report's job), pages numbered
 * by position. The key order is fixed, so its JSON is canonical.
 */
export function cleanStoryboard(raw: unknown): Storyboard {
  const o = obj(raw);
  const b = obj(o.bible);
  const bibleVersion = Number(b.version);
  const bible = /^[0-9a-f-]{36}$/.test(String(b.id ?? "")) && Number.isInteger(bibleVersion) && bibleVersion >= 1 && /^[0-9a-f]{16}$/.test(String(b.fingerprint ?? "")) ? { id: String(b.id), version: bibleVersion, fingerprint: String(b.fingerprint) } : null;
  return {
    schema: DIRECTION_SCHEMA_VERSION,
    category: o.category === "coloring" ? "coloring" : "picture-book",
    trim: line(o.trim, 20) || "8.5x8.5",
    bible,
    scenes: arr(o.scenes).slice(0, MAX_SCENES).map((s, i) => cleanScene(s, i + 1)),
  };
}

export const storyboardFingerprint = (sb: Storyboard) => fingerprint64(JSON.stringify(cleanStoryboard(sb)));

/** A snapshot as received or read back: cleaned, its fingerprint recomputed (never trusted as sent). */
export function cleanStoryboardSnapshot(raw: unknown): StoryboardSnapshot | null {
  const o = obj(raw);
  const version = Number(o.version);
  const sessionId = line(o.sessionId, 64);
  if (!/^[0-9a-f-]{36}$/.test(sessionId) || !Number.isInteger(version) || version < 1 || version > 100_000) return null;
  const content = cleanStoryboard(o.content);
  return { sessionId, version, fingerprint: storyboardFingerprint(content), content };
}

export function cleanStoryboardState(raw: unknown): StoryboardState {
  const o = obj(raw);
  return { draft: o.draft && typeof o.draft === "object" ? cleanStoryboard(o.draft) : null, approved: cleanStoryboardSnapshot(o.approved) };
}

export const freezeStoryboard = (sessionId: string, version: number, content: Storyboard): StoryboardSnapshot => {
  const clean = cleanStoryboard(content);
  return { sessionId, version, fingerprint: storyboardFingerprint(clean), content: clean };
};

// ---------------------------------------------------------------- geometry

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CompositionGeometry {
  /** The image-model ratio asked for ("4:3"). */
  ratio: string;
  orientation: "portrait" | "landscape" | "square";
  /** Everything important stays inside (fractions of the picture): trim, bleed and a margin. */
  safe: Box;
  /** Kept calm for the words (null: the words sit outside the picture). */
  textZone: Box | null;
  /** Where the subject goes. */
  subjectZone: Box;
  /** The main focal point's suggested place. */
  focal: { x: number; y: number };
  /** A spread's fold: nothing important here. */
  fold: Box | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const box = (x: number, y: number, w: number, h: number): Box => ({ x: r3(x), y: r3(y), w: r3(w), h: r3(h) });
/** Bleed (9 pt) plus a quarter inch, on a page of `side` points. */
const insetOf = (side: number) => (9 + 18) / side;

/**
 * Where things go on one picture. Pure numbers (fractions of the picture,
 * top-left origin): the prompt turns them into words, and the editorial and
 * PDF engines (phases 2–3) will read them as they are.
 */
export function compositionGeometry(trimId: string, layout: PageLayout, textPlace: TextPlace, composition: Composition = "thirds"): CompositionGeometry {
  const ratio = artRatio(trimId, layout);
  const [rw, rh] = ratio.split(":").map(Number);
  const aspect = rw / rh;
  const orientation = aspect > 1.05 ? "landscape" : aspect < 0.95 ? "portrait" : "square";
  // The picture's printed width in points (a spread covers two pages); its height follows the ratio.
  const widthPt = getTrimSize(trimId).widthPt * (layout === "spread" ? 2 : 1);
  const heightPt = widthPt / aspect;
  const ix = insetOf(widthPt);
  const iy = insetOf(heightPt);
  const safe = box(ix, iy, 1 - 2 * ix, 1 - 2 * iy);
  const words = layout === "full" || layout === "spread";
  const third = 1 / 3;
  const textZone = !words ? null : textPlace === "top" ? box(0, 0, 1, third) : textPlace === "bottom" ? box(0, 1 - third, 1, third) : textPlace === "left" ? box(0, 0, third, 1) : box(1 - third, 0, third, 1);
  const subjectZone = !textZone
    ? safe
    : textPlace === "top"
      ? box(safe.x, third, safe.w, 1 - third - iy)
      : textPlace === "bottom"
        ? box(safe.x, iy, safe.w, 1 - third - iy)
        : textPlace === "left"
          ? box(third, iy, 1 - third - ix, safe.h)
          : box(ix, iy, 1 - third - ix, safe.h);
  const fold = layout === "spread" ? box(0.44, 0, 0.12, 1) : null;
  const centre = { x: subjectZone.x + subjectZone.w / 2, y: subjectZone.y + subjectZone.h / 2 };
  // A thirds composition puts the focal point on the thirds line nearest the subject zone's centre; a spread never on the fold.
  let fx = centre.x;
  if (composition === "thirds" || fold) fx = [third, 2 * third].reduce((best, x) => (x >= subjectZone.x && x <= subjectZone.x + subjectZone.w && Math.abs(x - centre.x) < Math.abs(best - centre.x) ? x : best), fold ? (centre.x < 0.5 ? 0.25 : 0.75) : centre.x);
  if (fold && fx > fold.x && fx < fold.x + fold.w) fx = 0.25;
  return { ratio, orientation, safe, textZone, subjectZone, focal: { x: r3(fx), y: r3(centre.y) }, fold };
}

/** A place on the picture in words ("the lower right"). */
export function placeWords(p: { x: number; y: number }): string {
  const h = p.x < 0.42 ? "left" : p.x > 0.58 ? "right" : "centre";
  const v = p.y < 0.42 ? "upper" : p.y > 0.58 ? "lower" : "middle";
  return v === "middle" && h === "centre" ? "the centre" : v === "middle" ? `the ${h} side` : h === "centre" ? `the ${v} centre` : `the ${v} ${h}`;
}

// ---------------------------------------------------------------- vocabulary

const words = (list: string) => list.split(" ");
const has = (text: string, list: string[]) => list.some((w) => mentions(text, w));

const ACTION = words("run runs running ran jump jumps jumping leap leaps leaping hop hops hopping fly flies flying chase chases race races climb climbs climbing splash splashes slide slides tumble tumbles rush rushes dash dashes swing swings gallop gallops escape escapes");
const TOGETHER = words("hug hugs hugging together gives give hands hand share shares sharing whisper whispers help helps helping meet meets meeting play plays playing dance dances");
const FEELING = words("tear tears cry cries crying sad sadly scared afraid frightened surprised proud worried lonely happy laugh laughs frown frowns gasp gasps wonder smile smiles sigh sighs");
const QUIET = words("sleep sleeps asleep sleeping bed bedtime dream dreams rest rests resting quiet calm still reads reading");

const TIME_WORDS: [TimeOfDay, string[]][] = [
  ["dawn", words("dawn sunrise daybreak")],
  ["morning", words("morning breakfast")],
  ["midday", words("noon midday lunchtime")],
  ["afternoon", words("afternoon")],
  ["dusk", words("dusk sunset evening twilight")],
  ["night", words("night midnight moon moonlight moonlit stars starry nighttime")],
];
const WEATHER_WORDS: [Weather, string[]][] = [
  ["storm", words("storm stormy thunder lightning")],
  ["rain", words("rain raining rainy drizzle puddles")],
  ["snow", words("snow snowy snowing snowflakes")],
  ["fog", words("fog foggy mist misty")],
  ["wind", words("wind windy breeze gust")],
  ["cloudy", words("cloudy clouds overcast")],
  ["clear", words("sunny sunshine")],
];
/** Neighbouring times are not a contradiction ("evening" on a dusk page). */
const NEAR: Record<string, string[]> = { dawn: ["morning"], morning: ["dawn", "midday"], midday: ["morning", "afternoon"], afternoon: ["midday", "dusk"], dusk: ["afternoon", "night"], night: ["dusk"] };

export const timesIn = (text: string): TimeOfDay[] => TIME_WORDS.filter(([, w]) => has(text, w)).map(([t]) => t);
export const weatherIn = (text: string): Weather => WEATHER_WORDS.find(([, w]) => has(text, w))?.[0] ?? "";

const LIGHT: Record<TimeOfDay, string> = {
  "": "",
  dawn: "soft pink-gold dawn light with long, gentle shadows",
  morning: "fresh, clear morning light",
  midday: "bright, even daylight",
  afternoon: "warm afternoon sun",
  dusk: "a warm, low sunset glow with soft blue shadows",
  night: "cool, gentle moonlight with warm pools of lamplight",
};
const WEATHER_LIGHT: Partial<Record<Weather, string>> = { rain: "soft, diffused grey light, wet surfaces gleaming", storm: "muted, dramatic but safe light", fog: "soft, misty light", snow: "soft, bright, cool light" };

const TONE: Record<Purpose, string> = {
  opening: "warm and inviting",
  setup: "curious and cheerful",
  problem: "uneasy, wondering what to do",
  rising: "playful, building momentum",
  turning: "tense but safe",
  climax: "thrilling and triumphant",
  resolution: "relieved and warm",
  closing: "peaceful and cosy",
  transition: "calm, moving on",
};

/** How a shot type is drawn. */
export const KIND_HOW: Record<SceneKind, string> = {
  establishing: "Wide establishing shot: the whole place and its landmarks, the characters small within it.",
  medium: "Medium shot: the characters from head to knees or full body, filling a good part of the picture.",
  "close-up": "Close-up: the main character's face and hands large.",
  portrait: "Emotional portrait: the main character's face large and clear, the feeling unmistakable; a simple background.",
  "over-shoulder": "Over-the-shoulder view: from just behind one character, looking at what they see or at the other character.",
  interaction: "Two or more characters together, facing and responding to each other; their gestures connect them.",
  action: "Action shot: the movement at its most dynamic moment, with a clear direction of travel.",
  detail: "Detail shot: one object or small moment large and clear, everything else simple.",
  transition: "Atmospheric transition: the place and the mood, the characters small or just leaving.",
  quiet: "Quiet, reflective moment: still poses, generous calm space around the characters.",
  climax: "The climax: the most important moment of the story, the biggest and boldest picture of the book.",
  closing: "Closing scene: a gentle, settled ending — the characters at rest, the place calm.",
};
export const CAMERA_HOW: Record<Camera, string> = {
  "eye-level": "Camera at the characters' eye level.",
  low: "Low camera, looking slightly up: the hero feels brave and big.",
  high: "High camera, looking slightly down over the scene.",
  "birds-eye": "Bird's-eye view from high above.",
};
export const COMPOSITION_HOW: Record<Composition, string> = {
  thirds: "Rule of thirds: the focal point on a thirds line, not dead centre.",
  centered: "Centred, calm composition.",
  diagonal: "A strong diagonal leads the eye through the action.",
  symmetrical: "Balanced, symmetrical composition.",
  frame: "Frame within a frame: a doorway, branches or a window frame the subject.",
  "leading-lines": "Leading lines (a path, a stream, a fence) draw the eye to the focal point.",
};
export const DEPTH_HOW: Record<Depth, string> = {
  shallow: "Shallow depth: the subject crisp, the background soft and simple.",
  medium: "Moderate depth: background readable but quieter than the subject.",
  deep: "Deep space: clear foreground, middle ground and background.",
};

/** The shot a kind is drawn at (the page's own `shot` field). */
export const KIND_SHOT: Record<SceneKind, Shot> = {
  establishing: "wide",
  medium: "medium",
  "close-up": "close",
  portrait: "close",
  "over-shoulder": "medium",
  interaction: "medium",
  action: "medium",
  detail: "close",
  transition: "wide",
  quiet: "medium",
  climax: "wide",
  closing: "wide",
};
const CLOSE_KINDS: readonly SceneKind[] = ["close-up", "portrait", "detail"];
const WIDE_KINDS: readonly SceneKind[] = ["establishing", "transition"];

/** A kind and a shot that can't both be true. */
export const kindFitsShot = (kind: SceneKind, s: Shot) => !(CLOSE_KINDS.includes(kind) && s === "wide") && !(WIDE_KINDS.includes(kind) && s === "close");

// ---------------------------------------------------------------- the engine

export interface ProposeOptions {
  category: DirectionCategory;
  age?: AgeBand;
  trim: string;
  bible?: { id: string; version: number; fingerprint: string } | null;
  /** Names by id (the cast's and the Bible's), for focal points and planes. */
  names?: Record<string, string>;
}

/** The story beat of page i of n. */
export function purposeOf(i: number, n: number): Purpose {
  if (i === 0) return "opening";
  if (i === n - 1) return "closing";
  if (n < 4) return "rising";
  const climax = Math.min(n - 2, Math.max(2, Math.round((n - 1) * 0.75)));
  if (i === climax) return "climax";
  if (i === climax - 1 && i > 1) return "turning";
  if (i > climax) return "resolution";
  if (i === 1) return "setup";
  if (i === 2 && n >= 6) return "problem";
  return "rising";
}

function idealKind(purpose: Purpose, page: DirectedPage, castCount: number, category: DirectionCategory): SceneKind {
  const text = `${page.scene} ${page.text ?? ""}`;
  let kind: SceneKind;
  if (purpose === "opening") kind = page.layout === "spot" ? "quiet" : "establishing";
  else if (purpose === "closing") kind = "closing";
  else if (purpose === "climax") kind = "climax";
  else if (has(text, ACTION)) kind = "action";
  else if (castCount >= 2 && has(text, TOGETHER)) kind = "interaction";
  else if (has(text, FEELING)) kind = "portrait";
  else if (has(text, QUIET)) kind = "quiet";
  else if (page.layout === "spot") kind = "detail";
  else if (page.layout === "spread") kind = "establishing";
  else kind = purpose === "resolution" && castCount >= 2 ? "interaction" : "medium";
  return category === "coloring" ? forColoring(kind) : kind;
}

/** The nearest kind a coloring page uses (no cinematic shots). */
export const forColoring = (kind: SceneKind): SceneKind => (COLORING_KINDS.includes(kind) ? kind : kind === "portrait" ? "close-up" : kind === "transition" ? "establishing" : "medium");

function cameraFor(kind: SceneKind, category: DirectionCategory, age?: AgeBand): Camera {
  if (category === "coloring") return kind === "establishing" ? "high" : "eye-level";
  const young = age === "3-5";
  if (kind === "establishing" || kind === "closing") return "high";
  if (kind === "transition") return young ? "high" : "birds-eye";
  if (kind === "climax" || kind === "action") return young ? "eye-level" : "low";
  return "eye-level";
}

const COMPOSITION_OF: Record<SceneKind, Composition> = {
  establishing: "leading-lines",
  medium: "thirds",
  "close-up": "thirds",
  portrait: "thirds",
  "over-shoulder": "thirds",
  interaction: "symmetrical",
  action: "diagonal",
  detail: "centered",
  transition: "leading-lines",
  quiet: "centered",
  climax: "diagonal",
  closing: "frame",
};
const DEPTH_OF = (kind: SceneKind): Depth => (["establishing", "closing", "transition", "climax"].includes(kind) ? "deep" : CLOSE_KINDS.includes(kind) ? "shallow" : "medium");

/** Another kind for a third page in a row (same narrative weight, different picture). */
const ALTERNATIVE: Record<SceneKind, SceneKind> = {
  establishing: "medium",
  medium: "close-up",
  "close-up": "medium",
  portrait: "medium",
  "over-shoulder": "medium",
  interaction: "medium",
  action: "medium",
  detail: "medium",
  transition: "medium",
  quiet: "medium",
  climax: "medium",
  closing: "medium",
};

function feelingOf(text: string): string {
  const found = FEELING.find((w) => mentions(text, w));
  if (!found) return "";
  if (/tear|cry|sad|lonely|sigh/.test(found)) return "tearful, a little sad";
  if (/scared|afraid|frightened|worried|gasp/.test(found)) return "worried, wide-eyed";
  if (/surprised|wonder/.test(found)) return "amazed, wide-eyed";
  if (/proud/.test(found)) return "proud, chin up";
  return "smiling";
}

/** One page's direction, from the page alone (and the previous page's time and place). */
export function proposeScene(page: DirectedPage, i: number, n: number, bible: BibleContent | null, options: ProposeOptions, previous?: SceneDirection): SceneDirection {
  const text = `${page.scene} ${page.text ?? ""}`;
  const names = options.names ?? {};
  const name = (id: string) => names[id] ?? bible?.characters.find((c) => c.id === id)?.name ?? id;
  const purpose = purposeOf(i, n);
  const kind = idealKind(purpose, page, page.cast.length, options.category);
  const sel = bible ? selectForPage(bible, { pageNumber: i + 1, scene: page.scene, cast: page.cast }) : null;
  const location = sel?.location?.id ?? null;
  const sameplace = previous && previous.location && previous.location === location;
  const times = timesIn(text);
  const time: TimeOfDay = times[0] ?? (sameplace ? previous!.time : "");
  const weather: Weather = weatherIn(text) || (sameplace ? previous!.weather : "");
  const coloring = options.category === "coloring";
  const hero = page.cast[0];
  const prop = sel?.props[0];
  const focal =
    kind === "detail" && prop
      ? prop.name
      : kind === "interaction" && page.cast.length >= 2
        ? `${name(page.cast[0])} and ${name(page.cast[1])}${prop ? ` with the ${prop.name}` : ""}`
        : kind === "establishing" || kind === "transition"
          ? (sel?.location?.name ?? (hero ? name(hero) : "the scene"))
          : kind === "closing" && page.cast.length > 1
            ? `${page.cast.map(name).join(", ")} together`
            : hero
              ? CLOSE_KINDS.includes(kind)
                ? `${name(hero)}'s face`
                : name(hero)
              : "the scene";
  const feeling = feelingOf(text);
  const loc = sel?.location;
  return cleanScene(
    {
      purpose,
      kind,
      summary: page.scene.split(/(?<=[.!?])\s/)[0],
      tone: feeling && CLOSE_KINDS.includes(kind) ? feeling.split(",")[0] : TONE[purpose],
      characters: page.cast.map((id, k) => ({ id, pose: "", expression: k === 0 ? feeling : "" })),
      interaction: kind === "interaction" ? "they face each other; their gestures connect them" : "",
      location,
      props: sel?.props.map((p) => p.id) ?? [],
      variations: sel ? [...sel.states.map((s) => s.id), ...sel.exceptions.map((e) => e.id)] : [],
      time,
      weather,
      camera: cameraFor(kind, options.category, options.age),
      composition: coloring ? (kind === "detail" ? "centered" : "thirds") : COMPOSITION_OF[kind],
      focal,
      foreground: kind === "establishing" || kind === "closing" ? "soft framing elements at the edges" : kind === "detail" && prop ? `the ${prop.name}` : "",
      middleground: page.cast.length ? page.cast.map(name).join(", ") : "",
      background: loc ? [loc.name, loc.landmarks[0]].filter(Boolean).join(", ") : "",
      lighting: coloring ? "" : (WEATHER_LIGHT[weather] ?? LIGHT[time]),
      depth: coloring ? "medium" : DEPTH_OF(kind),
      restrictions: [],
      repeatOk: false,
      status: "draft",
      frame: { shot: kindFitsShot(kind, page.shot) ? page.shot : KIND_SHOT[kind], layout: page.layout, textPlace: page.textPlace },
    },
    i + 1,
  );
}

/** Varies the third of three alike pages in a row (kind, then camera) unless it repeats on purpose. */
export function varySequence(scenes: SceneDirection[], category: DirectionCategory, age?: AgeBand): SceneDirection[] {
  const out = scenes.map((s) => ({ ...s }));
  for (let i = 2; i < out.length; i++) {
    const [a, b, c] = [out[i - 2], out[i - 1], out[i]];
    if (c.repeatOk || ["climax", "closing"].includes(c.kind)) continue;
    if (a.kind === c.kind && b.kind === c.kind) {
      let kind = ALTERNATIVE[c.kind];
      if (category === "coloring") kind = forColoring(kind);
      if (kind === "close-up" && !c.characters.length) kind = "detail";
      out[i] = { ...c, kind, camera: cameraFor(kind, category, age), composition: category === "coloring" ? c.composition : COMPOSITION_OF[kind], depth: category === "coloring" ? "medium" : DEPTH_OF(kind), frame: { ...c.frame, shot: kindFitsShot(kind, c.frame.shot) ? c.frame.shot : KIND_SHOT[kind] } };
    } else if (category !== "coloring" && a.camera === c.camera && b.camera === c.camera && c.camera === "eye-level" && age !== "3-5") {
      out[i] = { ...c, camera: "high" };
    }
  }
  return out;
}

/** A first storyboard for the whole book: deterministic, free, every scene a draft. */
export function proposeStoryboard(pages: readonly DirectedPage[], bible: BibleContent | null, options: ProposeOptions): Storyboard {
  const n = Math.min(pages.length, MAX_SCENES);
  const scenes: SceneDirection[] = [];
  for (let i = 0; i < n; i++) scenes.push(proposeScene(pages[i], i, n, bible, options, scenes[i - 1]));
  return cleanStoryboard({ category: options.category, trim: options.trim, bible: options.bible ?? null, scenes: varySequence(scenes, options.category, options.age) });
}

/**
 * The storyboard kept in step with the pages: one scene per page, each
 * scene's characters the page's cast (their poses kept), its frame the
 * page's. A page added gets a proposed scene.
 */
export function alignStoryboard(sb: Storyboard, pages: readonly DirectedPage[], bible: BibleContent | null, options: ProposeOptions): Storyboard {
  const n = Math.min(pages.length, MAX_SCENES);
  const scenes: SceneDirection[] = [];
  for (let i = 0; i < n; i++) {
    const page = pages[i];
    const old = sb.scenes[i] ?? proposeScene(page, i, n, bible, options, scenes[i - 1]);
    const characters = page.cast.slice(0, L.characters).map((id) => old.characters.find((c) => c.id === id) ?? { id, pose: "", expression: "" });
    const frame = { shot: page.shot, layout: page.layout, textPlace: page.textPlace };
    const same = JSON.stringify(characters) === JSON.stringify(old.characters) && JSON.stringify(frame) === JSON.stringify(old.frame);
    // A page that changed under an approved scene makes it a draft again.
    scenes.push({ ...old, page: i + 1, characters, frame, status: same ? old.status : old.status === "approved" ? "draft" : old.status });
  }
  return cleanStoryboard({ ...sb, scenes });
}

/** The page fields a scene's kind needs (the storyboard writes its shot through to the page). */
export const shotFor = (scene: Pick<SceneDirection, "kind" | "frame">): Shot => (kindFitsShot(scene.kind, scene.frame.shot) ? scene.frame.shot : KIND_SHOT[scene.kind]);

// ---------------------------------------------------------------- continuity

export type IssueCode =
  | "unknown-entity"
  | "unapproved-variation"
  | "missing-reference"
  | "conflicting-description"
  | "unapproved-change"
  | "time-conflict"
  | "location-change"
  | "implicit-location"
  | "composition-conflict"
  | "stale-scene";
export type Severity = "block" | "warn" | "info";

export interface ContinuityIssue {
  code: IssueCode;
  severity: Severity;
  /** 1-based page. */
  page: number;
  entityId?: string;
  detail: string;
}

const SEVERITY: Record<IssueCode, Severity> = {
  "unknown-entity": "block",
  "unapproved-variation": "block",
  "missing-reference": "warn",
  "conflicting-description": "block",
  "unapproved-change": "block",
  "time-conflict": "block",
  "location-change": "info",
  "implicit-location": "warn",
  "composition-conflict": "block",
  "stale-scene": "warn",
};

const COLORS = words("red orange yellow green teal blue purple violet pink brown black white grey gray gold golden silver cream beige navy turquoise crimson scarlet amber lilac");
const CHANGE = /\b(without|no longer|takes? off|took off|removes?|removed|loses?|lost|forgets?|forgot|a new|a different|changes? into|swaps?|instead of)\b/i;
const STOP = new Set(words("with and the a an of one two three four tiny small big little round long short very his her its their on in at"));

/** The nouns of a canonical clothing or object description ("a teal knitted scarf" → knitted, scarf). */
const itemWords = (text: string) => [...new Set(text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !COLORS.includes(w)))];

interface Canon {
  id: string;
  name: string;
  /** Everything the Bible says about its look. */
  text: string;
  /** Words that name its fixed items. */
  items: string[];
}

function canonOf(bible: BibleContent): Canon[] {
  return [
    ...bible.characters.map((c) => ({ id: c.id, name: c.name, text: [c.clothing, c.accessories, c.surface, c.face, ...c.colors, ...c.fixed].join(" ").toLowerCase(), items: itemWords([c.clothing, c.accessories, ...c.fixed].join(" ")) })),
    ...bible.props.map((p) => ({ id: p.id, name: p.name, text: [p.description, ...p.colors].join(" ").toLowerCase(), items: itemWords(`${p.name} ${p.description}`).slice(0, 6) })),
  ];
}

/** "blue scarf" when the Bible's scarf is teal: [color, item] pairs that contradict the canon. */
export function colorConflicts(text: string, canon: Canon): string[] {
  const out: string[] = [];
  const t = text.toLowerCase();
  for (const item of canon.items) {
    const re = new RegExp(`\\b(${COLORS.join("|")})\\b(?:\\s+[a-z]+)?\\s+${item}\\b`, "g");
    for (const m of t.matchAll(re)) if (!canon.text.includes(m[1])) out.push(`${m[1]} ${item}`);
  }
  return [...new Set(out)];
}

/** "takes off the scarf": a change verb within a few words of one of the canon's items (with the item it names). */
export function changeMentions(text: string, canon: Canon): { found: string; item: string }[] {
  const out: { found: string; item: string }[] = [];
  for (const item of canon.items) {
    const re = new RegExp(`${CHANGE.source}(?:\\s+[\\w']+){0,4}?\\s+${item}\\b`, "gi");
    for (const m of text.matchAll(re)) if (!out.some((o) => o.found === m[0].trim())) out.push({ found: m[0].trim(), item });
  }
  return out;
}

/** The free text a scene says about its picture (not its restrictions: those say what NOT to draw). */
const sceneText = (s: SceneDirection, page?: DirectedPage) => [page?.scene ?? "", s.summary, s.tone, s.interaction, s.focal, s.foreground, s.middleground, s.background, s.lighting, ...s.characters.flatMap((c) => [c.pose, c.expression])].join(". ");

export interface ContinuityInput {
  storyboard: Storyboard;
  bible: BibleContent | null;
  pages: readonly DirectedPage[];
  /** Cast ids in the story (characters outside the Bible are drawn from their words). */
  cast: readonly string[];
  /** Cast ids that have a model sheet. */
  sheets?: ReadonlySet<string>;
  /** The approved version in force: a page that changed since is reported. */
  approved?: Storyboard | null;
}

export function continuityReport(input: ContinuityInput): ContinuityIssue[] {
  const { storyboard: sb, bible, pages } = input;
  const issues: ContinuityIssue[] = [];
  const add = (code: IssueCode, page: number, detail: string, entityId?: string) => issues.push({ code, severity: SEVERITY[code], page, detail, ...(entityId ? { entityId } : {}) });
  const chars = new Map((bible?.characters ?? []).map((c) => [c.id, c]));
  const locs = new Map((bible?.locations ?? []).map((l) => [l.id, l]));
  const props = new Map((bible?.props ?? []).map((p) => [p.id, p]));
  const castIds = new Set(input.cast);
  const states = new Map((bible?.continuity.states ?? []).map((s) => [s.id, s]));
  const exceptions = new Map((bible?.continuity.exceptions ?? []).map((e) => [e.id, e]));
  const canon = bible ? canonOf(bible) : [];
  const coloring = sb.category === "coloring";
  let previousLocation: string | null = null;

  for (const s of sb.scenes) {
    const p = s.page;
    const page = pages[p - 1];
    // ---- ids
    for (const c of s.characters) if (!chars.has(c.id) && !castIds.has(c.id)) add("unknown-entity", p, `character "${c.id}" is neither in the Visual Bible nor in the story's cast`, c.id);
    if (s.location && !locs.has(s.location)) add("unknown-entity", p, `place "${s.location}" is not in the Visual Bible`, s.location);
    for (const id of s.props) if (!props.has(id)) add("unknown-entity", p, `object "${id}" is not in the Visual Bible`, id);
    for (const id of s.variations) {
      const st = states.get(id);
      const ex = exceptions.get(id);
      if (!st && !ex) add("unknown-entity", p, `variation "${id}" is not in the Visual Bible`, id);
      else if (!(st ?? ex)!.approved) add("unapproved-variation", p, `variation "${id}" is not approved in the Visual Bible`, id);
    }
    // ---- references (reported, never substituted)
    for (const c of s.characters) {
      const entry = chars.get(c.id);
      if (entry && !entry.references.some((r) => r.approved) && !input.sheets?.has(c.id)) add("missing-reference", p, `${entry.name} has no approved picture or model sheet: drawn from the description`, c.id);
    }
    const loc = s.location ? locs.get(s.location) : undefined;
    if (loc && !loc.references.some((r) => r.approved)) add("missing-reference", p, `${loc.name} has no approved picture: drawn from the description`, loc.id);
    for (const id of s.props) {
      const prop = props.get(id);
      if (prop && !prop.references.some((r) => r.approved)) add("missing-reference", p, `${prop.name} has no approved picture: drawn from the description`, id);
    }
    // ---- identity: colors and changes, against the canon (only for the entities in the picture)
    const text = sceneText(s, page);
    const inPicture = new Set([...s.characters.map((c) => c.id), ...s.props]);
    const allowed = bible ? selectForPage(bible, { pageNumber: p, scene: "", cast: s.characters.map((c) => c.id), location: s.location ?? undefined, props: s.props, exact: true }) : null;
    for (const c of canon) {
      if (!inPicture.has(c.id)) continue;
      for (const pair of colorConflicts(text, c)) add("conflicting-description", p, `"${pair}" contradicts ${c.name}'s approved look`, c.id);
      // A change is approved only by a state or exception for this entity on this page that names the same item.
      const approvedNotes = allowed ? [...allowed.states.filter((x) => x.entityId === c.id).map((x) => x.state), ...allowed.exceptions.filter((x) => x.entityId === c.id).map((x) => x.note)].join(" ").toLowerCase() : "";
      for (const m of changeMentions(text, c)) if (!new RegExp(`\\b${m.item}\\b`).test(approvedNotes)) add("unapproved-change", p, `"${m.found}" changes ${c.name} without an approved state or exception for page ${p}`, c.id);
    }
    // ---- time of day
    const said = [...new Set(timesIn(text))];
    if (s.time && said.some((t) => t !== s.time && !NEAR[s.time]?.includes(t))) add("time-conflict", p, `the scene says ${said.join(", ")} but its time of day is ${s.time}`);
    else if (!s.time && said.length > 1 && said.some((a) => said.some((b) => a !== b && !NEAR[a]?.includes(b)))) add("time-conflict", p, `the scene mentions ${said.join(" and ")}`);
    // ---- places
    if (s.location && previousLocation && s.location !== previousLocation) add("location-change", p, `the place changes from ${locs.get(previousLocation)?.name ?? previousLocation} to ${loc?.name ?? s.location}`, s.location);
    if (!s.location && bible && page) {
      const named = bible.locations.find((l) => mentions(page.scene, l.name) || l.tags.some((t) => mentions(page.scene, t)));
      if (named) add("implicit-location", p, `the scene mentions ${named.name} but no place is chosen`, named.id);
    }
    if (s.location) previousLocation = s.location;
    // ---- composition
    const shotNow = page?.shot ?? s.frame.shot;
    const layoutNow = page?.layout ?? s.frame.layout;
    if (!kindFitsShot(s.kind, shotNow)) add("composition-conflict", p, `a ${s.kind} picture can't be a ${shotNow} shot`);
    if ((s.kind === "interaction" || s.kind === "over-shoulder") && s.characters.length < 2) add("composition-conflict", p, `a ${s.kind} picture needs at least two characters`);
    if (layoutNow === "spread" && (s.kind === "portrait" || s.composition === "centered" || s.composition === "symmetrical")) add("composition-conflict", p, "a double page puts a centred subject on the fold");
    if (layoutNow === "spot" && (s.kind === "establishing" || s.kind === "transition")) add("composition-conflict", p, "a small vignette can't hold a wide establishing view");
    if (coloring && (s.depth === "shallow" || s.lighting)) add("composition-conflict", p, "a coloring page has no lighting or blurred background — only clear outlines");
    // ---- changed since approval
    const before = input.approved?.scenes[p - 1];
    if (input.approved && page && (!before || before.frame.shot !== page.shot || before.frame.layout !== page.layout || before.frame.textPlace !== page.textPlace || before.characters.map((c) => c.id).join() !== page.cast.slice(0, L.characters).join())) add("stale-scene", p, "this page changed since the storyboard was approved — approve it again before drawing it");
  }
  return issues;
}

export const blocking = (issues: readonly ContinuityIssue[], page?: number) => issues.filter((i) => i.severity === "block" && (page === undefined || i.page === page));

/** Non-blocking notes on the sequence as a whole. */
export function sequenceAdvice(sb: Storyboard): { page: number; note: "repeated-kind" | "no-establishing" | "closing-not-quiet" }[] {
  const out: { page: number; note: "repeated-kind" | "no-establishing" | "closing-not-quiet" }[] = [];
  const s = sb.scenes;
  for (let i = 2; i < s.length; i++) if (s[i].kind === s[i - 1].kind && s[i].kind === s[i - 2].kind && !s[i].repeatOk) out.push({ page: s[i].page, note: "repeated-kind" });
  if (s.length >= 4 && !s.some((x) => x.kind === "establishing" || x.kind === "transition")) out.push({ page: 1, note: "no-establishing" });
  const last = s[s.length - 1];
  if (last && s.length > 1 && !["closing", "quiet"].includes(last.kind)) out.push({ page: last.page, note: "closing-not-quiet" });
  return out;
}

/** An instruction for "change in words" checked against the canon of the characters and objects in the picture. */
export function instructionConflicts(instruction: string, bible: BibleContent, entityIds: readonly string[]): { entityId: string; name: string; found: string }[] {
  const want = new Set(entityIds);
  const out: { entityId: string; name: string; found: string }[] = [];
  for (const c of canonOf(bible)) {
    if (!want.has(c.id)) continue;
    for (const found of [...colorConflicts(instruction, c), ...changeMentions(instruction, c).map((m) => m.found)]) out.push({ entityId: c.id, name: c.name, found });
  }
  return out;
}

// ---------------------------------------------------------------- approval

/** Every scene approved and nothing blocking: the storyboard can be approved as a version. */
export function readyToApprove(sb: Storyboard, issues: readonly ContinuityIssue[]): boolean {
  return sb.scenes.length > 0 && sb.scenes.every((s) => s.status === "approved") && blocking(issues.filter((i) => i.code !== "stale-scene")).length === 0;
}

/** Approve every draft scene that has nothing blocking (rejected scenes stay rejected). */
export function approveClean(sb: Storyboard, issues: readonly ContinuityIssue[]): Storyboard {
  return { ...sb, scenes: sb.scenes.map((s) => (s.status === "draft" && blocking(issues, s.page).length === 0 ? { ...s, status: "approved" } : s)) };
}
