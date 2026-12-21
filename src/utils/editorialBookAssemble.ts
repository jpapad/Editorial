// A whole picture book in its editorial theme, ready for the digital PDF:
// cover, title page, copyright, dedication, the story pages, the closing page
// (and the narration page) — each laid out with the existing editorial
// layout families. Story pages choose their layout automatically
// (lib/autoLayout.ts): words never on the drawn part of a picture, pictures
// never cropped through it. No blank pages: a digital book has exactly the
// pages it shows. Pure: the browser measures text and pictures beforehand.

import { autoStoryPage, isArt, overlaysOnArt, COVER_LIMIT, ruleBreaks, type AutoChoice } from "@/lib/autoLayout";
import { framedArt, usableCrop, subjectCentre, type ArtFacts } from "@/lib/artFacts";
import { layoutFamily, type LaidOutPage, type LayoutInput, type LayoutNote, type LayoutParams } from "@/lib/editorialLayouts";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";
import { layoutOf, makeDesign, type AgeGroup, type BookDesign } from "@/lib/typography";
import type { BookPage, CropRect, PageObject, PageSpace } from "@/types/editor";
import { pageZones, objectRect, rectsOverlap } from "@/utils/pageGeometry";
import { listenPage, speechBubble, type Typography } from "@/utils/pictureBookLayout";
import { pageWords } from "@/utils/pictureBookAssemble";
import type { Measure } from "@/utils/typeset";

/** Words inside a (white) speech bubble. */
export const BUBBLE_INK = "#2b2118";

export interface EditorialArt {
  src: string;
  width: number;
  height: number;
  label?: string;
}

export interface EditorialStoryPage {
  /** The words with *stars* round the coloured words. */
  text: string;
  layout: PageLayout;
  textPlace: TextPlace;
  art: EditorialArt;
  facts?: ArtFacts;
  /** A character's short spoken line. */
  bubble?: string;
  /** Bilingual: the same words in the second language, set under them. */
  second?: string;
}

export interface EditorialBookInput {
  /** The interior without bleed (a digital book is never trimmed). */
  space: PageSpace;
  design: BookDesign;
  age: AgeGroup;
  measure: Measure;
  newId: (kind: string) => string;
  translate?: (label: string) => string;
  lang: string;
  title: string;
  author: string;
  dedication: string;
  copyright: string;
  theEnd: string;
  /**
   * The opening pages: "full" (the default) — title page, copyright page, dedication page; "compact" — the title
   * page, then the dedication and copyright together on one page; "compact-no-title" — the cover straight to that
   * page (the cover already carries the title). Only text the person wrote is set; nothing is made up.
   */
  frontMatter?: "full" | "compact" | "compact-no-title";
  /** A picture already in the book, shown small on the closing page (absent: the theme's ornament only). */
  closingArt?: EditorialArt;
  heroName?: string;
  cover: { art: EditorialArt; facts?: ArtFacts };
  pages: EditorialStoryPage[];
  /** Speech bubbles and the narration page are drawn with the legacy helpers, in the theme's fonts. */
  glow: Typography["glow"];
  listen?: { qr: string; heading: string; hint: string };
}

export interface PageChoice extends AutoChoice {
  /** The page's number in the book. */
  page: number;
}

export interface EditorialBook {
  pages: BookPage[];
  /** What each story page and the cover were given, and why. */
  choices: PageChoice[];
  notes: LayoutNote[];
}

function toPage(laid: LaidOutPage, space: PageSpace, id: string, paper: string): BookPage {
  return {
    id,
    pageNumber: 0,
    space,
    lines: [],
    objects: laid.objects,
    editorial: laid.editorial,
    inColor: laid.inColor ?? true,
    ...(laid.background ? { background: laid.background } : {}),
    ...(laid.isCover ? { isCover: true, coverBackgroundColor: paper } : {}),
  };
}

export interface DesignChoices {
  storyFont: string;
  titleFont: string;
  emphasisColor: string;
}

/**
 * A digital book's design: the chosen theme, with the person's own font and colour choices kept where they
 * changed them from the defaults (a default left alone means "the theme decides").
 */
export function designWithChoices(themeId: string, age: AgeGroup, choices: DesignChoices, defaults: DesignChoices): BookDesign {
  const d = makeDesign(themeId, age);
  const styles = { ...d.styles };
  if (choices.storyFont !== defaults.storyFont) for (const r of ["body", "subtitle", "caption", "pageNumber"] as const) styles[r] = { ...styles[r], fontFamily: choices.storyFont };
  if (choices.titleFont !== defaults.titleFont) for (const r of ["title", "heading"] as const) styles[r] = { ...styles[r], fontFamily: choices.titleFont };
  const accent = choices.emphasisColor.toLowerCase() !== defaults.emphasisColor.toLowerCase() ? [choices.emphasisColor, ...d.colors.accent.slice(1)] : d.colors.accent;
  return { ...d, styles, colors: { ...d.colors, accent } };
}

/** The legacy typography (speech bubbles, the narration page) in the theme's own faces. */
export function themeTypography(design: BookDesign, lang: string, measure: Measure, glow: Typography["glow"]): Typography {
  return { font: design.styles.body.fontFamily, titleFont: design.styles.title.fontFamily, ink: design.colors.ink, emphasisColor: design.colors.accent[0] ?? design.colors.ink, baseSize: Math.round(design.styles.body.fontSize * 1.2), lang, measure, glow };
}

/**
 * A speech bubble on the picture where it covers the least drawn detail and
 * no words: tried in the picture's four corners. Never dropped — if no corner
 * is clear, the clearest one is used and the check reports it.
 */
export function placeBubble(objects: PageObject[], text: string, space: PageSpace, typo: Typography, factsOf: (src: string) => ArtFacts | undefined, margin: number): PageObject[] {
  const z = pageZones(space, { safeMarginPt: Math.max(18, margin) });
  const art = objects.find((o) => isArt(o) && o.slot === "art");
  const area = art ? objectRect(art) : z.safe;
  const box = { left: Math.max(area.left, z.safe.left), top: Math.max(area.top, z.safe.top), right: Math.min(area.right, z.safe.right), bottom: Math.min(area.bottom, z.safe.bottom) };
  const w = (box.right - box.left) * 0.46;
  const inset = 10;
  const words = objects.filter((o) => o.kind === "text" || (o.kind === "shape" && (o.slot === "panel" || o.slot === "scrim")));
  let best: { objs: PageObject[]; score: number } | null = null;
  const spots: [number, number, "left" | "right"][] = [
    [box.left + inset, box.top + inset, "left"],
    [box.right - inset - w, box.top + inset, "right"],
    [box.left + inset, box.bottom - inset - 140, "left"],
    [box.right - inset - w, box.bottom - inset - 140, "right"],
  ];
  for (const [x, y, tail] of spots) {
    // The bubble is white: its words are always dark ink, whatever the theme's page colours.
    const bubble = speechBubble(text, x, y, w, tail, box, { ...typo, ink: BUBBLE_INK });
    const shape = bubble[0];
    const hitsWords = words.some((o) => rectsOverlap(objectRect(o), objectRect(shape)));
    const cover = overlaysOnArt([...objects.filter((o) => isArt(o)), shape], factsOf)[0]?.share ?? 0;
    const score = (hitsWords ? 10 : 0) + cover;
    if (!best || score < best.score) best = { objs: bubble, score };
    if (!hitsWords && cover <= COVER_LIMIT) break;
  }
  return best!.objs;
}

/**
 * The framed cover with the smallest title band (0.2, 0.23, 0.25, else the usual 0.27) that still sets the title at
 * nearly the size it gets in the usual band (at least 88%) — the picture gets more of the cover, the title stays
 * the cover's display line.
 */
function framedCoverTries(base: Omit<LayoutInput, "content" | "params">, content: LayoutInput["content"]): { layout: string; params: LayoutParams }[] {
  const f = layoutFamily("cover.framed")!;
  const sizeAt = (titleShare?: number) => {
    const r = f.place({ ...base, content, params: titleShare ? { titleShare } : {} });
    const t = r.pages[0].objects.find((o) => o.kind === "text" && o.slot === "title");
    return { size: t?.kind === "text" ? t.fontSize : 0, fits: !r.notes.some((n) => n.code === "text.overflow") };
  };
  const usual = sizeAt();
  // A title may give up at most 12% of its size for the picture (it stays the cover's display line).
  const share = [0.2, 0.23, 0.25].find((ts) => {
    const at = sizeAt(ts);
    return at.fits && at.size >= usual.size * 0.88;
  });
  return share ? [{ layout: "cover.framed", params: { titleShare: share } }, { layout: "cover.framed", params: {} }] : [{ layout: "cover.framed", params: {} }];
}

/**
 * Phase 4: the full-page cover's title placements, best first — the band at the top or the foot, at three heights
 * (0.3, 0.25, 0.21 of the page) and centred across the page or set to the left or right on 62% of it, so the title
 * can sit in the part of the sky that is free. A placement is kept only when its title stays clear of the picture's
 * densest detail (COVER_LIMIT) and keeps at least 70% of the size it gets in the usual band (never below the age's readable minimum); the best keeps the
 * largest title over the least detail, the top (a cover's usual title place) preferred. Measured from pixels: "detail" is not a recognised character.
 */
function adaptiveCoverTries(base: Omit<LayoutInput, "content" | "params">, content: LayoutInput["content"], f: ArtFacts, crop: CropRect | null): { layout: string; params: LayoutParams }[] {
  const fam = layoutFamily("cover.full-art")!;
  const focus = subjectCentre(f, crop);
  const focal = f.focal ? { ...f, detail: f.focal } : f;
  const titleSize = (params: LayoutParams) => {
    const r = fam.place({ ...base, content, params: { ...params, artFit: "cover", focusX: focus.x, focusY: focus.y } });
    const t = r.pages[0].objects.find((o) => o.kind === "text" && o.slot === "title");
    const why = ruleBreaks(r.pages, r.notes, (src) => (src === content.art?.src ? focal : undefined));
    const cover = Math.max(0, ...overlaysOnArt(r.pages[0].objects, (src) => (src === content.art?.src ? focal : undefined)).map((o) => o.share));
    return { size: t?.kind === "text" ? t.fontSize : 0, ok: why.length === 0, cover };
  };
  const tries: { params: LayoutParams; score: number }[] = [];
  for (const textPlace of ["top", "bottom"]) {
    const usual = titleSize({ textPlace });
    for (const titleShare of [0.3, 0.25, 0.21])
      for (const side of [{}, { titleAlign: "left", titleWidth: 0.62 }, { titleAlign: "right", titleWidth: 0.62 }] as LayoutParams[]) {
        const params = { textPlace, ...(titleShare !== 0.3 ? { titleShare } : {}), ...side };
        const m = titleSize(params);
        if (!m.ok || !usual.size || m.size < usual.size * 0.7) continue;
        tries.push({ params, score: m.size / usual.size - 2 * m.cover + (textPlace === "top" ? 0.12 : 0) + (side.titleAlign ? 0 : 0.03) });
      }
  }
  tries.sort((a, b) => b.score - a.score);
  // The usual top and foot bands stay in the list (they are tried again in order, and their rejection is recorded).
  const out = tries.slice(0, 3).map((t) => ({ layout: "cover.full-art", params: t.params }));
  return out.length ? out : [{ layout: "cover.full-art", params: { textPlace: "top" } }, { layout: "cover.full-art", params: { textPlace: "bottom" } }];
}

/** A character's spoken line set as words in the story text, in the language's quotation marks (once). */
export function dialogueAsText(text: string, line: string, lang: string): string {
  const said = line.trim();
  if (!said || text.includes(said)) return text;
  const q = /^(el|fr|es|it|pt|ru|uk|de-ch)/i.test(lang) ? ["«", "»"] : /^de/i.test(lang) ? ["„", "“"] : ["“", "”"];
  return `${text.trim()}\n${q[0]}${said}${q[1]}`;
}

export function assembleEditorialBook(input: EditorialBookInput): EditorialBook {
  const { space, design, age, measure, newId } = input;
  const base: Omit<LayoutInput, "content" | "params"> = { space, design, age, measure, newId, ...(input.translate ? { translate: input.translate } : {}) };
  const typo = themeTypography(design, input.lang, measure, input.glow);
  const out: BookPage[] = [];
  const choices: PageChoice[] = [];
  const notes: LayoutNote[] = [];
  const place = (id: string, content: LayoutInput["content"], params = {}) => {
    const f = layoutFamily(id)!;
    const r = f.place({ ...base, content, params });
    notes.push(...r.notes);
    return r.pages.map((p) => toPage(p, space, newId("page"), design.colors.paper));
  };

  // ---- the cover: the theme's own cover composition; words on the picture only where it is calm.
  const cf = input.cover.facts;
  const coverCrop = cf ? usableCrop(cf) : null;
  const coverArt = { ...input.cover.art, ...(coverCrop ? { crop: coverCrop } : {}) };
  const factsOf = (src: string) => (src === input.cover.art.src ? cf : input.pages.find((p) => p.art.src === src)?.facts);
  const coverContent = { title: input.title, author: input.author, art: coverArt };
  const themeCover = layoutOf(design).cover;
  const fullCover = themeCover === "cover.full-art" && cf && !framedArt(cf).framed ? adaptiveCoverTries(base, coverContent, cf, coverCrop) : [];
  const coverTries: { layout: string; params: LayoutParams }[] = [
    ...fullCover,
    ...(themeCover === "cover.band" ? [{ layout: "cover.band", params: {} }] : []),
    ...framedCoverTries(base, coverContent),
  ];
  const rejected: AutoChoice["rejected"] = [];
  for (const [i, c] of coverTries.entries()) {
    const focus = cf ? subjectCentre(cf, coverCrop) : { x: 0.5, y: 0.5 };
    const params = c.layout === "cover.full-art" ? { ...c.params, artFit: "cover", focusX: focus.x, focusY: focus.y } : c.params;
    const r = layoutFamily(c.layout)!.place({ ...base, content: coverContent, params });
    // A full-page cover's title sits on a gradient: it must stay clear of the picture's focal detail (the characters),
    // not of every brushstroke of a painted sky or foliage.
    const coverFacts = (src: string) => {
      const f0 = factsOf(src);
      return c.layout === "cover.full-art" && f0?.focal ? { ...f0, detail: f0.focal } : f0;
    };
    const why = ruleBreaks(r.pages, r.notes, coverFacts);
    if (!why.length || i === coverTries.length - 1) {
      notes.push(...r.notes);
      out.push(toPage(r.pages[0], space, newId("page"), design.colors.paper));
      choices.push({ page: 1, layout: c.layout, params, reason: c.layout === "cover.framed" ? "The cover picture whole, the title on the paper above it." : "The cover picture edge to edge, the title on its calm part.", rejected: [...rejected] });
      break;
    }
    rejected.push({ layout: c.layout, params, why: why.join("; ") });
  }

  // ---- front matter (only what the person wrote: an empty dedication or copyright gets no page)
  const fm = input.frontMatter ?? "full";
  if (fm !== "compact-no-title") out.push(...place("matter.title", { title: input.title, author: input.author }));
  if (fm === "full") {
    if (input.copyright.trim()) out.push(...place("matter.copyright", { text: input.copyright }));
    if (input.dedication.trim()) out.push(...place("matter.dedication", { text: input.dedication }));
  } else if (input.copyright.trim() || input.dedication.trim()) out.push(...place("matter.dedication-copyright", { text: input.dedication.trim(), subtitle: input.copyright.trim() }));

  // ---- the story
  // A classic theme sets spoken lines as words (editable, read aloud, never over the picture); others as speech bubbles.
  const dialogueText = layoutOf(design).dialogue === "text";
  let previous: { layout: string; params: LayoutParams } | undefined;
  for (const p of input.pages) {
    const words = pageWords(p.text, input.heroName);
    const said = p.bubble?.trim();
    const own = dialogueText && said ? dialogueAsText(words.text, said, input.lang) : words.text;
    const text = p.second?.trim() ? `${own}\n${p.second.trim()}` : own;
    const bubble = dialogueText ? undefined : said;
    const r = autoStoryPage(base, { text, emphasis: words.emphasis, art: p.art, layout: p.layout, textPlace: p.textPlace }, p.facts, bubble ? (objs) => [...objs, ...placeBubble(objs, bubble, space, typo, factsOf, layoutOf(design).margin)] : undefined, previous);
    previous = { layout: r.choice.layout, params: r.choice.params };
    notes.push(...r.notes);
    const pages = r.pages.map((laid) => toPage(laid, space, newId("page"), design.colors.paper));
    if (words.template && !p.second?.trim() && own === words.text)
      for (const pg of pages) pg.objects = pg.objects.map((o) => (o.kind === "text" && o.slot === "text" ? { ...o, template: words.template } : o));
    choices.push({ ...r.choice, page: out.length + 1 });
    out.push(...pages);
  }

  // ---- the end
  out.push(...(input.closingArt ? place("matter.closing", { heading: input.theEnd, art: input.closingArt }, { artSize: "small" }) : place("matter.closing", { heading: input.theEnd })));
  if (input.listen) out.push({ ...listenPage(space, input.listen.qr, input.listen, typo), background: { color: design.colors.paper } });
  return { pages: out.map((p, i) => ({ ...p, pageNumber: i + 1 })), choices, notes };
}
