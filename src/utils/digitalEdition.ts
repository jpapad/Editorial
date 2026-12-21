// A digital edition of an existing book — a NEW book beside it, the original
// never touched. Every page's content (words, picture, speech bubble, second
// language) is read back from the page and laid out again in an editorial
// theme without bleed: story pages choose their layout automatically
// (lib/autoLayout.ts), front and back matter get their matter layouts, blank
// pages are left out. Pages it can't read as content (a QR page, a page of
// drawings) are kept as they are, only moved into the new page size. Pure.

import { contentFromPage } from "@/lib/applyLayout";
import { autoStoryPage, isArt } from "@/lib/autoLayout";
import { usableCrop, type ArtFacts } from "@/lib/artFacts";
import { layoutFamily, type LayoutInput, type LayoutParams } from "@/lib/editorialLayouts";
import type { PageLayout } from "@/lib/pictureBookStyles";
import { layoutOf, type AgeGroup, type BookDesign } from "@/lib/typography";
import type { BookPage, PageSpace, StampData, TextData } from "@/types/editor";
import { dialogueAsText, placeBubble, themeTypography } from "@/utils/editorialBookAssemble";
import type { Typography } from "@/utils/pictureBookLayout";
import type { Measure } from "@/utils/typeset";

export interface DigitalEditionInput {
  pages: BookPage[];
  /** The book's wrap-around cover page, when it has one (its front picture becomes the digital cover). */
  coverPage: BookPage | null;
  title: string;
  design: BookDesign;
  age: AgeGroup;
  /** The new interior: the trim without bleed. */
  space: PageSpace;
  measure: Measure;
  newId: (kind: string) => string;
  translate?: (label: string) => string;
  sizes: Record<string, { width: number; height: number } | undefined>;
  factsOf: (src: string) => ArtFacts | undefined;
  glow: Typography["glow"];
}

export interface DigitalEdition {
  pages: BookPage[];
  /** Pages kept as they were (moved into the new size, not laid out again). */
  kept: number[];
  /** Pages left out (blank, or blank backs). */
  dropped: number[];
}

const isBlank = (p: BookPage) => p.isBlankBack || (!p.objects.some((o) => !o.hidden) && !(p.lines ?? []).length && !p.background?.image && !p.fillDataUrl);
const textsOf = (p: BookPage) => p.objects.filter((o): o is TextData => o.kind === "text" && !o.hidden && o.role !== "pageNumber");

/** The page kind the picture had: its share of the page says whether it filled it, sat framed above the words, or was a small vignette. */
function kindOf(p: BookPage, art: StampData | undefined, space: PageSpace): PageLayout {
  if (!art) return "full";
  const share = (Math.abs(art.width * art.scaleX) * Math.abs(art.height * art.scaleY)) / (space.width * space.height);
  return share < 0.3 ? "spot" : share < 0.75 ? "framed" : "full";
}

/**
 * The pages of the digital edition. `convertKept` moves a page that is kept
 * as it is into the new page size (pageGeometry.convertPages, async in the
 * browser) — passed in so this stays pure.
 */
export async function digitalEdition(input: DigitalEditionInput, convertKept: (pages: BookPage[], to: PageSpace) => Promise<BookPage[]>): Promise<DigitalEdition> {
  const { design, space, measure, newId } = input;
  const base: Omit<LayoutInput, "content" | "params"> = { space, design, age: input.age, measure, newId, ...(input.translate ? { translate: input.translate } : {}) };
  const typo = themeTypography(design, "", measure, input.glow);
  const out: BookPage[] = [];
  const kept: number[] = [];
  const dropped: number[] = [];
  const wrap = (laid: ReturnType<NonNullable<ReturnType<typeof layoutFamily>>["place"]>["pages"]) =>
    laid.map((l): BookPage => ({ id: newId("page"), pageNumber: 0, space, lines: [], objects: l.objects, editorial: l.editorial, inColor: l.inColor ?? true, ...(l.background ? { background: l.background } : {}), ...(l.isCover ? { isCover: true, coverBackgroundColor: design.colors.paper } : {}) }));
  const place = (id: string, content: LayoutInput["content"], params = {}) => wrap(layoutFamily(id)!.place({ ...base, content, params }).pages);
  const withSize = (src: string) => {
    const s = input.sizes[src];
    return s ? { src, width: s.width, height: s.height } : null;
  };

  // The cover: the front picture of the wrap-around cover (or the book's first picture), in the theme's cover layout.
  const coverArtStamp = input.coverPage?.objects.find((o): o is StampData => o.kind === "stamp" && o.label === "cover") ?? input.coverPage?.objects.find(isArt);
  const content0 = input.pages.filter((p) => !isBlank(p));
  const firstTexts = content0[0] ? textsOf(content0[0]).map((t) => t.text.trim()).filter(Boolean) : [];
  const author = firstTexts[0]?.startsWith(input.title.trim()) ? firstTexts.slice(1).join(" ").trim() : "";
  const coverArt = coverArtStamp ? withSize(coverArtStamp.src) : null;
  if (coverArt) {
    const f = input.factsOf(coverArt.src);
    const crop = f ? usableCrop(f) : null;
    out.push(...place(layoutOf(design).cover === "cover.band" ? "cover.band" : "cover.framed", { title: input.title, author, art: { ...coverArt, ...(crop ? { crop } : {}) } }));
  }

  const artOf = (p: BookPage | undefined) => p?.objects.find((o): o is StampData => isArt(o));
  const consumed = new Set<string>();
  let previous: { layout: string; params: LayoutParams } | undefined;
  for (const [i, page] of input.pages.entries()) {
    if (consumed.has(page.id)) continue;
    if (isBlank(page)) {
      dropped.push(page.pageNumber);
      continue;
    }
    const art = artOf(page);
    // A double page: one picture across two facing pages — read as one page of content (its words may be on either half).
    const twin = art && artOf(input.pages[i + 1])?.src === art.src ? input.pages[i + 1] : undefined;
    if (twin) consumed.add(twin.id);
    const texts = [...textsOf(page), ...(twin ? textsOf(twin) : [])];
    const qr = page.objects.some((o) => o.kind === "stamp" && o.label === "qr");
    const story = texts.filter((t) => t.role === "storyText");
    const bubbleStamp = page.objects.find((o) => o.kind === "stamp" && o.label === "speech bubble");
    const bubbleText = bubbleStamp ? texts.find((t) => t.groupId && t.groupId === bubbleStamp.groupId)?.text : undefined;
    const second = texts.find((t) => t.role === undefined && !t.groupId && story[0]?.lang && t.lang && t.lang !== story[0].lang)?.text;
    const allText = texts.filter((t) => !t.groupId).map((t) => t.text.trim()).filter(Boolean).join("\n");
    const isFirst = page === content0[0];
    const isLast = page === content0[content0.length - 1] || page === content0[content0.length - 2];

    if (qr || (!art && !texts.length)) {
      // A narration page or a page of drawings: kept as it is.
      const [moved] = await convertKept([page], space);
      out.push({ ...moved, id: newId("page") });
      kept.push(page.pageNumber);
      continue;
    }
    // The title page (it may carry a small picture): the book's title first on the first page.
    if (isFirst && allText.startsWith(input.title.trim())) {
      out.push(...place("matter.title", { title: input.title, author }));
      continue;
    }
    if (page.inColor === false && art) {
      const a = withSize(art.src);
      if (a) {
        out.push(...place("coloring.full", { art: a }));
        continue;
      }
    }
    if (!art) {
      if (/©/.test(allText)) out.push(...place("matter.copyright", { text: allText }));
      else if (isLast && allText.length <= 24 && !allText.includes("\n")) out.push(...place("matter.closing", { heading: allText }));
      else if (i <= 4 && allText.length <= 160) out.push(...place("matter.dedication", { text: allText }));
      else out.push(...place("pb.text-only", { text: allText }));
      continue;
    }
    const a = withSize(art.src);
    if (!a) {
      const [moved] = await convertKept([page], space);
      out.push({ ...moved, id: newId("page") });
      kept.push(page.pageNumber);
      continue;
    }
    const h = contentFromPage(page);
    const words = story.length ? story.map((t) => t.text).join("\n") : (h.content.text ?? "");
    const emphasis = [...new Set((story.length ? story : texts).flatMap((t) => t.emphasis ?? []))];
    // A classic theme sets the speech bubble's line as words in the story text; other themes keep the bubble.
    const said = bubbleText?.trim();
    const dialogueText = layoutOf(design).dialogue === "text";
    const own = dialogueText && said ? dialogueAsText(words, said, story[0]?.lang ?? "") : words;
    const text = second?.trim() ? `${own}\n${second.trim()}` : own;
    const bubble = dialogueText ? undefined : said;
    const bubbleTypo = { ...typo, lang: story[0]?.lang ?? "" };
    const r = autoStoryPage(base, { text, emphasis, art: a, layout: twin ? "spread" : kindOf(page, art, page.space ?? space), textPlace: "top" }, input.factsOf(a.src), bubble ? (objs) => [...objs, ...placeBubble(objs, bubble, space, bubbleTypo, input.factsOf, layoutOf(design).margin)] : undefined, previous);
    previous = { layout: r.choice.layout, params: r.choice.params };
    const pages = wrap(r.pages);
    const template = story.find((t) => t.template)?.template;
    if (template && !second && own === words) for (const pg of pages) pg.objects = pg.objects.map((o) => (o.kind === "text" && o.slot === "text" ? { ...o, template } : o));
    out.push(...pages);
  }
  return { pages: out.map((p, i) => ({ ...p, pageNumber: i + 1 })), kept, dropped };
}
