// Applying an editorial layout to pages (phase 2) — always an explicit user
// action, previewed first. Pure: takes pages, returns new pages and a report.
//
// Rules:
//  - Objects without a `slot` are the user's own: always kept, on top.
//  - A slot object still where the layout placed it is the layout's: replaced.
//  - A slot object the user moved or resized is a manual override: kept as it
//    is, and the new layout does not place that slot (reset = explicit).
//  - The words and picture are read back from the page first (contentFromPage),
//    so text the user edited on the canvas survives a re-layout.
//  - On a free (pre-phase-2) page, the story words and the main picture are
//    taken into the layout; everything else stays.

import type { BookPage, EditorialContent, PageObject, StampData, TextData } from "@/types/editor";
import type { LaidOutPage, LayoutFamily, LayoutInput, LayoutNote, LayoutParams } from "@/lib/editorialLayouts";

const TOL = 0.75;
const sameBox = (o: { x: number; y: number; width: number; height: number; scaleX?: number; scaleY?: number; rotation?: number }, p: { x: number; y: number; width: number; height: number }) =>
  Math.abs(o.x - p.x) <= TOL && Math.abs(o.y - p.y) <= TOL && Math.abs(o.width * Math.abs(o.scaleX ?? 1) - p.width) <= TOL && Math.abs(o.height * Math.abs(o.scaleY ?? 1) - p.height) <= TOL && !(o.rotation ?? 0);

/** Pictures that are part of the page's furniture, never its main picture. */
const isFurniture = (o: PageObject) => o.kind === "stamp" && (o.isFrame || o.label === "glow" || o.label === "qr" || o.role === "pageBackground" || o.src.startsWith("data:image/svg"));

export interface Harvest {
  content: EditorialContent;
  /** Objects that the layout takes over (removed when it is applied). */
  consumed: string[];
  /** The main picture's source when its natural size isn't known yet (the caller loads it and fills content.art). */
  artSrcNeedingSize?: string;
  /** The page's background picture was taken in as the main picture. */
  fromBackground?: boolean;
}

/**
 * What a page holds, as layout content. A page already laid out reads its
 * slots (current text wins over the stored copy); a free page offers its
 * story words and its largest picture.
 */
export function contentFromPage(page: BookPage): Harvest {
  const ed = page.editorial;
  if (ed) {
    const content: EditorialContent = { ...(ed.content ?? {}) };
    const consumed: string[] = [];
    for (const o of page.objects) {
      if (!o.slot) continue;
      const placed = ed.placed?.[o.slot];
      const owned = placed ? sameBox(o, placed) : false;
      if (o.kind === "text" && ["text", "title", "subtitle", "author", "series", "heading"].includes(o.slot)) {
        const key = o.slot as "text" | "title" | "subtitle" | "author" | "series" | "heading";
        // A placeholder "[…]" isn't content.
        if (!/^\[[^\]]*\]$/.test(o.text.trim())) content[key] = o.text;
        if (o.slot === "text" && o.emphasis) content.emphasis = o.emphasis;
      }
      if (o.kind === "stamp" && o.slot === "art" && content.art && o.src !== content.art.src) content.art = { ...content.art, src: o.src };
      if (owned) consumed.push(o.id);
    }
    return { content, consumed };
  }
  // A free page: the words marked as story text (or, failing that, all the text), the largest real picture.
  const texts = page.objects.filter((o): o is TextData => o.kind === "text" && !o.hidden && o.role !== "pageNumber" && o.role !== "coverLayout");
  const story = texts.filter((t) => t.role === "storyText");
  const chosen = story.length ? story : texts;
  const pictures = page.objects.filter((o): o is StampData => o.kind === "stamp" && !o.hidden && !isFurniture(o)).sort((a, b) => b.width * b.height * Math.abs(b.scaleX * b.scaleY) - a.width * a.height * Math.abs(a.scaleX * a.scaleY));
  const glows = page.objects.filter((o) => o.kind === "stamp" && o.label === "glow").map((o) => o.id);
  const main = pictures[0];
  const content: EditorialContent = {
    ...(chosen.length ? { text: chosen.map((t) => t.text).join("\n") } : {}),
    ...(chosen.some((t) => t.emphasis?.length) ? { emphasis: [...new Set(chosen.flatMap((t) => t.emphasis ?? []))] } : {}),
    ...(chosen.find((t) => t.lang)?.lang ? { lang: chosen.find((t) => t.lang)!.lang } : {}),
  };
  const out: Harvest = { content, consumed: [...chosen.map((t) => t.id), ...glows] };
  if (main) {
    out.consumed.push(main.id);
    out.artSrcNeedingSize = main.src;
    content.art = { src: main.src, width: 0, height: 0, ...(main.label ? { label: main.label } : {}) };
  } else if (page.background?.image) {
    out.artSrcNeedingSize = page.background.image;
    out.fromBackground = true;
    content.art = { src: page.background.image, width: 0, height: 0 };
  }
  return out;
}

export interface ApplyReport {
  /** Objects kept because the user placed or moved them. */
  keptOverrides: string[];
  keptUserObjects: number;
  replaced: number;
  notes: LayoutNote[];
}

/**
 * The page with a laid-out result applied. `reset`: treat moved slot objects
 * as the layout's too (the user asked to reset the page to its layout).
 */
/** Theme-owned values (typography.themeValues): on a re-theme, moved text boxes take the new face and colour where they still wear a theme's. */
export interface Restyle {
  fonts: Set<string>;
  colors: Set<string>;
}

function restyled(o: PageObject, laid: PageObject | undefined, r: Restyle): PageObject {
  if (o.kind !== "text" || !laid || laid.kind !== "text") return o;
  const t = o as TextData, l = laid as TextData;
  const next: TextData = { ...t };
  if (r.fonts.has(t.fontFamily)) Object.assign(next, { fontFamily: l.fontFamily, fontWeight: l.fontWeight, letterSpacing: l.letterSpacing, lineHeight: l.lineHeight });
  if (typeof t.fill === "string" && r.colors.has(t.fill.toLowerCase())) next.fill = l.fill;
  if (t.emphasisColor && r.colors.has(t.emphasisColor.toLowerCase()) && l.emphasisColor) next.emphasisColor = l.emphasisColor;
  return next;
}

export function applyLaidOut(page: BookPage, laid: LaidOutPage, harvest: Harvest, options: { reset?: boolean; restyle?: Restyle } = {}): { page: BookPage; report: ApplyReport } {
  const consumed = new Set(harvest.consumed);
  const prev = page.editorial?.placed ?? {};
  const overrides: PageObject[] = [];
  const userObjects: PageObject[] = [];
  let replaced = 0;
  for (const o of page.objects) {
    if (consumed.has(o.id)) {
      replaced++;
      continue;
    }
    if (o.slot && page.editorial) {
      if (options.reset || (prev[o.slot] && sameBox(o, prev[o.slot]))) {
        replaced++;
        continue;
      }
      overrides.push(options.restyle ? restyled(o, laid.objects.find((x) => x.slot === o.slot), options.restyle) : o);
      continue;
    }
    userObjects.push(o);
  }
  const overridden = new Set(overrides.map((o) => o.slot));
  const laidObjects = laid.objects.filter((o) => !o.slot || !overridden.has(o.slot));
  const placed = { ...(laid.editorial.placed ?? {}) };
  for (const o of overrides) if (o.slot && prev[o.slot]) placed[o.slot] = prev[o.slot];
  const next: BookPage = {
    ...page,
    objects: [...laidObjects, ...overrides, ...userObjects],
    editorial: { ...laid.editorial, placed },
    inColor: laid.inColor ?? page.inColor,
    // The old snapshot shows the old layout; it is captured again on the next page switch.
    thumbnailDataUrl: undefined,
  };
  if (laid.background) next.background = harvest.fromBackground ? { ...laid.background } : { ...(page.background ?? {}), ...laid.background };
  else if (harvest.fromBackground && page.background) next.background = { ...page.background, image: undefined };
  if (laid.isCover !== undefined) next.isCover = laid.isCover;
  return { page: next, report: { keptOverrides: overrides.map((o) => o.id), keptUserObjects: userObjects.length, replaced, notes: [] } };
}

export interface PlannedPage {
  pageId: string;
  /** The pages that will replace it (two for a spread family). */
  pages: BookPage[];
  notes: LayoutNote[];
  report: ApplyReport;
}

/**
 * Lays out one page with a family — the preview of what applying would do.
 * A two-page family turns the page into two facing pages (the second one new).
 */
export function planLayout(page: BookPage, family: LayoutFamily, base: Omit<LayoutInput, "content" | "params">, params: LayoutParams, harvest: Harvest, newPageId: () => string, options: { reset?: boolean; restyle?: Restyle } = {}): PlannedPage {
  const art = harvest.content.art;
  if (art && (!(art.width > 0) || !(art.height > 0))) throw new Error("The picture's size isn't known yet — load it before laying the page out.");
  const result = family.place({ ...base, content: harvest.content, params });
  const first = applyLaidOut(page, result.pages[0], harvest, options);
  const pages = [first.page];
  for (const extra of result.pages.slice(1)) pages.push({ id: newPageId(), pageNumber: page.pageNumber + pages.length, space: page.space, lines: [], objects: extra.objects, editorial: extra.editorial, inColor: extra.inColor, ...(extra.background ? { background: extra.background } : {}) });
  // For "art on the right", the art page is the second one: the words take the original page's place.
  return { pageId: page.id, pages, notes: result.notes, report: first.report };
}

/** The book's pages with planned pages swapped in (and renumbered). */
export function commitPlans(pages: BookPage[], plans: PlannedPage[]): BookPage[] {
  const byId = new Map(plans.map((p) => [p.pageId, p.pages]));
  return pages.flatMap((p) => byId.get(p.id) ?? [p]).map((p, i) => (p.pageNumber === i + 1 ? p : { ...p, pageNumber: i + 1 }));
}

/** Slot objects that no longer sit where their layout put them (the page's manual overrides). */
export function manualOverrides(page: BookPage): string[] {
  const placed = page.editorial?.placed;
  if (!placed) return [];
  return page.objects.filter((o) => o.slot && placed[o.slot] && !sameBox(o, placed[o.slot])).map((o) => o.id);
}
