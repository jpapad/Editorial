// Visual continuity review (Pagewright 2.0, phase 1E.3): what a picture is
// EXPECTED to show, from the approved Visual Bible and storyboard — the
// characters (and how many of each), their fixed traits, proportions,
// clothing and accessories, the location, the props and the approved state
// each is in on this page (the lantern unlit, then lit).
//
// Every item is a MANUAL check: pixel statistics can't tell Pip from Moss,
// a notch from a shadow, or a lit lantern from a yellow one. Each item is
// answered by a person — present / missing / wrong / obscured / not
// applicable — and "obscured" is never "missing" (a trait turned away from
// the camera is not evaluated, not failed). A vision reviewer can be plugged
// in later (VisionReviewer below); none is configured in phase 1E and no
// confidence number is ever invented.
// Pure: no I/O.

import type { SceneDirection } from "@/lib/artDirection";
import type { PxRect } from "@/lib/editorialGeometry";
import type { Finding, HumanAnswer } from "@/lib/qualityReview";
import { selectForPage, type BibleContent } from "@/lib/visualBible";

/** At most this many fixed traits per character become their own items (the rest stay in the evidence). */
export const MAX_TRAIT_ITEMS = 6;

export interface ContinuityInput {
  bible: BibleContent | null;
  /** The approved storyboard's scene for this page (null: no art direction). */
  scene: SceneDirection | null;
  /** 1-based story page (0: a model sheet or the cover). */
  page: number;
  /** The page's own words and cast, when there's no storyboard scene. */
  pageScene?: string;
  cast?: readonly string[];
  /** Coloring pages leave colour expectations out. */
  coloring?: boolean;
}

const short = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "x";

/** Shots in which small details are often too small or turned away to judge. */
const WIDE = new Set(["establishing", "transition"]);

/**
 * The manual checklist for one picture. Empty when there's nothing approved
 * to compare against (no Bible): continuity is then simply not evaluated,
 * and the review says so.
 */
export function continuityChecklist(input: ContinuityInput): Finding[] {
  const { bible, scene } = input;
  if (!bible) return [];
  const cast = scene ? scene.characters.map((c) => c.id) : [...(input.cast ?? [])];
  const sel = selectForPage(bible, {
    pageNumber: input.page,
    scene: scene ? scene.summary : input.pageScene ?? "",
    cast,
    ...(scene ? { location: scene.location ?? undefined, props: scene.props, exact: true } : {}),
  });
  const wide = scene ? WIDE.has(scene.kind) : false;
  const out: Finding[] = [];
  const item = (code: string, category: Finding["category"], severity: Finding["severity"], message: string, evidence: Record<string, unknown>, observability: Finding["observability"] = "expected"): void => {
    out.push({ code, category, result: "not_evaluated", severity, method: "manual", message, evidence: { ...evidence, source: scene ? "storyboard + Visual Bible" : "Visual Bible" }, observability });
  };

  // How many characters, and no one twice.
  if (sel.characters.length || sel.outsideBible.length) {
    const names = sel.characters.map((c) => c.name);
    item("char.count", "character", "major", `Exactly ${cast.length} character${cast.length === 1 ? "" : "s"}${names.length ? ` (${names.join(", ")})` : ""} — nobody missing, nobody drawn twice, no extra character.`, { expected: cast, names });
  }
  for (const c of sel.characters) {
    const pose = scene?.characters.find((s) => s.id === c.id);
    const base = `char.${c.id}`;
    item(`${base}.identity`, "character", "major", `${c.name} is recognisably the same character as on the model sheet (face, build, species/kind).`, { name: c.name, kind: c.kind, face: c.face, pose: pose?.pose, expression: pose?.expression });
    if (c.proportions) item(`${base}.proportions`, "character", "major", `${c.name}'s proportions and size against the others: ${short(c.proportions)}.`, { proportions: c.proportions });
    c.fixed.slice(0, MAX_TRAIT_ITEMS).forEach((t) => item(`${base}.fixed.${slug(t)}`, "character", "major", `${c.name}: ${short(t)} — if it can be seen in this shot.`, { trait: t, allFixed: c.fixed }, "may_be_hidden"));
    if (c.clothing) item(`${base}.clothing`, "character", "minor", `${c.name}'s clothing: ${short(c.clothing)}.`, { clothing: c.clothing, mayVary: c.mayVary }, wide ? "may_be_hidden" : "expected");
    if (c.accessories) item(`${base}.accessories`, "character", "minor", `${c.name}'s accessories: ${short(c.accessories)}.`, { accessories: c.accessories }, "may_be_hidden");
    if (!input.coloring && c.colors.length) item(`${base}.colors`, "character", "minor", `${c.name}'s colours: ${c.colors.join(", ")}.`, { colors: c.colors }, "expected");
  }
  if (sel.location) {
    const l = sel.location;
    item(`env.${l.id}`, "environment", "minor", `The place reads as ${l.name}${l.landmarks.length ? ` (${l.landmarks.slice(0, 3).join(", ")})` : ""}.`, { name: l.name, landmarks: l.landmarks, architecture: l.architecture, mayVary: l.mayVary }, wide ? "expected" : "may_be_hidden");
  }
  for (const p of sel.props) item(`prop.${p.id}`, "object", "minor", `${p.name} is there and as described: ${short(p.description || p.name)}.`, { name: p.name, description: p.description }, "may_be_hidden");
  // Approved states in force on this page: the lantern unlit until page 5, lit from then on.
  for (const s of sel.states) {
    const name = [...bible.characters, ...bible.locations, ...bible.props].find((e) => e.id === s.entityId)?.name ?? s.entityId;
    item(`state.${s.entityId}`, sel.props.some((p) => p.id === s.entityId) ? "object" : sel.location?.id === s.entityId ? "environment" : "character", "major", `${name} is in its approved state for this page: ${short(s.state)} (from page ${s.fromPage}).`, { entityId: s.entityId, state: s.state, fromPage: s.fromPage });
  }
  // …and before an entity's first approved change, the picture must NOT show it yet (the lantern still unlit on page 2).
  const shown = new Set([...sel.characters.map((c) => c.id), ...(sel.location ? [sel.location.id] : []), ...sel.props.map((p) => p.id)]);
  for (const id of shown) {
    if (sel.states.some((s) => s.entityId === id)) continue;
    const next = bible.continuity.states.filter((s) => s.approved && s.entityId === id && s.fromPage > input.page).sort((a, b) => a.fromPage - b.fromPage)[0];
    if (!next || input.page < 1) continue;
    const name = [...bible.characters, ...bible.locations, ...bible.props].find((e) => e.id === id)?.name ?? id;
    item(`state.${id}`, sel.props.some((p) => p.id === id) ? "object" : sel.location?.id === id ? "environment" : "character", "major", `${name} is NOT yet ${short(next.state)} — that starts on page ${next.fromPage}.`, { entityId: id, notYet: next.state, fromPage: next.fromPage });
  }
  // An approved exception on this page changes what "right" means — recorded as context, not a check.
  if (sel.exceptions.length) for (const f of out) if (sel.exceptions.some((e) => e.entityId === "" || f.code.includes(`.${e.entityId}`))) f.evidence = { ...f.evidence, exceptions: sel.exceptions.map((e) => e.note) };
  return out;
}

/**
 * What a vision model could add later — as a SUGGESTION to the person, never
 * a decision: an answer per checklist item with the words it rests on and,
 * where it can say, the region. No confidence number unless the provider
 * itself returns a calibrated one (none does today), so the type has none.
 */
export interface VisionAnswer {
  code: string;
  answer: HumanAnswer | "uncertain";
  explanation: string;
  region?: PxRect;
}
export interface VisionReviewer {
  readonly id: string;
  /** False: nothing is sent anywhere. */
  readonly configured: boolean;
  /** Costs money when configured: only ever called after an explicit click, and never in phase 1E. */
  review(input: { image: { data: Uint8Array; mimeType: string }; references: { data: Uint8Array; mimeType: string; label: string }[]; checklist: Finding[] }): Promise<VisionAnswer[]>;
}

/** The only reviewer in phase 1E: not configured, sends nothing. */
export const NO_VISION_REVIEWER: VisionReviewer = {
  id: "none",
  configured: false,
  async review() {
    throw new Error("No vision reviewer is configured: continuity is checked by a person.");
  },
};

/**
 * Suggestions merged into the checklist: an item a person hasn't answered
 * becomes "needs a person" with the suggestion in its evidence. It is never
 * passed or failed by the suggestion alone.
 */
export function attachVisionSuggestions(findings: Finding[], answers: VisionAnswer[], reviewerId: string): Finding[] {
  const by = new Map(answers.map((a) => [a.code, a]));
  return findings.map((f) => {
    const a = by.get(f.code);
    if (!a || f.method !== "manual" || f.human) return f;
    return { ...f, result: "needs_human", evidence: { ...f.evidence, suggestion: { reviewer: reviewerId, answer: a.answer, explanation: a.explanation.slice(0, 300), ...(a.region ? { region: a.region } : {}) } } };
  });
}
