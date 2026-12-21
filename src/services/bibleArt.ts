// The prompt for one picture drawn with a Visual Style Bible
// (lib/visualBible.ts) — phase 1C. A book without a Bible never comes here:
// its prompts are built by services/pictureBook.ts exactly as before.
//
// Deterministic, in a fixed hierarchy (an earlier section always wins):
//   1. mandatory safety and category rules (no text; coloring rules);
//   2. the approved style snapshot;
//   3. the Bible's canonical identity and continuity rules;
//   4. the characters, place and objects in this picture, by stable id;
//   5. the approved variations for this page (states, exceptions);
//   6. the page itself: scene, shot, layout, room for the words;
// then the map of the attached pictures, each named with its entity's id.
// With an approved art direction (phase 1D, lib/artDirection.ts) section 6
// becomes the page's art direction and composition, and section 7 the
// narrative action — without one, every prompt is exactly as in 1C.
// Pure — no I/O.

import { CLEAN_ART, composedLook, layoutLine, lookClauses, NO_TEXT, pageCompositionLines, SHOT_HOW, TEXT_SPACE, type ArtLook, type CastMember, type PageArtRequest } from "@/services/pictureBook";
import {
  BIBLE_PROMPT_VERSION,
  describeCharacter,
  ownedRulesFor,
  planReferences,
  selectForPage,
  unownedMentions,
  type OwnedRule,
  type BibleContent,
  type BibleSelection,
  type BibleSnapshot,
  type CharacterEntry,
  type LocationEntry,
  type PropEntry,
  type ReferencePlan,
} from "@/lib/visualBible";
import { CAMERA_HOW, COMPOSITION_HOW, DEPTH_HOW, DIRECTION_PROMPT_VERSION, KIND_HOW, placeWords, type CompositionGeometry, type SceneDirection } from "@/lib/artDirection";

export type BibleCategory = "picture-book" | "coloring";

export const SAFETY_LINE = "A picture for a children's book: friendly, gentle and age-appropriate — nothing frightening, violent or unsuitable for children.";
export const COLORING_LINE = "Coloring page: clean, confident black outlines on pure white paper; closed shapes large enough to color in; no color, no fills, no gray, no shading, no gradients.";
export const PRECEDENCE_LINE = "The sections below are in order of importance: if anything conflicts, the earlier section wins.";

export interface BibleArtRequest {
  kind: "sheet" | "page" | "final";
  /** The frozen snapshot (for provenance) and the content in force for this book (its overrides applied). */
  snapshot: Pick<BibleSnapshot, "bibleId" | "version" | "fingerprint">;
  bible: BibleContent;
  /** The book's own style, used when the Bible has none of its own. */
  look: ArtLook;
  category: BibleCategory;
  quality: "draft" | "print";
  /** For a sheet: the character drawn. */
  member?: Pick<CastMember, "id" | "name" | "look">;
  /** For a page or final. */
  page?: Omit<PageArtRequest, "cast"> & { cast: (Pick<CastMember, "name" | "look"> & { id: string })[]; pageNumber: number; location?: string; props?: string[] };
  /** The book's model sheets by cast id (storage ids). */
  sheets?: Record<string, string | undefined>;
  /** Pictures the server couldn't read: left out and reported. */
  unavailable?: ReadonlySet<string>;
  /** The page's approved art direction (phase 1D) — absent: the prompt is exactly as in 1C. */
  direction?: { snapshot: { id: string; version: number; fingerprint: string }; scene: SceneDirection; geometry: CompositionGeometry };
}

export interface BibleArtPlan {
  prompt: string;
  selection: BibleSelection;
  references: ReferencePlan;
  manifest: BibleManifest;
}

export interface BibleManifest {
  promptVersion: string;
  bible: { id: string; version: number; fingerprint: string };
  kind: BibleArtRequest["kind"];
  category: BibleCategory;
  pageNumber: number;
  characters: string[];
  outsideBible: string[];
  location: string | null;
  props: string[];
  states: string[];
  exceptions: string[];
  references: { asset: string; entityId: string; label: string }[];
  dropped: { asset: string; entityId: string }[];
  missing: { entityId: string; reason: string }[];
  cap: number;
  overRecommended: boolean;
  /** Owned rules that applied to this picture (phase 1D.1), by id. */
  ownedRules: string[];
  /**
   * Bible-wide rules with no owner that name an entry. They are still sent
   * (compatibility) and reported here; `elsewhere` lists the named entries
   * that are NOT in this picture: the case that leaked Pip's scarf onto Moss.
   */
  ambiguousRules: { text: string; mentions: string[]; elsewhere: string[] }[];
  /** Present only with an approved art direction. */
  direction?: {
    promptVersion: string;
    id: string;
    version: number;
    fingerprint: string;
    purpose: SceneDirection["purpose"];
    kind: SceneDirection["kind"];
    camera: SceneDirection["camera"];
    composition: SceneDirection["composition"];
    focal: string;
    geometry: CompositionGeometry;
  };
}

const join = (xs: string[]) => xs.filter(Boolean).join("; ");
const section = (title: string, lines: string[]) => {
  const body = lines.filter(Boolean);
  return body.length ? [`${title}:`, ...body.map((l) => `- ${l}`)].join("\n") : "";
};

/**
 * `cover`: the Bible's typography rule (room for the title) is used on the
 * cover only — a story page has its own place for the words (section 6), and
 * the two must never contradict each other.
 */
function identityLines(b: BibleContent, category: BibleCategory, cover: boolean): string[] {
  const i = b.identity;
  const color = category !== "coloring";
  const c = b.continuity;
  return [
    i.medium && `Medium: ${i.medium}`,
    color && i.palette ? `Palette: ${i.palette}` : "",
    color && i.colorRules.length ? `Color rules: ${join(i.colorRules)}` : "",
    color && i.lighting ? `Lighting: ${i.lighting}` : "",
    color && i.texture ? `Texture: ${i.texture}` : "",
    i.composition.length ? `Composition: ${join(i.composition)}` : "",
    i.atmosphere && `Atmosphere: ${i.atmosphere}`,
    i.lineWeight && `Line weight: ${i.lineWeight}`,
    i.detailLevel && `Level of detail: ${i.detailLevel}`,
    i.must.length ? `Always: ${join(i.must)}` : "",
    i.avoid.length ? `Never: ${join(i.avoid)}` : "",
    i.negativeSpace && `Negative space: ${i.negativeSpace}`,
    cover && i.typography ? `Room for the title (cover): ${i.typography}` : "",
    c.identity ? "Every recurring character, place and object keeps exactly the identity defined below, on every page." : "",
    c.proportions ? "Characters keep the same proportions and size relative to each other." : "",
    c.costume ? "Recurring clothing and accessories stay the same unless a change is approved below." : "",
    c.style ? "The rendering style stays the same on every page." : "",
    c.environment ? "Recurring places keep their layout, architecture and landmarks; only the approved variations (time of day, weather, season) change." : "",
    ...c.rules,
  ];
}

const colorless = (c: CharacterEntry): CharacterEntry => ({ ...c, colors: [] });

function characterLine(c: CharacterEntry, category: BibleCategory): string {
  return [
    `[${c.id}] ${c.name}${c.role ? ` (${c.role})` : ""}: ${describeCharacter(category === "coloring" ? colorless(c) : c)}`,
    c.fixed.length ? `never changes: ${join(c.fixed)}` : "",
    c.mayVary.length ? `may vary: ${join(c.mayVary)}` : "",
    c.personality && `personality: ${c.personality}`,
    c.expressions && `expressions: ${c.expressions}`,
  ]
    .filter(Boolean)
    .join(". ");
}

function locationLine(l: LocationEntry, category: BibleCategory): string {
  return [
    `[${l.id}] ${l.name}: ${l.description}`,
    l.architecture && `architecture: ${l.architecture}`,
    l.landscape && `landscape: ${l.landscape}`,
    l.landmarks.length ? `landmarks: ${join(l.landmarks)}` : "",
    category !== "coloring" && l.colors.length ? `colors: ${join(l.colors)}` : "",
    l.details.length ? `always there: ${join(l.details)}` : "",
    l.mayVary.length ? `may vary: ${join(l.mayVary)}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}

function propLine(p: PropEntry, category: BibleCategory): string {
  return [
    `[${p.id}] ${p.name} (${p.kind}): ${p.description}`,
    category !== "coloring" && p.colors.length ? `colors: ${join(p.colors)}` : "",
    p.mayVary.length ? `may vary: ${join(p.mayVary)}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}

/** An owned rule, with its owners named by id and name: "Rule for [pip] Pip: …". */
function ownedLine(r: OwnedRule, names: Map<string, string>): string {
  return `Rule for ${r.about.map((id) => `[${id}] ${names.get(id) ?? id}`).join(" and ")}: ${r.text}`;
}

const SIDED = /\b(left|right)\b/i;
const COUNTED = /\b(one|two|three|four|five|six|seven|eight|nine|ten|single|pair|\d+)\b/i;

/**
 * How the characters' identity is to be read (phase 1D.1): what must always be
 * recognisable, what shows only when the angle allows it, what may change and
 * what may not. Generic: it names no character, only the ones in the picture.
 */
function identityRules(chars: readonly CharacterEntry[], sheet: boolean): string[] {
  if (!chars.length) return [];
  const text = (c: CharacterEntry) => [c.face, c.surface, c.clothing, c.accessories, c.proportions, ...c.fixed].join(" ");
  const own = (c: CharacterEntry) => [c.clothing, c.accessories].filter(Boolean).join("; ");
  return [
    "Identity: each character's species, face, markings, colors, proportions, clothing and accessories are exactly as described for that character and never change, except through an approved variation below. Poses and expressions may change.",
    chars.some((c) => c.fixed.length) ? "A 'never changes' detail is shown in every view or pose where that part of the body faces the viewer; it is never moved to another place, and never invented where that part is turned away." : "",
    chars.some((c) => SIDED.test(text(c))) ? "Left and right in these descriptions mean the character's OWN left and right: in a front view, the character's left side appears on the viewer's right." : "",
    chars.some((c) => COUNTED.test(text(c))) ? "Numbers in these descriptions are exact: 'three stripes' means exactly three, no more and no fewer." : "",
    sheet
      ? chars.map((c) => `[${c.id}] ${c.name} wears and carries only ${own(c) ? `what is listed for [${c.id}] (${own(c)})` : `what is listed for [${c.id}] — no clothing or accessories`}: nothing that belongs to any other character.`).join(" ")
      : chars.length > 1
        ? "Each character wears and carries only their own listed clothing and accessories; never give one character's clothing, accessory or marking to another."
        : `[${chars[0].id}] ${chars[0].name} wears and carries only what is listed for [${chars[0].id}]: nothing that belongs to any other character.`,
  ];
}

const PURPOSE_HOW: Record<SceneDirection["purpose"], string> = {
  opening: "the opening — introduce the hero's world",
  setup: "setting the scene",
  problem: "the problem appears",
  rising: "the adventure builds",
  turning: "the turning point",
  climax: "the climax — the biggest moment of the story",
  resolution: "the resolution",
  closing: "the quiet ending",
  transition: "a transition between places or times",
};

/** Section 6 with an approved art direction: how this page is staged and where things go. */
function directionLines(d: NonNullable<BibleArtRequest["direction"]>, category: BibleCategory, names: Map<string, string>, composed = false): string[] {
  const s = d.scene;
  const g = d.geometry;
  const coloring = category === "coloring";
  const withText = s.frame.layout === "full" || s.frame.layout === "spread";
  const safe = Math.max(1, Math.round(Math.min(g.safe.x, g.safe.y) * 100));
  const when = [s.time && `time of day: ${s.time}`, s.weather && `weather: ${s.weather}`].filter(Boolean).join(", ");
  return [
    `Story beat: ${PURPOSE_HOW[s.purpose]}.`,
    KIND_HOW[s.kind],
    coloring ? "A straight, clear view — no dramatic camera angles." : CAMERA_HOW[s.camera],
    COMPOSITION_HOW[s.composition],
    s.focal ? `Focal point: ${s.focal}, placed in ${placeWords(g.focal)} of the picture.` : "",
    s.foreground ? `Foreground: ${s.foreground}.` : "",
    s.middleground ? `Middle ground: ${s.middleground}.` : "",
    s.background ? `Background: ${s.background}.` : "",
    ...s.characters.filter((c) => c.pose || c.expression).map((c) => `[${c.id}] ${names.get(c.id) ?? c.id}: ${[c.pose && `pose — ${c.pose}`, c.expression && `expression — ${c.expression}`].filter(Boolean).join("; ")}.`),
    s.interaction ? `Interaction: ${s.interaction}.` : "",
    when ? `${when[0].toUpperCase()}${when.slice(1)}.` : "",
    !coloring && s.lighting ? `Lighting: ${s.lighting}.` : "",
    coloring ? "Keep the background simple, with large shapes and no tiny details." : DEPTH_HOW[s.depth],
    s.tone ? `Emotional tone: ${s.tone}.` : "",
    s.restrictions.length ? `Avoid on this page: ${join(s.restrictions)}.` : "",
    `Picture shape: ${g.ratio} (${g.orientation}).`,
    // A composed style (premium-watercolor) paints for the planned page: exact text area and subject place instead of the generic lines.
    ...(composed && !coloring ? pageCompositionLines(s.frame) : [layoutLine(s.frame.layout), withText ? TEXT_SPACE[s.frame.textPlace] : ""]),
    `Keep every face, hand and important object well inside the edges — at least ${safe}% in from each side; the edges may be trimmed in print.`,
  ];
}

/**
 * "Change it in words" on a picture-book page drawn with a Bible (phase 1D):
 * what must survive the change — the canonical identities of the
 * characters, place and objects in the picture, the approved variations for
 * the page, and the composition. Text only: no picture is added.
 */
export function editKeepLines(b: BibleContent, input: { pageNumber: number; scene: string; cast: readonly string[] }, category: BibleCategory = "picture-book"): string[] {
  const sel = selectForPage(b, { pageNumber: input.pageNumber, scene: input.scene, cast: input.cast });
  const names = new Map<string, string>([...b.characters, ...b.locations, ...b.props].map((e) => [e.id, e.name]));
  const entities = [
    ...sel.characters.map((c) => characterLine(c, category)),
    sel.location ? locationLine(sel.location, category) : "",
    ...sel.props.map((p) => propLine(p, category)),
    ...sel.states.map((s) => `[${s.entityId}] ${names.get(s.entityId)} on this page: ${s.state}`),
    ...sel.exceptions.map((e) => `${e.entityId ? `[${e.entityId}] ${names.get(e.entityId)}: ` : ""}${e.note}`),
    // Rules with an owner (phase 1D.1), only those whose owners are all in the picture; a Bible without them adds nothing.
    ...ownedRulesFor(b, new Set([...sel.characters.map((c) => c.id), ...(sel.location ? [sel.location.id] : []), ...sel.props.map((p) => p.id)]), category).map((r) => ownedLine(r, names)),
  ].filter(Boolean);
  if (!entities.length) return [];
  return [
    `Apart from the requested change, keep this book's approved look exactly: ${entities.join(" | ")}.`,
    "Keep the composition, framing, positions and the calm empty area for the words as they are.",
  ];
}

/** The prompt, the selection and the pictures to send, for one picture drawn with a Bible. */
export function composeBibleArt(req: BibleArtRequest): BibleArtPlan {
  const b = req.bible;
  const isSheet = req.kind === "sheet";
  const page = req.page;
  const pageNumber = isSheet ? 0 : (page?.pageNumber ?? 0);
  const castIds = isSheet ? (req.member ? [req.member.id] : []) : (page?.cast ?? []).map((c) => c.id);
  // An approved art direction names the place and objects itself: nothing else is matched from the scene.
  const direction = isSheet ? undefined : req.direction;
  const selection = selectForPage(
    b,
    isSheet
      ? { pageNumber: 0, scene: "", cast: castIds }
      : direction
        ? { pageNumber, scene: page?.scene ?? "", cast: castIds, location: direction.scene.location ?? undefined, props: direction.scene.props, exact: true }
        : { pageNumber, scene: page?.scene ?? "", cast: castIds, location: page?.location, props: page?.props },
  );
  // A sheet is drawn from the character's approved pictures, never from its own (not yet drawn) sheet.
  const references = planReferences(selection, { quality: req.quality, sheets: isSheet ? {} : req.sheets, fixed: req.kind === "final" ? 1 : 0, unavailable: req.unavailable });

  // 2. the style: the Bible's frozen style when it has one, else the book's.
  const look: ArtLook = b.identity.style ? { ...req.look, spec: b.identity.style } : req.look;
  const withText = !isSheet && (page?.layout === "full" || page?.layout === "spread");

  const outside = (isSheet ? (req.member ? [req.member] : []) : (page?.cast ?? [])).filter((c) => selection.outsideBible.includes(c.id));
  const entities = [
    ...selection.characters.map((c) => characterLine(c, req.category)),
    ...outside.map((c) => `${c.name}: ${c.look} (not in the Bible — drawn from this description)`),
    selection.location ? `Place — ${locationLine(selection.location, req.category)}` : "",
    ...selection.props.map((p) => `Object — ${propLine(p, req.category)}`),
  ];
  const names = new Map<string, string>([...b.characters, ...b.locations, ...b.props].map((e) => [e.id, e.name]));
  // Rules with an owner go only into pictures that show their owners (phase 1D.1).
  const shown = new Set<string>([...selection.characters.map((c) => c.id), ...(selection.location ? [selection.location.id] : []), ...selection.props.map((p) => p.id)]);
  const owned = ownedRulesFor(b, shown, req.category);
  entities.push(...owned.map((r) => ownedLine(r, names)), ...identityRules(selection.characters, isSheet));
  // Bible-wide rules that name an entry: still sent as before, and reported.
  const ambiguous = unownedMentions(b)
    .filter((m) => req.category !== "coloring" || m.source !== "colorRules")
    .map((m) => ({ text: m.text, mentions: m.mentions, elsewhere: m.mentions.filter((id) => !shown.has(id)) }));
  const variations = [
    ...selection.states.map((s) => `[${s.entityId}] ${names.get(s.entityId)} from page ${s.fromPage}: ${s.state}`),
    ...selection.exceptions.map((e) => `${e.entityId ? `[${e.entityId}] ${names.get(e.entityId)}: ` : ""}${e.note}`),
  ];

  const pageLines = isSheet
    ? [
        "A character model sheet for this book, on plain white paper.",
        `The character: [${req.member?.id}] ${req.member?.name} — only this one character, three times.`,
        "Three full-body views side by side, clearly separated, at exactly the same scale and height: a front view, a side view showing the character's own left side, and a back view.",
        "A neutral standing pose in every view, with a calm, friendly expression; the same proportions, colors, clothing and accessories in every view; evenly lit.",
        "Plain white background: no ground, scenery, props or other characters, and no text, labels, arrows or numbers.",
      ]
    : req.kind === "final"
      ? [
          "Repaint the approved draft (image 1) as the finished, print-quality illustration: keep EXACTLY the same composition, framing, positions, poses, expressions, colors and the same calm empty area for the words — only add finish: cleaner shapes, richer texture and detail, refined light.",
          `The scene: ${page?.scene ?? ""}`,
        ]
      : [
          `The scene: ${page?.scene ?? ""}`,
          page ? SHOT_HOW[page.shot] : "",
          ...(page && composedLook(look) && req.category !== "coloring"
            ? pageCompositionLines({ layout: page.layout, textPlace: page.textPlace, cover: pageNumber === 0 })
            : [page ? layoutLine(page.layout) : "", page && withText ? TEXT_SPACE[page.textPlace] : ""]),
          page?.avoid?.length ? `Important — an earlier attempt went wrong, so make sure of this: ${page.avoid.slice(0, 6).join("; ")}.` : "",
        ];

  const offset = req.kind === "final" ? 2 : 1;
  const map = references.refs.map((r, i) => `image ${i + offset} — ${names.get(r.entityId)} [${r.entityId}], ${r.label === "sheet" ? "model sheet" : r.kind === "character" ? `reference: ${r.label}` : `${r.kind} reference: ${r.label}`}`);
  const refLines = [
    req.kind === "final" ? "Image 1 is the approved draft of this page." : "",
    map.length ? `Attached pictures, in this order: ${map.join("; ")}.` : "",
    map.length ? "Use each attached picture only for the one character, place or object it names; never copy its layout, background or pose." : "",
    ...references.missing
      .filter((m) => !references.refs.some((r) => r.entityId === m.entityId))
      .filter((m, i, all) => all.findIndex((x) => x.entityId === m.entityId) === i)
      .map((m) => `No picture is attached for ${names.get(m.entityId)} [${m.entityId}]: draw ${m.kind === "character" ? "them" : "it"} from the description above.`),
    ...references.dropped
      .filter((d) => !references.refs.some((r) => r.entityId === d.entityId))
      .filter((d, i, all) => all.findIndex((x) => x.entityId === d.entityId) === i)
      .map((d) => `${names.get(d.entityId)} [${d.entityId}] has no picture attached here (limit reached): draw from the description above.`),
  ];

  const prompt = [
    section("1. Mandatory", [NO_TEXT, isSheet ? "" : CLEAN_ART, SAFETY_LINE, req.category === "coloring" ? COLORING_LINE : "", PRECEDENCE_LINE]),
    section("2. Style (approved)", lookClauses(look, req.category === "coloring")),
    section(`3. Visual Bible "${b.name}" v${req.snapshot.version} — identity`, identityLines(b, req.category, !isSheet && pageNumber === 0)),
    section("4. In this picture", entities),
    section("5. Approved variations for this page", variations),
    ...(direction && req.kind === "page"
      ? [section("6. Art direction and page composition", directionLines(direction, req.category, names, composedLook(look))), section("7. This picture", [`The scene: ${page?.scene ?? ""}`, page?.avoid?.length ? `Important — an earlier attempt went wrong, so make sure of this: ${page.avoid.slice(0, 6).join("; ")}.` : ""])]
      : [section("6. This picture", pageLines)]),
    section("References", refLines),
    req.category === "coloring" ? COLORING_LINE : "",
    NO_TEXT,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    prompt,
    selection,
    references,
    manifest: {
      promptVersion: BIBLE_PROMPT_VERSION,
      bible: { id: req.snapshot.bibleId, version: req.snapshot.version, fingerprint: req.snapshot.fingerprint },
      kind: req.kind,
      category: req.category,
      pageNumber,
      characters: selection.characters.map((c) => c.id),
      outsideBible: selection.outsideBible,
      location: selection.location?.id ?? null,
      props: selection.props.map((p) => p.id),
      states: selection.states.map((s) => s.id),
      exceptions: selection.exceptions.map((e) => e.id),
      references: references.refs.map((r) => ({ asset: r.asset, entityId: r.entityId, label: r.label })),
      dropped: references.dropped.map((r) => ({ asset: r.asset, entityId: r.entityId })),
      missing: references.missing.map((m) => ({ entityId: m.entityId, reason: m.reason })),
      cap: references.cap,
      overRecommended: references.overRecommended,
      ownedRules: owned.map((r) => r.id),
      ambiguousRules: ambiguous,
      ...(direction
        ? {
            direction: {
              promptVersion: DIRECTION_PROMPT_VERSION,
              ...direction.snapshot,
              purpose: direction.scene.purpose,
              kind: direction.scene.kind,
              camera: direction.scene.camera,
              composition: direction.scene.composition,
              focal: direction.scene.focal,
              geometry: direction.geometry,
            },
          }
        : {}),
    },
  };
}
