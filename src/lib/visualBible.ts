// The Visual Style Bible (Pagewright 2.0, phase 1C): a book's or series'
// fixed visual identity — the art direction (a frozen StyleSnapshot plus the
// rules a style doesn't carry), its characters, places and objects with
// stable ids and their approved reference pictures, and the continuity
// rules. Pure — no I/O; the same on the browser and the server.
//
//  * Everything is matched by stable id, never by position or name.
//  * A reference is a storage id ("<bucket>/<user>/<sha256>.<ext>"), never a
//    URL: a signed link is never kept as the canonical reference. Ownership
//    is checked on the server (lib/serverAssets.ts ownAssetPath).
//  * An approved version is frozen into a book (BibleSnapshot); editing the
//    reusable Bible never changes a book until the user applies a newer
//    version.
//  * Deterministic: the same content gives the same fingerprint, the same
//    selection and the same references, in the same order.

import { cleanSnapshot, type StyleSnapshot } from "@/lib/styleLibrary";

export const BIBLE_SCHEMA_VERSION = 1;
/** Stamped on pictures drawn with a Bible (legacy pictures keep PICTURE_BOOK_PROMPT_VERSION). */
export const BIBLE_PROMPT_VERSION = "pb-bible-2026.12.2";

export const BIBLE_LIMITS = {
  characters: 12,
  locations: 12,
  props: 20,
  refsPerEntity: 4,
  list: 10,
  line: 300,
  long: 600,
  name: 80,
  /** Props drawn into one picture at most (explicit first, then matched). */
  propsPerPage: 4,
} as const;

/**
 * How many reference pictures one request may carry (Google's documentation,
 * checked 2026-12-18): Gemini 3 Pro Image takes up to 14 images per prompt;
 * Gemini 2.5 Flash Image works best with at most 3 — and the app already
 * sends up to 5 model sheets to a draft, so 5 stays the draft ceiling and
 * more than 3 is flagged in the manifest. Applied only when a Bible is used.
 */
export const MODEL_CAPS = {
  draft: { model: "gemini-2.5-flash-image", max: 5, recommended: 3 },
  print: { model: "gemini-3-pro-image", max: 14, recommended: 14 },
} as const;

export const ENTITY_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A content-addressed picture in one of our buckets (the owner is checked on the server). */
export const ASSET_ID = /^(book-images|book-private)\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(png|jpg|webp)$/;

export const PROP_KINDS = ["toy", "magical", "accessory", "vehicle", "furniture", "story-item", "other"] as const;
export type PropKind = (typeof PROP_KINDS)[number];

export interface BibleRef {
  asset: string;
  label: string;
  /** Only approved references are ever sent to the model. */
  approved: boolean;
}

export interface ArtisticIdentity {
  /** The approved style, frozen (1B). Null: the book's own style is used. */
  style: StyleSnapshot | null;
  medium: string;
  palette: string;
  colorRules: string[];
  lighting: string;
  texture: string;
  composition: string[];
  atmosphere: string;
  lineWeight: string;
  detailLevel: string;
  must: string[];
  avoid: string[];
  negativeSpace: string;
  typography: string;
}

export interface CharacterEntry {
  id: string;
  name: string;
  role: string;
  kind: string;
  age: string;
  proportions: string;
  face: string;
  surface: string;
  clothing: string;
  accessories: string;
  colors: string[];
  personality: string;
  expressions: string;
  fixed: string[];
  mayVary: string[];
  references: BibleRef[];
}

export interface LocationEntry {
  id: string;
  name: string;
  description: string;
  architecture: string;
  landscape: string;
  landmarks: string[];
  colors: string[];
  details: string[];
  mayVary: string[];
  tags: string[];
  references: BibleRef[];
}

export interface PropEntry {
  id: string;
  name: string;
  kind: PropKind;
  description: string;
  colors: string[];
  mayVary: string[];
  tags: string[];
  references: BibleRef[];
}

export interface SceneException {
  id: string;
  /** Page numbers (1-based) it applies to. */
  pages: number[];
  /** The entity it concerns ("" = the whole picture). */
  entityId: string;
  note: string;
  approved: boolean;
}

export interface StateChange {
  id: string;
  entityId: string;
  /** From this page on (1-based). */
  fromPage: number;
  state: string;
  approved: boolean;
}

/**
 * A rule with an explicit owner (phase 1D.1): it belongs to the entities it is
 * `about` (stable ids, never names or positions) and applies only to a picture
 * that shows ALL of them. A rule about one character goes into that
 * character's pictures only; a rule about Pip and Moss only into pictures with
 * both. `color` rules are left out of coloring pages, like colour rules
 * everywhere else.
 */
export interface OwnedRule {
  id: string;
  about: string[];
  kind: "color" | "rule";
  text: string;
}

export interface ContinuityRules {
  identity: boolean;
  proportions: boolean;
  costume: boolean;
  style: boolean;
  environment: boolean;
  /** Bible-wide rules with no owner: they go into every picture (as before 1D.1). One that names an entry is reported (bibleIssues). */
  rules: string[];
  exceptions: SceneException[];
  states: StateChange[];
  /** Rules with an owner (phase 1D.1). Absent when empty, so Bibles approved before it keep their fingerprint. */
  owned?: OwnedRule[];
}

export interface BibleContent {
  schema: number;
  name: string;
  identity: ArtisticIdentity;
  characters: CharacterEntry[];
  locations: LocationEntry[];
  props: PropEntry[];
  continuity: ContinuityRules;
}

/** An approved version, frozen into a book's session. */
export interface BibleSnapshot {
  bibleId: string;
  version: number;
  fingerprint: string;
  content: BibleContent;
}

/** What one book changes for itself — never written back to the Bible. */
export interface BibleOverrides {
  identity?: Partial<Omit<ArtisticIdentity, "style">>;
  extraRules?: string[];
  /** Entity ids this book leaves out. */
  exclude?: string[];
  exceptions?: SceneException[];
}

export type EntityKind = "character" | "location" | "prop";

// ---------------------------------------------------------------- cleaning

const L = BIBLE_LIMITS;
const line = (v: unknown, max: number = L.line) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (v: unknown, max: number = L.list) => (Array.isArray(v) ? v.map((x) => line(x)).filter(Boolean).slice(0, max) : []);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const pageNo = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
};

export const validEntityId = (v: unknown): v is string => typeof v === "string" && ENTITY_ID.test(v);
export const validAssetId = (v: unknown): v is string => typeof v === "string" && ASSET_ID.test(v);

/** A readable id from a name ("Fenn the Fox" → "fenn-the-fox"), unique among `taken`. */
export function makeEntityId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "item";
  const start = /^[a-z0-9]/.test(base) ? base : `x${base}`;
  if (!used.has(start)) return start;
  for (let i = 2; ; i++) if (!used.has(`${start}-${i}`)) return `${start}-${i}`;
}

function cleanRefs(v: unknown): BibleRef[] {
  const seen = new Set<string>();
  const out: BibleRef[] = [];
  for (const r of arr(v)) {
    const o = obj(r);
    // Only storage ids — a URL (signed or public) is never a canonical reference.
    if (!validAssetId(o.asset) || seen.has(o.asset)) continue;
    seen.add(o.asset);
    out.push({ asset: o.asset, label: line(o.label, L.name), approved: o.approved === true });
    if (out.length >= L.refsPerEntity) break;
  }
  return out;
}

function cleanIdentity(v: unknown): ArtisticIdentity {
  const o = obj(v);
  const style = o.style == null ? null : cleanSnapshot(o.style);
  return {
    style,
    medium: line(o.medium),
    palette: line(o.palette),
    colorRules: list(o.colorRules),
    lighting: line(o.lighting),
    texture: line(o.texture),
    composition: list(o.composition),
    atmosphere: line(o.atmosphere),
    lineWeight: line(o.lineWeight),
    detailLevel: line(o.detailLevel),
    must: list(o.must),
    avoid: list(o.avoid),
    negativeSpace: line(o.negativeSpace),
    typography: line(o.typography),
  };
}

function cleanEntities<T extends { id: string; name: string }>(v: unknown, max: number, taken: Set<string>, make: (o: Record<string, unknown>, id: string, name: string) => T): T[] {
  const out: T[] = [];
  for (const raw of arr(v)) {
    const o = obj(raw);
    const name = line(o.name, L.name);
    // A malformed or repeated id drops the entry: ids are never invented here, so references and pages can't silently move to another entity.
    if (!name || !validEntityId(o.id) || taken.has(o.id)) continue;
    taken.add(o.id);
    out.push(make(o, o.id, name));
    if (out.length >= max) break;
  }
  return out;
}

function cleanContinuity(v: unknown, ids: Set<string>): ContinuityRules {
  const o = obj(v);
  const owned = cleanOwned(o.owned);
  const exceptions = cleanExceptions(o.exceptions, ids);
  const states: StateChange[] = [];
  const seen = new Set<string>();
  for (const raw of arr(o.states)) {
    const s = obj(raw);
    const fromPage = pageNo(s.fromPage);
    const state = line(s.state);
    if (!validEntityId(s.id) || seen.has(s.id) || !validEntityId(s.entityId) || !ids.has(s.entityId) || !fromPage || !state) continue;
    seen.add(s.id);
    states.push({ id: s.id, entityId: s.entityId, fromPage, state, approved: s.approved === true });
    if (states.length >= 30) break;
  }
  return {
    identity: bool(o.identity, true),
    proportions: bool(o.proportions, true),
    costume: bool(o.costume, true),
    style: bool(o.style, true),
    environment: bool(o.environment, true),
    rules: list(o.rules),
    exceptions,
    states,
    ...(owned.length ? { owned } : {}),
  };
}

/**
 * Owned rules. An `about` id that isn't (or no longer is) an entry of the
 * Bible is KEPT, so nothing is silently discarded; such a rule never applies
 * and bibleIssues reports it.
 */
function cleanOwned(v: unknown): OwnedRule[] {
  const out: OwnedRule[] = [];
  const seen = new Set<string>();
  for (const raw of arr(v)) {
    const r = obj(raw);
    const about = [...new Set(arr(r.about).filter(validEntityId))].slice(0, 4);
    const text = line(r.text);
    if (!validEntityId(r.id) || seen.has(r.id) || !about.length || !text) continue;
    seen.add(r.id);
    out.push({ id: r.id, about, kind: r.kind === "color" ? "color" : "rule", text });
    if (out.length >= 40) break;
  }
  return out;
}

function cleanExceptions(v: unknown, ids: Set<string>): SceneException[] {
  const out: SceneException[] = [];
  const seen = new Set<string>();
  for (const raw of arr(v)) {
    const e = obj(raw);
    const pages = [...new Set(arr(e.pages).map(pageNo).filter((n): n is number => n !== null))].sort((a, b) => a - b).slice(0, 40);
    const entityId = e.entityId === "" || e.entityId == null ? "" : validEntityId(e.entityId) && ids.has(e.entityId) ? e.entityId : null;
    const note = line(e.note);
    if (!validEntityId(e.id) || seen.has(e.id) || entityId === null || !pages.length || !note) continue;
    seen.add(e.id);
    out.push({ id: e.id, pages, entityId, note, approved: e.approved === true });
    if (out.length >= 30) break;
  }
  return out;
}

/**
 * A Bible as received from a browser or read back from storage: every field
 * bounded, every id checked, every reference a storage id. The key order is
 * fixed, so JSON of the result is canonical (see bibleFingerprint).
 */
export function cleanBibleContent(raw: unknown): BibleContent {
  const o = obj(raw);
  const taken = new Set<string>();
  const characters = cleanEntities(o.characters, L.characters, taken, (c, id, name) => ({
    id,
    name,
    role: line(c.role, L.name),
    kind: line(c.kind, L.name),
    age: line(c.age, L.name),
    proportions: line(c.proportions),
    face: line(c.face),
    surface: line(c.surface),
    clothing: line(c.clothing),
    accessories: line(c.accessories),
    colors: list(c.colors),
    personality: line(c.personality),
    expressions: line(c.expressions),
    fixed: list(c.fixed),
    mayVary: list(c.mayVary),
    references: cleanRefs(c.references),
  }));
  const locations = cleanEntities(o.locations, L.locations, taken, (c, id, name) => ({
    id,
    name,
    description: line(c.description, L.long),
    architecture: line(c.architecture),
    landscape: line(c.landscape),
    landmarks: list(c.landmarks),
    colors: list(c.colors),
    details: list(c.details),
    mayVary: list(c.mayVary),
    tags: list(c.tags).map((t) => t.toLowerCase().slice(0, 40)),
    references: cleanRefs(c.references),
  }));
  const props = cleanEntities(o.props, L.props, taken, (c, id, name) => ({
    id,
    name,
    kind: (PROP_KINDS as readonly string[]).includes(c.kind as string) ? (c.kind as PropKind) : "other",
    description: line(c.description, L.long),
    colors: list(c.colors),
    mayVary: list(c.mayVary),
    tags: list(c.tags).map((t) => t.toLowerCase().slice(0, 40)),
    references: cleanRefs(c.references),
  }));
  return {
    schema: BIBLE_SCHEMA_VERSION,
    name: line(o.name, L.name) || "Visual Bible",
    identity: cleanIdentity(o.identity),
    characters,
    locations,
    props,
    continuity: cleanContinuity(o.continuity, taken),
  };
}

export const emptyBible = (name = "Visual Bible"): BibleContent => cleanBibleContent({ name });

export function cleanBibleOverrides(raw: unknown, content: BibleContent): BibleOverrides | null {
  if (!raw || typeof raw !== "object") return null;
  const o = obj(raw);
  const ids = entityIds(content);
  const id = obj(o.identity);
  const identity: Partial<Omit<ArtisticIdentity, "style">> = {};
  for (const k of ["medium", "palette", "lighting", "texture", "atmosphere", "lineWeight", "detailLevel", "negativeSpace", "typography"] as const) {
    if (typeof id[k] === "string") identity[k] = line(id[k]);
  }
  for (const k of ["colorRules", "composition", "must", "avoid"] as const) {
    if (Array.isArray(id[k])) identity[k] = list(id[k]);
  }
  const out: BibleOverrides = {};
  if (Object.keys(identity).length) out.identity = identity;
  const extraRules = list(o.extraRules);
  if (extraRules.length) out.extraRules = extraRules;
  const exclude = [...new Set(arr(o.exclude).filter((x): x is string => validEntityId(x) && ids.has(x)))].sort();
  if (exclude.length) out.exclude = exclude;
  const exceptions = cleanExceptions(o.exceptions, ids);
  if (exceptions.length) out.exceptions = exceptions;
  return Object.keys(out).length ? out : null;
}

export const entityIds = (c: BibleContent) => new Set([...c.characters, ...c.locations, ...c.props].map((e) => e.id));

/** The Bible a book uses: its frozen content with the book's own overrides (the snapshot itself is never changed). */
export function effectiveBible(content: BibleContent, overrides: BibleOverrides | null | undefined): BibleContent {
  if (!overrides) return content;
  const out = (overrides.exclude ?? []).length ? new Set(overrides.exclude) : null;
  return {
    ...content,
    identity: { ...content.identity, ...(overrides.identity ?? {}) },
    characters: out ? content.characters.filter((c) => !out.has(c.id)) : content.characters,
    locations: out ? content.locations.filter((c) => !out.has(c.id)) : content.locations,
    props: out ? content.props.filter((c) => !out.has(c.id)) : content.props,
    continuity: {
      ...content.continuity,
      rules: [...content.continuity.rules, ...(overrides.extraRules ?? [])],
      exceptions: [...content.continuity.exceptions, ...(overrides.exceptions ?? []).filter((e) => !content.continuity.exceptions.some((x) => x.id === e.id))],
    },
  };
}

// ---------------------------------------------------------------- fingerprint

/** Deterministic 64-bit hash (cyrb53 pair) as 16 hex digits. */
function hash64(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/** The same 16-hex-digit hash for other frozen content (the art direction's storyboard, phase 1D). */
export const fingerprint64 = (text: string) => hash64(text);

/** The content's fingerprint: the same on browser and server, changed by any change to the content (references included). */
export const bibleFingerprint = (content: BibleContent) => hash64(JSON.stringify(cleanBibleContent(content)));

/** A frozen snapshot as received: cleaned, its fingerprint recomputed (never trusted as sent). */
export function cleanBibleSnapshot(raw: unknown): BibleSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const o = obj(raw);
  const version = Number(o.version);
  const bibleId = line(o.bibleId, 64);
  if (!/^[0-9a-f-]{36}$/.test(bibleId) && bibleId !== "local") return null;
  if (!Number.isInteger(version) || version < 0 || version > 100_000) return null;
  const content = cleanBibleContent(o.content);
  return { bibleId, version, fingerprint: bibleFingerprint(content), content };
}

/** Freeze one approved version into a book. */
export const freezeBible = (bibleId: string, version: number, content: BibleContent): BibleSnapshot => {
  const clean = cleanBibleContent(content);
  return { bibleId, version, fingerprint: bibleFingerprint(clean), content: clean };
};

// ---------------------------------------------------------------- validation (for the editor)

export interface BibleIssue {
  where: string;
  problem: "no-name" | "no-description" | "unapproved-refs" | "no-refs" | "too-many" | "rule-owner-unclear" | "rule-owner-missing";
  /** The rule concerned (rule issues). */
  detail?: string;
}

/** Where a Bible-wide rule with no owner sits. */
export type UnownedRuleSource = "colorRules" | "rules" | "extraRules";

/**
 * Bible-wide rules (no owner) that name an entry of the Bible by its name or
 * id. Their owner is ambiguous: they still go into every picture, exactly as
 * before (compatibility), but they are reported, never re-assigned by name and
 * never dropped. Name matching here only REPORTS; it never decides where a
 * rule goes.
 */
export function unownedMentions(c: BibleContent, extraRules: readonly string[] = []): { source: UnownedRuleSource; text: string; mentions: string[] }[] {
  const entries = [...c.characters, ...c.locations, ...c.props];
  const out: { source: UnownedRuleSource; text: string; mentions: string[] }[] = [];
  const scan = (source: UnownedRuleSource, rules: readonly string[]) => {
    for (const text of rules) {
      const named = entries.filter((e) => mentions(text, e.name) || mentions(text, e.id)).map((e) => e.id);
      if (named.length) out.push({ source, text, mentions: named });
    }
  };
  scan("colorRules", c.identity.colorRules);
  scan("rules", c.continuity.rules);
  scan("extraRules", extraRules);
  return out;
}

/** The owned rules that apply to a picture showing exactly these entries (every `about` id present), in Bible order. */
export function ownedRulesFor(c: BibleContent, shown: ReadonlySet<string>, category: "picture-book" | "coloring" = "picture-book"): OwnedRule[] {
  return (c.continuity.owned ?? []).filter((r) => r.about.every((id) => shown.has(id)) && !(category === "coloring" && r.kind === "color"));
}

/** Non-blocking advice shown in the editor before approving. */
export function bibleIssues(c: BibleContent): BibleIssue[] {
  const issues: BibleIssue[] = [];
  for (const ch of c.characters) {
    if (!ch.kind && !ch.face && !ch.clothing && !ch.surface) issues.push({ where: ch.id, problem: "no-description" });
    if (ch.references.length && !ch.references.some((r) => r.approved)) issues.push({ where: ch.id, problem: "unapproved-refs" });
  }
  for (const l of c.locations) if (!l.description && !l.architecture && !l.landscape) issues.push({ where: l.id, problem: "no-description" });
  for (const p of c.props) if (!p.description) issues.push({ where: p.id, problem: "no-description" });
  const ids = entityIds(c);
  for (const r of c.continuity.owned ?? []) {
    const gone = r.about.filter((id) => !ids.has(id));
    if (gone.length) issues.push({ where: gone.join(", "), problem: "rule-owner-missing", detail: r.text });
  }
  for (const m of unownedMentions(c)) issues.push({ where: m.mentions.join(", "), problem: "rule-owner-unclear", detail: m.text });
  return issues;
}

// ---------------------------------------------------------------- selection

export interface BiblePageInput {
  /** 1-based; 0 for a model sheet or the cover. */
  pageNumber: number;
  scene: string;
  /** Cast ids in the picture, in order. */
  cast: readonly string[];
  /** Explicit location id (else matched from the scene). */
  location?: string;
  /** Explicit prop ids (then matched from the scene). */
  props?: readonly string[];
  /** Only the explicit location and props, nothing matched from the scene (an approved art direction, phase 1D). */
  exact?: boolean;
}

export interface BibleSelection {
  characters: CharacterEntry[];
  /** Cast ids not in the Bible: drawn from the cast's own look, as before. */
  outsideBible: string[];
  location: LocationEntry | null;
  props: PropEntry[];
  /** The approved state of each selected entity on this page. */
  states: StateChange[];
  /** Approved exceptions for this page and these entities. */
  exceptions: SceneException[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A whole-word, case-insensitive match (letters of any script). */
export function mentions(scene: string, term: string): boolean {
  const t = term.trim();
  if (t.length < 2) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(t)}($|[^\\p{L}\\p{N}])`, "iu").test(scene);
}
const matches = (scene: string, e: { name: string; tags?: string[] }) => mentions(scene, e.name) || (e.tags ?? []).some((t) => mentions(scene, t));

export function selectForPage(bible: BibleContent, page: BiblePageInput): BibleSelection {
  const byChar = new Map(bible.characters.map((c) => [c.id, c]));
  const castIds = [...new Set(page.cast)];
  const characters = castIds.map((id) => byChar.get(id)).filter((c): c is CharacterEntry => Boolean(c));
  const outsideBible = castIds.filter((id) => !byChar.has(id));
  const location = (page.location ? bible.locations.find((l) => l.id === page.location) : undefined) ?? (page.exact ? null : bible.locations.find((l) => matches(page.scene, l))) ?? null;
  const explicit = (page.props ?? []).map((id) => bible.props.find((p) => p.id === id)).filter((p): p is PropEntry => Boolean(p));
  const matched = page.exact ? [] : bible.props.filter((p) => !explicit.includes(p) && matches(page.scene, p));
  const props = [...new Set([...explicit, ...matched])].slice(0, L.propsPerPage);
  const selected = new Set<string>([...characters.map((c) => c.id), ...(location ? [location.id] : []), ...props.map((p) => p.id)]);
  // The latest approved state of each entity that has begun by this page.
  const latest = new Map<string, StateChange>();
  for (const s of bible.continuity.states) {
    if (!s.approved || !selected.has(s.entityId) || s.fromPage > page.pageNumber) continue;
    const prev = latest.get(s.entityId);
    if (!prev || s.fromPage >= prev.fromPage) latest.set(s.entityId, s);
  }
  const states = [...selected].map((id) => latest.get(id)).filter((s): s is StateChange => Boolean(s));
  const exceptions = bible.continuity.exceptions.filter((e) => e.approved && e.pages.includes(page.pageNumber) && (e.entityId === "" || selected.has(e.entityId)));
  return { characters, outsideBible, location, props, states, exceptions };
}

// ---------------------------------------------------------------- references

export interface SelectedRef {
  asset: string;
  entityId: string;
  kind: EntityKind;
  /** "sheet" — the book's model sheet; else the reference's label. */
  label: string;
}

export interface MissingRef {
  entityId: string;
  kind: EntityKind;
  /** none: the Bible has no approved picture for it; unavailable: the picture couldn't be read. */
  reason: "none" | "unavailable";
}

export interface ReferencePlan {
  refs: SelectedRef[];
  /** Left out to stay within the model's limit, lowest priority first to go. */
  dropped: SelectedRef[];
  missing: MissingRef[];
  cap: number;
  /** More references than the model is documented to handle well. */
  overRecommended: boolean;
}

/**
 * The pictures sent along with one request, chosen only from the selected
 * entities' own approved references (and each character's model sheet).
 * Priority when over the cap: every character's first picture, the place's,
 * each object's, then the extra pictures in the same order. A character with
 * no picture is reported missing — never given another one's picture.
 */
export function planReferences(
  sel: BibleSelection,
  options: {
    quality: "draft" | "print";
    sheets?: Record<string, string | undefined>;
    /** Pictures already sent ahead of these (the draft of a final). */
    fixed?: number;
    /** Storage ids that turned out unreadable (deleted): left out and reported, never replaced. */
    unavailable?: ReadonlySet<string>;
  },
): ReferencePlan {
  const caps = MODEL_CAPS[options.quality];
  const cap = Math.max(0, caps.max - (options.fixed ?? 0));
  const groups: { first: SelectedRef[]; rest: SelectedRef[] }[] = [];
  const missing: MissingRef[] = [];
  const seen = new Set<string>();
  const add = (entityId: string, kind: EntityKind, all: { asset: string; label: string }[]) => {
    const pictures = all.filter((p) => !options.unavailable?.has(p.asset));
    const lost = all.length - pictures.length;
    if (lost) missing.push({ entityId, kind, reason: "unavailable" });
    // The same picture is sent once, for the first entity (in canonical order) that has it.
    const own = pictures.filter((p) => !seen.has(p.asset) && seen.add(p.asset)).map((p) => ({ asset: p.asset, entityId, kind, label: p.label }));
    if (!own.length) {
      if (kind === "character" && !lost) missing.push({ entityId, kind, reason: "none" });
      return;
    }
    groups.push({ first: own.slice(0, 1), rest: own.slice(1) });
  };
  const approved = (refs: BibleRef[]) => refs.filter((r) => r.approved).map((r) => ({ asset: r.asset, label: r.label || "reference" }));
  for (const c of sel.characters) {
    const sheet = options.sheets?.[c.id];
    add(c.id, "character", [...(sheet && validAssetId(sheet) ? [{ asset: sheet, label: "sheet" }] : []), ...approved(c.references)]);
  }
  if (sel.location) add(sel.location.id, "location", approved(sel.location.references));
  for (const p of sel.props) add(p.id, "prop", approved(p.references));

  const ranked = [...groups.flatMap((g) => g.first), ...groups.flatMap((g) => g.rest)];
  const kept = new Set(ranked.slice(0, cap));
  // Sent in canonical order (characters, place, objects), each entity's pictures together.
  const refs = groups.flatMap((g) => [...g.first, ...g.rest]).filter((r) => kept.has(r));
  const dropped = ranked.slice(cap);
  return { refs, dropped, missing, cap, overRecommended: refs.length + (options.fixed ?? 0) > caps.recommended };
}

/** A character's look as one line (what the cast's `look` and the planner get). */
export function describeCharacter(c: CharacterEntry): string {
  return [
    [c.kind, c.age && `age ${c.age}`].filter(Boolean).join(", "),
    c.proportions && `proportions: ${c.proportions}`,
    c.face && `face: ${c.face}`,
    c.surface && `fur/hair/skin: ${c.surface}`,
    c.clothing && `wears ${c.clothing}`,
    c.accessories && `with ${c.accessories}`,
    c.colors.length ? `colors: ${c.colors.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ")
    .slice(0, 500);
}

/**
 * A first Visual Bible draft from a book's own cast (the professional flow): each character's name, its fixed look
 * from the story plan and its model sheet as a reference. The user still reviews and approves it in the editor.
 */
export function bibleFromCast(name: string, cast: { id: string; name: string; look: string }[], sheets: Record<string, { asset?: string } | undefined>, label: (who: string) => string): BibleContent {
  return cleanBibleContent({
    name,
    identity: {
      avoid: ["text, letters or titles in the picture", "frames, borders, watermarks or mock-ups", "a picture of an open book or page"],
      typography: "No lettering in the pictures: the title and the words are set by the page layout.",
    },
    characters: cast.map((c) => ({
      id: c.id,
      name: c.name,
      fixed: c.look ? [c.look] : [],
      references: sheets[c.id]?.asset ? [{ asset: sheets[c.id]!.asset, label: label(c.name), approved: true }] : [],
    })),
  });
}
