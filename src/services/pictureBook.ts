// A picture book — a full-color storybook like the ones in bookshops:
// the story written for reading aloud (with its cast, and each page's
// shot and layout), and the prompts for its pictures: a model sheet per
// character, then each page drawn from those sheets, a cheap draft first
// and the final picture repainted over the approved draft.
// The model's JSON is untrusted: parsePictureBookPlan() keeps only
// well-formed, bounded fields. Pure — no I/O.

import { STORY_LANGUAGES, type StoryLanguage } from "@/services/storyBook";
import { artStyle, pageLayout, palette, shot, textPlace, type PageLayout, type Shot, type TextPlace } from "@/lib/pictureBookStyles";
import type { AgeValue } from "@/lib/imageInput";
import { composeStylePrompt, presetById, snapshotOf, type StyleSnapshot } from "@/lib/styleLibrary";
import { FULL_ART_BAND, FULL_ART_CORNER } from "@/lib/editorialLayouts";

export const PICTURE_BOOK_PAGES = [12, 16, 24, 32] as const;
export const MAX_PICTURE_BOOK_PAGES = 32;
export const MAX_CAST = 5;
export const MAX_PAGE_TEXT = 420;
const AGES = ["3-5", "6-8", "9+"] as const;

export interface CastMember {
  /** Short stable key ("hare"), what pages refer to. */
  id: string;
  /** The name in the story's language ("Ο Λαγός ο Γρηγόρης"). */
  name: string;
  /** A fixed English visual description WITH colors: species/kind, build, face, clothes, accessories, marks. */
  look: string;
}

export interface PictureBookPage {
  /** The words on the page, in the story's language. *Starred* words are printed in the accent color. */
  text: string;
  /** The picture (English). */
  scene: string;
  /** Ids of the cast members in the picture. */
  cast: string[];
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
  /** A short line a character says, shown in a speech bubble (a few pages only). */
  bubble?: { who: string; text: string };
}

/** Longest speech-bubble line. */
export const MAX_BUBBLE = 80;

export interface PictureBookPlan {
  title: string;
  ageGroup: AgeValue;
  cast: CastMember[];
  pages: PictureBookPage[];
  /** The back-cover text, 2–3 sentences, in the story's language. */
  blurb: string;
  /** A suggested dedication line (the user can change it). */
  dedication: string;
  /** Phase 4: what the cover picture shows, in the person's words (optional; absent — the usual iconic moment). */
  coverScene?: string;
}

/** The longest cover note the studio takes (the picture route reads at most 500 characters of a scene). */
export const COVER_SCENE_MAX = 380;

/**
 * The cover's picture request: the person's own cover note when there is one, else the usual iconic moment with
 * every character. With a note, the cast is the characters it names (by name, any case) — all of them when it names none.
 */
/** The cover keeps a calm area for the title the layout sets later. */
export const COVER_TITLE_SPACE = "Keep the top third calm and empty for the title; draw no letters.";

export function coverPageOf(plan: Pick<PictureBookPlan, "title" | "cast" | "coverScene">): PictureBookPage {
  const note = plan.coverScene?.trim().slice(0, COVER_SCENE_MAX) ?? "";
  const named = note ? plan.cast.filter((c) => c.name.trim() && note.toLocaleLowerCase().includes(c.name.trim().toLocaleLowerCase())) : [];
  return {
    text: "",
    // The title is never sent to be drawn: the layout sets it as real, editable text in the space kept for it.
    scene: `The front cover illustration of a picture book: ${note || "the main characters together in an inviting, iconic moment from the story, looking out at the reader."} ${COVER_TITLE_SPACE}`,
    cast: (named.length ? named : plan.cast).map((c) => c.id),
    shot: "medium",
    layout: "full",
    textPlace: "top",
  };
}

export interface PictureBookRequest {
  /** The idea, or a whole story to lay out. */
  idea: string;
  lang: StoryLanguage;
  pages: number;
  age?: AgeValue;
  /** A personalised book: the hero is this child (their name, and how they look in English). */
  hero?: { name: string; look?: string };
  /** A series: characters from the earlier books, kept exactly (ids, names, looks). */
  cast?: CastMember[];
}

/** A series' characters as sent by the browser: cleaned, at most MAX_CAST. */
export function parseSeriesCast(raw: unknown): CastMember[] {
  if (!Array.isArray(raw)) return [];
  const out: CastMember[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const m = c as Record<string, unknown>;
    const id = keyOf(m.id);
    const name = text(m.name, 60);
    const look = text(m.look, 400);
    if (id && name && look && !out.some((x) => x.id === id)) out.push({ id, name, look });
  }
  return out.slice(0, MAX_CAST);
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const keyOf = (v: unknown) => text(v, 24).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

/** Words per page that read well aloud at each age. */
export const WORDS_PER_PAGE: Record<AgeValue, string> = { "3-5": "8 to 35 words", "6-8": "25 to 70 words", "9+": "40 to 90 words" };

export function buildPictureBookPrompt(request: PictureBookRequest): string {
  const language = STORY_LANGUAGES.find((l) => l.value === request.lang)?.name ?? "Greek";
  const pages = Math.max(8, Math.min(MAX_PICTURE_BOOK_PAGES, Math.round(request.pages) || 16));
  const age = request.age;
  return [
    "You are an award-winning children's picture-book author and art director. Write a picture book that reads beautifully aloud and plan its pictures. Reply with a JSON object with exactly these keys:",
    `- "title": a short, warm, memorable title in ${language}.`,
    `- "ageGroup": ${age ? `"${age}"` : 'one of "3-5", "6-8", "9+" (from the request; "3-5" if it doesn\'t say)'}.`,
    `- "cast": the recurring characters (1 to ${MAX_CAST}; the hero first). Each {"id": a short lowercase English key like "hare", "name": the name used in the story, in ${language}, "look": a precise English visual description WITH colors that never changes — species or kind, size and build, face and eyes, hair or fur, clothes, one or two distinctive accessories or marks}. Only characters who appear in two or more pages; crowds and one-off animals are not cast.`,
    `- "pages": exactly ${pages} story pages. Each {`,
    `    "text": the words printed on that page in ${language} — ${WORDS_PER_PAGE[age ?? "3-5"]} for this age. Mark at most one or two key words per page (a sound, a feeling, the refrain) with *asterisks*, and not on every page;`,
    '    "scene": a concrete English description of the picture: who (by cast name), doing what, where, the mood and the light — what the reader can see, not what they think;',
    '    "cast": the ids of the cast members in the picture;',
    '    "shot": "wide", "medium" or "close";',
    '    "layout": "full" (picture fills the page, words over a calm part of it — most pages), "framed" (picture above, words below), "spot" (mostly words with a small vignette — for quiet or reflective moments), or "spread" (one wide picture across two pages — use for the one or two biggest moments only, never the first or last page);',
    '    "textPlace": where the words sit on the picture — "top", "bottom", "left" or "right" — chosen so the scene keeps that part calm (sky, grass, wall, water);',
    `    "bubble": on at most a third of the pages, a short funny or lively line (max 8 words, in ${language}) one character in the picture says out loud, shown in a speech bubble — it adds to the text, never repeats it; "" on the other pages;`,
    '    "bubbleBy": the id of the character saying it ("" when there is no bubble).}',
    `- "blurb": 2 or 3 inviting sentences for the back cover in ${language}, without spoilers.`,
    `- "dedication": one short warm dedication line in ${language}.`,
    "",
    "How to write it like a real picture book:",
    "- A clear arc: a cosy opening that shows the hero's world, a want or a problem, rising tries that fail or get funnier, a turning point, a satisfying (often surprising) ending and a quiet last page.",
    "- Read-aloud music: short sentences, rhythm, sound words, a gentle refrain that comes back three or more times; end pages on a small question or suspense so the reader wants to turn the page.",
    "- Show, don't tell: the pictures carry what the words don't say; never state the moral.",
    "- Vary the pictures: open with a wide shot, mix in medium shots and a few close-ups for feelings, and keep the cast looking the same everywhere.",
    request.hero
      ? `- This is a personalised book: the hero is a child called ${JSON.stringify(request.hero.name.slice(0, 40))}${request.hero.look ? `, who looks like this: ${JSON.stringify(request.hero.look.slice(0, 300))}` : ""}. Use that exact name in the text, make them the first cast member with that look, and give them a brave, kind, funny part.`
      : "",
    request.cast?.length
      ? `- This book continues a series. Its recurring characters are given: ${JSON.stringify(request.cast.map((c) => ({ id: c.id, name: c.name, look: c.look })))}. Put them in "cast" with exactly these ids, names and looks (you may add up to ${Math.max(0, MAX_CAST - request.cast.length)} new characters) and tell a NEW adventure that stands on its own.`
      : "",
    "If the request is already a story, keep its characters, events and order (and its title if it has one) and shape it into pages in its own words, shortened as needed. If it is a well-known tale, retell it freshly in your own words.",
    "Keep everything gentle and G-rated. Reply with the JSON object only.",
    "",
    `Request: ${JSON.stringify(request.idea)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export const PICTURE_BOOK_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    ageGroup: { type: "string", enum: [...AGES] },
    cast: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, look: { type: "string" } }, required: ["id", "name", "look"], additionalProperties: false } },
    pages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          scene: { type: "string" },
          cast: { type: "array", items: { type: "string" } },
          shot: { type: "string", enum: ["wide", "medium", "close"] },
          layout: { type: "string", enum: ["full", "framed", "spot", "spread"] },
          textPlace: { type: "string", enum: ["top", "bottom", "left", "right"] },
          bubble: { type: "string" },
          bubbleBy: { type: "string" },
        },
        required: ["text", "scene", "cast", "shot", "layout", "textPlace", "bubble", "bubbleBy"],
        additionalProperties: false,
      },
    },
    blurb: { type: "string" },
    dedication: { type: "string" },
  },
  required: ["title", "ageGroup", "cast", "pages", "blurb", "dedication"],
  additionalProperties: false,
};

export function parsePictureBookPlan(raw: unknown): PictureBookPlan {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cast: CastMember[] = [];
  for (const item of Array.isArray(o.cast) ? o.cast : []) {
    const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const id = keyOf(it.id) || keyOf(it.name) || `c${cast.length + 1}`;
    const name = text(it.name, 60);
    const look = text(it.look, 500);
    if (!name || !look || cast.some((c) => c.id === id)) continue;
    cast.push({ id, name, look });
    if (cast.length === MAX_CAST) break;
  }
  const ids = new Set(cast.map((c) => c.id));
  const pages: PictureBookPage[] = [];
  for (const item of Array.isArray(o.pages) ? o.pages : []) {
    const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const pageText = text(it.text, MAX_PAGE_TEXT);
    const scene = text(it.scene, 500);
    if (!pageText || !scene) continue;
    const pageCast = [...new Set((Array.isArray(it.cast) ? it.cast : []).map(keyOf).filter((id) => ids.has(id)))];
    const bubble = text(it.bubble, MAX_BUBBLE).replace(/\*/g, "");
    const by = keyOf(it.bubbleBy);
    pages.push({
      text: pageText,
      scene,
      cast: pageCast,
      shot: shot(it.shot),
      layout: pageLayout(it.layout),
      textPlace: textPlace(it.textPlace),
      ...(bubble ? { bubble: { who: ids.has(by) ? by : (pageCast[0] ?? ""), text: bubble } } : {}),
    });
    if (pages.length === MAX_PICTURE_BOOK_PAGES) break;
  }
  if (pages.length === 0) throw new Error("The story had no pages.");
  // A spread can't open or close the book, and the model isn't always careful about it.
  for (const i of [0, pages.length - 1]) if (pages[i].layout === "spread") pages[i] = { ...pages[i], layout: "full" };
  return {
    title: text(o.title, 80) || pages[0].text.replace(/\*/g, "").slice(0, 40),
    ageGroup: AGES.includes(o.ageGroup as AgeValue) ? (o.ageGroup as AgeValue) : "3-5",
    cast,
    pages,
    blurb: text(o.blurb, 400),
    dedication: text(o.dedication, 140),
  };
}

// ---------------------------------------------------------------- writing help

export const REWRITE_ACTIONS = ["simpler", "funnier", "rhyme", "shorter", "longer", "refrain", "fix"] as const;
export type RewriteAction = (typeof REWRITE_ACTIONS)[number];

const REWRITE_HOW: Record<RewriteAction, string> = {
  simpler: "Make it simpler for a young child: short everyday words and short sentences, same meaning.",
  funnier: "Make it funnier and more playful — a funny detail, a sound word or a surprise — same events.",
  rhyme: "Turn it into gentle rhyming lines that read aloud well, same meaning.",
  shorter: "Make it shorter — about half as many words — keeping what matters.",
  longer: "Make it a little richer: one more vivid detail or a line of dialogue, still short.",
  refrain: "Weave in the book's refrain (or invent a short catchy one if none is given) naturally.",
  fix: "Correct spelling, grammar, accents and punctuation only. Change nothing else.",
};

export function buildRewritePrompt(input: { text: string; action: RewriteAction; lang: StoryLanguage; age?: AgeValue; refrain?: string; context?: string }): string {
  const language = STORY_LANGUAGES.find((l) => l.value === input.lang)?.name ?? "Greek";
  return [
    `You are editing one page of a children's picture book written in ${language}${input.age ? ` for ages ${input.age}` : ""}.`,
    REWRITE_HOW[input.action],
    input.action === "refrain" && input.refrain ? `The refrain: ${JSON.stringify(input.refrain.slice(0, 120))}.` : "",
    input.context ? `The story so far, for context only: ${JSON.stringify(input.context.slice(0, 1200))}` : "",
    `Keep it in ${language}. Keep any *starred* key word marking if it still fits. Reply with JSON {"text": the new page text}.`,
    "",
    `Page text: ${JSON.stringify(input.text.slice(0, MAX_PAGE_TEXT))}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export const REWRITE_SCHEMA = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false };

export function parseRewrite(raw: unknown): string {
  const out = text((raw as { text?: unknown } | null)?.text, MAX_PAGE_TEXT);
  if (!out) throw new Error("The rewrite was empty.");
  return out;
}

// ---------------------------------------------------------------- pictures

export interface ArtLook {
  style: string;
  palette: string;
  age?: AgeValue;
  /**
   * The book's frozen style (lib/styleLibrary.ts): when present it is the
   * whole art direction — a library preset as it was when the book began,
   * or the user's own style, with the book's overrides.
   */
  spec?: StyleSnapshot;
}

export const NO_TEXT = "Absolutely no text, letters, words, numbers, labels or signatures anywhere in the picture.";
/** The picture is the illustration itself: never a framed, mocked-up or annotated image of it (Visual Bible prompts; legacy prompts stay byte-identical). */
export const CLEAN_ART = "The picture is the illustration itself: no frame, border, watermark, mock-up, picture of an open book or page, and no prompt or instruction text.";

/**
 * The style lines for a picture. `colorless` (a coloring page drawn with a
 * Visual Bible) leaves out the palette, lighting and texture.
 */
export function lookClauses(look: ArtLook, colorless = false): string[] {
  // A composed style keeps the little ones' clarity on the characters while the world around them stays rich.
  const forLittleOnes = look.age === "3-5" ? (composedLook(look) ? "For little children: simple, clearly readable character silhouettes and expressive faces, set in a rich, detailed environment." : "For little children: simple, readable shapes and clear expressions.") : "";
  // A library style without a snapshot (an older client) is composed from the preset as it is now.
  const library = presetById(look.style);
  const spec = look.spec ?? (library && library.family !== "classic" ? snapshotOf(library, { paletteId: look.palette }) : undefined);
  if (spec) return [composeStylePrompt(colorless ? { ...spec, palette: "", lighting: "", texture: "" } : spec), forLittleOnes].filter(Boolean);
  return [artStyle(look.style).prompt, colorless ? "" : palette(look.palette).prompt, forLittleOnes].filter(Boolean);
}

/** The character model sheet: one character, several views, on white. */
export function buildSheetPrompt(member: Pick<CastMember, "name" | "look">, look: ArtLook, fromPhoto: boolean): string {
  return [
    fromPhoto
      ? "The attached photo shows a real child. Turn them into a friendly illustrated storybook character who is clearly recognisable (face shape, hair, skin tone, glasses or other features) but drawn in the style below — not photographic."
      : "",
    "A character model sheet for a children's picture book, on plain white paper.",
    `The character: ${member.look}`,
    "Show the same character three times side by side: a front view, a side view, and one lively expression. Full body, the same proportions, colors and clothes in every pose, evenly lit.",
    ...lookClauses(look),
    "No background scenery.",
    NO_TEXT,
  ]
    .filter(Boolean)
    .join("\n");
}

export const SHOT_HOW: Record<Shot, string> = {
  wide: "Wide shot: the whole setting, the characters small to medium in it.",
  medium: "Medium shot: the characters from head to knees or full body, filling a good part of the picture.",
  close: "Close-up: the main character's face and hands large, showing the feeling clearly.",
};

export const TEXT_SPACE: Record<TextPlace, string> = {
  top: "Keep the top third calm and simple (soft sky, plain wall or faded background) with nothing important in it — the words are printed there.",
  bottom: "Keep the bottom third calm and simple (soft grass, floor, water or ground) with nothing important in it — the words are printed there.",
  left: "Keep the left third calm and simple with nothing important in it — the words are printed there; put the action on the right.",
  right: "Keep the right third calm and simple with nothing important in it — the words are printed there; put the action on the left.",
};

export interface PageArtRequest {
  /** The front cover (its own composition, with room for the title). */
  cover?: boolean;
  scene: string;
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
  /**
   * The cast members in the picture. `sheet: false` — their model sheet is
   * not attached (not drawn yet), so they are drawn from words alone; the
   * attached sheets follow the order of the members with `sheet` true (or
   * unset). Matched by id upstream, never by position.
   */
  cast: (Pick<CastMember, "name" | "look"> & { id?: string; sheet?: boolean })[];
  avoid?: string[];
}

/** How the picture sits on the page. */
export function layoutLine(layout: PageLayout): string {
  return layout === "spread"
    ? "A wide double-page panorama: it is printed across two facing pages, so keep every face and the key action away from the vertical center line (the fold)."
    : layout === "spot"
      ? "A vignette: the scene on plain white paper with soft faded edges and lots of white around it — no full background, no frame."
      : "Full-bleed artwork that runs to every edge — no border, frame or white margin.";
}

// ---------------------------------------------------------------- composition first (premium-watercolor)

/** The style whose pictures are painted for their planned page: the composition block below replaces the generic text-space and vignette lines. */
export const COMPOSED_STYLE = "premium-watercolor";
export const composedLook = (look: ArtLook) => (look.spec?.id ?? look.style) === COMPOSED_STYLE;

const pct = (n: number) => `${Math.round(n * 100)}%`;
/** The cover title's area (cover.full-art: the title band over the top of the cover). */
export const COVER_TITLE_SHARE = 0.34;

/**
 * Where the words will sit on the finished page and where the subject goes — the same areas the digital layout
 * uses (FULL_ART_BAND, FULL_ART_CORNER), so the painting is made for its page instead of being fitted to it.
 */
export function pageCompositionLines(page: Pick<PageArtRequest, "layout" | "textPlace" | "cover">): string[] {
  const quiet = "Make it naturally quiet within the painted scene — open sky, mist, still water or shadowed ground, with soft tonal variation and no hard edges — and keep every face, character, hand and important object out of it. The real words are set over it later on a soft gradient: paint no text.";
  if (page.cover)
    return [
      "The front cover painting: its own composition, not a page of the story reused — one iconic, inviting moment that still reads at thumbnail size.",
      "It fills the whole cover and runs to every edge of the picture.",
      `Title area: the top ${pct(COVER_TITLE_SHARE)} of the picture, the full width. ${quiet}`,
      "Keep the bottom 10% simple too (the author's name goes there). Place the main characters in the middle and lower part, on a third line, at a size that reads from afar.",
    ];
  if (page.layout === "spot") return ["A small spot illustration: paint the scene to the edges of its picture (no white margin or fade); the page shows it small, with room around it."];
  if (page.layout === "framed") return ["The page shows this picture whole inside a frame, with the words beside it: paint the scene to every edge of the picture (no white margin or fade)."];
  const full = page.layout === "spread" ? layoutLine("spread") : "A full-page painting that runs to every edge of the picture (a digital page — nothing is trimmed): no border, frame, margin or vignette.";
  const area =
    page.textPlace === "left"
      ? `Text area: the upper-left corner — from the left edge to ${pct(FULL_ART_CORNER.w)} across, and from the top to ${pct(FULL_ART_CORNER.h)} down.`
      : page.textPlace === "right"
        ? `Text area: the upper-right corner — from ${pct(1 - FULL_ART_CORNER.w)} across to the right edge, and from the top to ${pct(FULL_ART_CORNER.h)} down.`
        : page.textPlace === "bottom"
          ? `Text area: the bottom ${pct(FULL_ART_BAND)} of the picture, the full width.`
          : `Text area: the top ${pct(FULL_ART_BAND)} of the picture, the full width.`;
  const subject =
    page.textPlace === "left"
      ? "Place the main subject in the right and lower part of the picture, outside the text area."
      : page.textPlace === "right"
        ? "Place the main subject in the left and lower part of the picture, outside the text area."
        : page.textPlace === "bottom"
          ? "Place the main characters and the action above the text area, on a third line — not dead centre."
          : "Place the main characters and the action below the text area, on a third line — not dead centre.";
  return [full, `${area} ${quiet}`, subject];
}

/** The members whose model sheets are attached, in attachment order. */
export const withSheets = (cast: PageArtRequest["cast"]) => cast.filter((c) => c.sheet !== false);

/** A story page, drawn from the cast's model sheets (attached in `cast` order). */
export function buildPagePrompt(page: PageArtRequest, look: ArtLook): string {
  const attached = withSheets(page.cast);
  const unattached = page.cast.filter((c) => c.sheet === false);
  const sheets = attached.length
    ? [
        `The attached image${attached.length > 1 ? "s are model sheets" : " is the model sheet"} for this book's characters, in this order: ${attached.map((c, i) => `image ${i + 1} — ${c.name}`).join("; ")}.`,
        "Draw every one of them EXACTLY as on their sheet — same species, proportions, colors, clothes and accessories — but in a brand-new scene and pose. Do not copy the sheets' layout, white background or poses.",
        ...attached.map((c) => `${c.name}: ${c.look}`),
      ]
    : [];
  const described = unattached.length ? [`Also in the picture, drawn from this description alone (no sheet is attached for ${unattached.length > 1 ? "them" : "this character"}): ${unattached.map((c) => `${c.name}: ${c.look}`).join("; ")}.`] : [];
  const composed = composedLook(look);
  return [
    ...sheets,
    ...described,
    `The scene: ${page.scene}`,
    SHOT_HOW[page.shot],
    ...(composed
      ? pageCompositionLines(page)
      : [layoutLine(page.layout), page.layout === "full" || page.layout === "spread" ? TEXT_SPACE[page.textPlace] : ""]),
    ...lookClauses(look),
    page.avoid?.length ? `Important — an earlier attempt went wrong, so make sure of this: ${page.avoid.slice(0, 6).join("; ")}.` : "",
    NO_TEXT,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The final picture: the approved draft (attached first) repainted at full finish, the cast's sheets after it. */
export function buildFinalPrompt(page: PageArtRequest, look: ArtLook): string {
  return [
    "The first attached image is the approved draft of this picture-book page. Repaint it as the finished, print-quality illustration: keep EXACTLY the same composition, framing, positions, poses, expressions, colors and the same calm empty area for the words — only add finish: cleaner shapes, richer texture and detail, refined light.",
    withSheets(page.cast).length ? `The other attached images are the characters' model sheets, in this order: ${withSheets(page.cast).map((c, i) => `image ${i + 2} — ${c.name}`).join("; ")}. Make sure each character matches their sheet.` : "",
    `The scene: ${page.scene}`,
    ...lookClauses(look),
    NO_TEXT,
  ]
    .filter(Boolean)
    .join("\n");
}
