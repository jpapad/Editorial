// Putting a picture book together once its pictures exist: the picture
// shape each page asks for, the words with *stars* turned into colored
// words (and the hero's name into {name} for a personalised book), then
// front matter, story pages, the end page and the cover — numbered in
// order. Pure: the browser measures the pictures (calm areas) beforehand.

import { nearestGoogleRatio } from "@/lib/googleCost";
import type { PageLayout } from "@/lib/pictureBookStyles";
import { coverLayout } from "@/utils/coverGeometry";
import { interiorSpace } from "@/utils/pageGeometry";
import { endPage, frontPages, listenPage, pictureBookCover, storyPages, type Art, type CalmArea, type FrontMatter, type Typography } from "@/utils/pictureBookLayout";
import { takeStars } from "@/utils/richText";
import { getTrimSize } from "@/utils/trimSizes";
import type { BookPage, CoverDesign } from "@/types/editor";

/** The picture's shape for a page kind on a trim size, as an image-model ratio ("16:9"). */
export function artRatio(trimSizeId: string, layout: PageLayout): string {
  const trim = getTrimSize(trimSizeId);
  const w = trim.widthPt;
  const h = trim.heightPt;
  if (layout === "spread") return nearestGoogleRatio(2 * w, h);
  if (layout === "framed") return nearestGoogleRatio(w, h * 0.62);
  if (layout === "spot") return nearestGoogleRatio(w, h * 0.5);
  return nearestGoogleRatio(w, h);
}

/** A page's words ready for layout: plain text, colored words, and the {name} template for a personalised book. */
export function pageWords(text: string, heroName?: string): { text: string; emphasis: string[]; template?: string } {
  const { text: plain, emphasis } = takeStars(text);
  const name = heroName?.trim();
  if (!name || !plain.includes(name)) return { text: plain, emphasis };
  return { text: plain, emphasis, template: plain.split(name).join("{name}") };
}

export interface AssemblePage {
  text: string;
  layout: PageLayout;
  art: Art;
  area: CalmArea;
  /** Bilingual: the words in the second language (from AssembleInput.secondLang). */
  second?: string;
  bubble?: string;
}

export interface AssembleInput {
  trimSizeId: string;
  front: FrontMatter;
  pages: AssemblePage[];
  heroName?: string;
  /** A bilingual book's second language. */
  secondLang?: string;
  cover: { art: Art; area: CalmArea; backArt?: Art; paper: string; blurb: string };
  typo: Typography;
  /** Narration: a last page with the QR code that opens it. */
  listen?: { qr: string; heading: string; hint: string };
}

/** The whole book: [title, copyright, dedication, …story…, the end, (listen)] and its wrap-around cover. */
export function assemblePictureBook(input: AssembleInput): { pages: BookPage[]; cover: CoverDesign } {
  const space = interiorSpace(input.trimSizeId, true);
  const front = frontPages(input.front, space, input.typo);
  const story = storyPages(
    input.pages.map((p, i) => ({
      ...pageWords(p.text, input.heroName),
      layout: p.layout,
      art: p.art,
      area: p.area,
      label: `page ${i + 1}`,
      ...(p.second?.trim() && input.secondLang ? { second: { text: takeStars(p.second).text, lang: input.secondLang } } : {}),
      ...(p.bubble?.trim() ? { bubble: p.bubble.trim() } : {}),
    })),
    space,
    input.typo,
    front.length + 1
  );
  const listen = input.listen ? [listenPage(space, input.listen.qr, input.listen, input.typo)] : [];
  const pages = [...front, ...story, endPage(input.front, space, input.typo), ...listen].map((p, i) => ({ ...p, pageNumber: i + 1 }));
  const layout = coverLayout(input.trimSizeId, pages.length, "white");
  const cover = pictureBookCover(layout, { title: input.front.title, author: input.front.author, blurb: input.cover.blurb, art: input.cover.art, area: input.cover.area, backArt: input.cover.backArt, paper: input.cover.paper }, input.typo);
  return { pages, cover };
}
