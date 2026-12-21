// Laying out a picture book's pages from its pictures and words: where the
// words go on each picture (its calmest part), how big they are, and the
// page kinds — full-page picture, picture above text, text with a small
// vignette, and a double page split across two facing pages — plus the
// title, dedication and end pages and the wrap-around cover.
// Pure: the browser measures text and looks at the pictures' pixels
// (lib/pictureBookArt.ts) and passes the results in.

import type { BookPage, CoverDesign, PageObject, PageSpace, StampData, TextData } from "@/types/editor";
import { makeId } from "@/components/editor/pageTemplates";
import { geometryFromSpace, type Rect } from "@/utils/pageGeometry";
import { coverSafeAreas, type CoverLayout } from "@/utils/coverGeometry";
import { wrapRichText } from "@/utils/richText";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";

export interface Art {
  src: string;
  width: number;
  height: number;
}

/** A part of a picture, as fractions of its width and height, and how busy and dark it is there. */
export interface CalmArea {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Mean brightness change between neighbouring pixels (0 = flat color). */
  busy: number;
  /** Mean brightness 0–1. */
  light: number;
}

/** Above this, the words get a soft glow behind them so they stay readable. */
export const BUSY_LIMIT = 0.035;
/** Below this brightness the words are printed light on dark. */
export const DARK_LIMIT = 0.42;

/**
 * The calmest band of a picture on the asked side, from its brightness
 * (`lum`, 0–1, `w`×`h` — a small copy of the picture is plenty). Tries a few
 * boxes along that side and keeps the one with the least detail.
 */
export function findCalmArea(lum: ArrayLike<number>, w: number, h: number, place: TextPlace): CalmArea {
  const boxes: [number, number, number, number][] =
    place === "top"
      ? [[0.06, 0.04, 0.88, 0.3], [0.05, 0.04, 0.6, 0.32], [0.35, 0.04, 0.6, 0.32], [0.08, 0.08, 0.84, 0.24]]
      : place === "bottom"
        ? [[0.06, 0.66, 0.88, 0.3], [0.05, 0.64, 0.6, 0.32], [0.35, 0.64, 0.6, 0.32], [0.08, 0.68, 0.84, 0.24]]
        : place === "left"
          ? [[0.04, 0.06, 0.38, 0.4], [0.04, 0.3, 0.38, 0.4], [0.04, 0.54, 0.38, 0.4], [0.04, 0.06, 0.32, 0.88]]
          : [[0.58, 0.06, 0.38, 0.4], [0.58, 0.3, 0.38, 0.4], [0.58, 0.54, 0.38, 0.4], [0.64, 0.06, 0.32, 0.88]];
  let best: CalmArea | null = null;
  for (const [x, y, bw, bh] of boxes) {
    const { busy, light } = measureBox(lum, w, h, x, y, bw, bh);
    // A little preference for the wider boxes (more room for the words).
    const score = busy - bw * bh * 0.004;
    if (!best || score < best.busy - best.w * best.h * 0.004) best = { x, y, w: bw, h: bh, busy, light };
  }
  return best!;
}

function measureBox(lum: ArrayLike<number>, w: number, h: number, fx: number, fy: number, fw: number, fh: number): { busy: number; light: number } {
  const x0 = Math.max(0, Math.floor(fx * w));
  const y0 = Math.max(0, Math.floor(fy * h));
  const x1 = Math.min(w - 1, Math.ceil((fx + fw) * w));
  const y1 = Math.min(h - 1, Math.ceil((fy + fh) * h));
  let change = 0;
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = lum[y * w + x];
      change += Math.abs(v - lum[y * w + x + 1]) + Math.abs(v - lum[(y + 1) * w + x]);
      sum += v;
      n++;
    }
  }
  return n ? { busy: change / n / 2, light: sum / n } : { busy: 0, light: 1 };
}

export interface Typography {
  /** Font family string for the story words. */
  font: string;
  titleFont: string;
  /** Ink for words on light paper. */
  ink: string;
  emphasisColor: string;
  /** The story words' size in points before fitting (24–34 by age). */
  baseSize: number;
  lang: string;
  /** Text-width measuring for a font string ("700 28px Comfortaa"), from the browser. */
  measure: (text: string, font: string) => number;
  /** Soft round glows (PNG data URLs) behind words on busy pictures: light (dark words) and dark (light words). */
  glow: { light: string; dark: string };
}

export const BASE_SIZE: Record<"3-5" | "6-8" | "9+", number> = { "3-5": 30, "6-8": 24, "9+": 20 };

const LINE_HEIGHT = 1.25;

/** The largest size ≤ `max` at which the words fit the box. */
export function fitFont(text: string, emphasis: string[], box: { width: number; height: number }, font: string, max: number, measure: Typography["measure"]): { size: number; height: number } {
  for (let size = max; size >= 11; size -= 1) {
    const lines = wrapRichText(text, emphasis, box.width, (s) => measure(s, `${size}px ${font}`));
    const height = lines.length * size * LINE_HEIGHT;
    if (height <= box.height && lines.every((l) => l.width <= box.width + 0.5)) return { size, height };
  }
  const lines = wrapRichText(text, emphasis, box.width, (s) => measure(s, `11px ${font}`));
  return { size: 11, height: lines.length * 11 * LINE_HEIGHT };
}

type TextOpts = { max?: number; align?: TextData["align"]; fill?: string; font?: string; valign?: "top" | "middle" | "bottom"; template?: string };

function makeText(value: string, emphasis: string[], x: number, y: number, width: number, size: number, height: number, font: string, typo: Typography, opts: TextOpts): TextData {
  return {
    kind: "text",
    id: makeId("text"),
    text: value,
    fontFamily: font,
    fontSize: size,
    lineHeight: LINE_HEIGHT,
    align: opts.align ?? "center",
    fill: opts.fill ?? typo.ink,
    isDragging: false,
    x,
    y,
    width,
    height,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    role: "storyText",
    lang: typo.lang,
    ...(emphasis.length ? { emphasis, emphasisColor: typo.emphasisColor } : {}),
    ...(opts.template ? { template: opts.template } : {}),
  };
}

function textBox(value: string, emphasis: string[], box: Rect, typo: Typography, opts: TextOpts = {}): TextData {
  const width = box.right - box.left;
  const font = opts.font ?? typo.font;
  const { size, height } = fitFont(value, emphasis, { width, height: box.bottom - box.top }, font, opts.max ?? typo.baseSize, typo.measure);
  const free = box.bottom - box.top - height;
  const y = box.top + (opts.valign === "top" ? 0 : opts.valign === "bottom" ? free : free / 2);
  return makeText(value, emphasis, box.left, y, width, size, height, font, typo, opts);
}

/** Second-language words (a bilingual book) are printed this much smaller, under the story words. */
export const SECOND_SCALE = 0.78;

/** The words' height at a size, or null when a word doesn't fit the width. */
function heightAt(value: string, emphasis: string[], width: number, font: string, size: number, measure: Typography["measure"]): number | null {
  const lines = wrapRichText(value, emphasis, width, (t) => measure(t, `${size}px ${font}`));
  return lines.every((l) => l.width <= width + 0.5) ? lines.length * size * LINE_HEIGHT : null;
}

/** The story words — and, in a bilingual book, the same words in the second language under them — fitted into a box together. */
function wordStack(value: string, emphasis: string[], second: SecondWords | undefined, box: Rect, typo: Typography, opts: TextOpts = {}): TextData[] {
  if (!second?.text.trim()) return [textBox(value, emphasis, box, typo, opts)];
  const width = box.right - box.left;
  const room = box.bottom - box.top;
  const font = opts.font ?? typo.font;
  let fit = { size: 11, small: 9, h1: 0, h2: 0, gap: 5 };
  for (let size = opts.max ?? typo.baseSize; size >= 11; size -= 1) {
    const small = Math.max(9, Math.round(size * SECOND_SCALE));
    const h1 = heightAt(value, emphasis, width, font, size, typo.measure);
    const h2 = heightAt(second.text, [], width, font, small, typo.measure);
    fit = { size, small, h1: h1 ?? room, h2: h2 ?? room, gap: Math.round(size * 0.45) };
    if (h1 !== null && h2 !== null && h1 + fit.gap + h2 <= room) break;
  }
  const total = fit.h1 + fit.gap + fit.h2;
  const y = box.top + (opts.valign === "top" ? 0 : opts.valign === "bottom" ? room - total : (room - total) / 2);
  const main = makeText(value, emphasis, box.left, y, width, fit.size, fit.h1, font, typo, opts);
  const light = (opts.fill ?? typo.ink).toLowerCase() === "#ffffff";
  const other: TextData = { ...makeText(second.text, [], box.left, y + fit.h1 + fit.gap, width, fit.small, fit.h2, font, typo, { ...opts, template: undefined, fill: light ? "#ece7df" : "#6b5d52" }), role: undefined, lang: second.lang };
  return [main, other];
}

/** One union box around some objects. */
function around(objs: { x: number; y: number; width: number; height: number }[]): { x: number; y: number; width: number; height: number } {
  const left = Math.min(...objs.map((o) => o.x));
  const top = Math.min(...objs.map((o) => o.y));
  const right = Math.max(...objs.map((o) => o.x + o.width));
  const bottom = Math.max(...objs.map((o) => o.y + o.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A speech bubble's outline (white, dark edge, rounded, the tail at the bottom on one side) as an SVG picture. */
export function bubbleSvg(width: number, height: number, tail: "left" | "right"): string {
  const w = Math.round(width);
  const h = Math.round(height);
  const body = h - 16;
  const r = Math.min(22, body / 2);
  const tx = tail === "left" ? Math.round(w * 0.22) : Math.round(w * 0.78);
  const tip = tail === "left" ? tx - 16 : tx + 16;
  const d = `M${r} 2 H${w - r} Q${w - 2} 2 ${w - 2} ${r} V${body - r} Q${w - 2} ${body} ${w - r} ${body} H${tx + 10} L${tip} ${h - 2} L${tx - 10} ${body} H${r} Q2 ${body} 2 ${body - r} V${r} Q2 2 ${r} 2 Z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}" fill="#ffffff" stroke="#2b2118" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;base64,${typeof btoa === "function" ? btoa(svg) : Buffer.from(svg).toString("base64")}`;
}

/**
 * A speech bubble (a character's line), grouped with its words so it moves
 * as one: placed at (x, y) — clamped into `safe` — at most `maxWidth` wide.
 */
export function speechBubble(value: string, x: number, y: number, maxWidth: number, tail: "left" | "right", safe: Rect, typo: Typography): PageObject[] {
  const size = Math.max(12, Math.round(typo.baseSize * 0.72));
  const inner = Math.max(80, maxWidth - 28);
  const fitted = fitFont(value, [], { width: inner, height: size * LINE_HEIGHT * 4 }, typo.font, size, typo.measure);
  const lines = wrapRichText(value, [], inner, (t) => typo.measure(t, `${fitted.size}px ${typo.font}`));
  // The canvas measures a little differently from the browser: room to spare, so a line never wraps where it wasn't meant to.
  const textW = Math.min(inner, Math.max(...lines.map((l) => l.width)) + 4);
  const boxW = Math.min(inner + 8, textW + 12);
  const w = boxW + 22;
  const h = lines.length * fitted.size * LINE_HEIGHT + 24 + 16;
  const bx = Math.max(safe.left, Math.min(safe.right - w, x));
  const by = Math.max(safe.top, Math.min(safe.bottom - h, y));
  const groupId = makeId("group");
  const shape: StampData = { ...stamp(bubbleSvg(w, h, tail), bx, by, w, h, "speech bubble"), groupId };
  const words: TextData = { ...makeText(value, [], bx + 11, by + 12, boxW, fitted.size, lines.length * fitted.size * LINE_HEIGHT, typo.font, typo, {}), role: undefined, groupId };
  return [shape, words];
}

const stamp = (src: string, x: number, y: number, width: number, height: number, label?: string): StampData => ({ kind: "stamp", id: makeId("stamp"), src, x, y, width, height, rotation: 0, scaleX: 1, scaleY: 1, filter: "none", ...(label ? { label } : {}), ...(label === "glow" ? { pastMargin: true, locked: true } : {}) });

/** The picture scaled to cover a box (cropping what sticks out). */
function cover(art: Art, box: Rect, label?: string): StampData {
  const bw = box.right - box.left;
  const bh = box.bottom - box.top;
  const k = Math.max(bw / art.width, bh / art.height);
  return { ...stamp(art.src, box.left + (bw - art.width * k) / 2, box.top + (bh - art.height * k) / 2, art.width * k, art.height * k, label), pastMargin: true };
}

/** The picture scaled to fit inside a box. */
function contain(art: Art, box: Rect, label?: string): StampData {
  const bw = box.right - box.left;
  const bh = box.bottom - box.top;
  const k = Math.min(bw / art.width, bh / art.height);
  return stamp(art.src, box.left + (bw - art.width * k) / 2, box.top + (bh - art.height * k) / 2, art.width * k, art.height * k, label);
}

const clip = (a: Rect, b: Rect): Rect => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
const pad = (r: Rect, by: number): Rect => ({ left: r.left + by, top: r.top + by, right: r.right - by, bottom: r.bottom - by });

/** Words placed on a picture: in its calm area (mapped through the stamp), inside the safe area, with a glow if needed — and a speech bubble near them. */
function wordsOnArt(input: Pick<StoryPageInput, "text" | "emphasis" | "second" | "bubble" | "template">, art: StampData, area: CalmArea, safe: Rect, typo: Typography): PageObject[] {
  const mapped: Rect = { left: art.x + area.x * art.width, top: art.y + area.y * art.height, right: art.x + (area.x + area.w) * art.width, bottom: art.y + (area.y + area.h) * art.height };
  let box = pad(clip(mapped, safe), 6);
  // Too small once clipped (the calm part was off the page): fall back to a band at the top of the safe area.
  if (box.right - box.left < 120 || box.bottom - box.top < 50) box = { ...safe, bottom: safe.top + (safe.bottom - safe.top) * 0.3 };
  const dark = area.light < DARK_LIMIT;
  const words = wordStack(input.text, input.emphasis, input.second, box, typo, { fill: dark ? "#ffffff" : typo.ink, template: input.template });
  const block = around(words);
  const out: PageObject[] = [];
  if (area.busy > BUSY_LIMIT) {
    const spread = 26;
    out.push(stamp(dark ? typo.glow.dark : typo.glow.light, block.x - spread * 1.6, block.y - spread, block.width + spread * 3.2, block.height + spread * 2, "glow"));
  }
  out.push(...words);
  if (input.bubble?.trim()) {
    // Beside the words, toward the middle of the picture (where the characters usually are); easy to drag onto the speaker.
    const below = block.y + block.height / 2 < (safe.top + safe.bottom) / 2;
    const tail = block.x + block.width / 2 < (art.x + art.width / 2) ? "right" : "left";
    const width = (safe.right - safe.left) * 0.42;
    const y = below ? block.y + block.height + 18 : block.y - 18 - typo.baseSize * 3.6;
    const x = tail === "right" ? block.x + block.width * 0.35 : block.x + block.width * 0.65 - width;
    out.push(...speechBubble(input.bubble.trim(), x, y, width, tail, safe, typo));
  }
  return out;
}

export interface StoryPageInput {
  text: string;
  emphasis: string[];
  layout: PageLayout;
  art: Art;
  /** The calm area of the picture (from findCalmArea) — for "full" and "spread". */
  area: CalmArea;
  /** The words with the child's name as {name}, for a personalised book (utils/personalize.ts). */
  template?: string;
  label?: string;
  /** A bilingual book: the same words in a second language, printed smaller under them. */
  second?: SecondWords;
  /** A character's short spoken line, in a speech bubble. */
  bubble?: string;
}

export interface SecondWords {
  text: string;
  lang: string;
}

function blank(space: PageSpace): BookPage {
  return { id: makeId("page"), pageNumber: 0, space, lines: [], objects: [], inColor: true };
}

/**
 * The story pages. A "spread" becomes two facing pages — only when it falls
 * on a left-hand (even) page, `firstPageNumber` being the first story page's
 * number; otherwise it's laid out as a full page.
 */
export function storyPages(inputs: StoryPageInput[], space: PageSpace, typo: Typography, firstPageNumber: number): BookPage[] {
  const geo = geometryFromSpace(space);
  const { safe } = geo;
  const whole: Rect = { left: 0, top: 0, right: space.width, bottom: space.height };
  const out: BookPage[] = [];
  for (const input of inputs) {
    const number = firstPageNumber + out.length;
    const layout = input.layout === "spread" && number % 2 === 1 ? "full" : input.layout;
    if (layout === "spread") {
      const trimW = space.width - 2 * space.bleed;
      const spreadBox: Rect = { left: 0, top: 0, right: 2 * trimW + 2 * space.bleed, bottom: space.height };
      const left = cover(input.art, spreadBox, input.label);
      const right = { ...left, id: makeId("stamp"), x: left.x - trimW };
      const onRight = input.area.x + input.area.w / 2 > 0.5;
      const leftPage = blank(space);
      const rightPage = blank(space);
      leftPage.objects = [left];
      rightPage.objects = [right];
      (onRight ? rightPage : leftPage).objects.push(...wordsOnArt(input, onRight ? right : left, input.area, safe, typo));
      out.push(leftPage, rightPage);
      continue;
    }
    const page = blank(space);
    if (layout === "full") {
      const art = cover(input.art, whole, input.label);
      page.objects = [art, ...wordsOnArt(input, art, input.area, safe, typo)];
    } else if (layout === "framed") {
      const height = safe.bottom - safe.top;
      const art = contain(input.art, { ...safe, bottom: safe.top + height * (input.second ? 0.64 : 0.7) }, input.label);
      page.objects = [art, ...wordStack(input.text, input.emphasis, input.second, { ...safe, top: art.y + art.height + 18 }, typo, { template: input.template }), ...bubbleOnArt(input, art, safe, typo)];
    } else {
      // "spot": the words lead, a small vignette under them.
      const height = safe.bottom - safe.top;
      const words = wordStack(input.text, input.emphasis, input.second, pad({ ...safe, bottom: safe.top + height * 0.5 }, 12), typo, { max: typo.baseSize + 2, template: input.template });
      const art = contain(input.art, pad({ ...safe, top: safe.top + height * 0.52 }, height * 0.04), input.label);
      page.objects = [...words, art, ...bubbleOnArt(input, art, safe, typo)];
    }
    out.push(page);
  }
  return out;
}

/** A bubble in the top corner of a picture that isn't full-page (framed, spot). */
function bubbleOnArt(input: StoryPageInput, art: StampData, safe: Rect, typo: Typography): PageObject[] {
  if (!input.bubble?.trim()) return [];
  const width = art.width * 0.5;
  return speechBubble(input.bubble.trim(), art.x + art.width * 0.04, art.y + art.height * 0.04, width, "left", safe, typo);
}

export interface FrontMatter {
  title: string;
  author: string;
  dedication: string;
  /** A small picture for the title page (the cover art works well). */
  titleArt?: Art;
  /** Text for the copyright page (one paragraph per line). */
  copyright: string;
  /** "The End" in the book's language. */
  theEnd: string;
  endArt?: Art;
}

/** Title page, copyright page and dedication page — in that order (pages 1–3). */
export function frontPages(fm: FrontMatter, space: PageSpace, typo: Typography): BookPage[] {
  const { safe } = geometryFromSpace(space);
  const height = safe.bottom - safe.top;
  const title = blank(space);
  title.objects = [
    { ...textBox(fm.title, [], { ...safe, top: safe.top + height * 0.06, bottom: safe.top + height * 0.34 }, typo, { font: typo.titleFont, max: 64 }), role: undefined },
    ...(fm.titleArt ? [contain(fm.titleArt, pad({ ...safe, top: safe.top + height * 0.38, bottom: safe.top + height * 0.84 }, 10))] : []),
    ...(fm.author.trim() ? [{ ...textBox(fm.author, [], { ...safe, top: safe.top + height * 0.87 }, typo, { max: 22 }), role: undefined }] : []),
  ];
  const copyright = blank(space);
  copyright.inColor = false;
  copyright.objects = [{ ...textBox(fm.copyright, [], { ...safe, top: safe.bottom - height * 0.32 }, typo, { max: 11, align: "left", font: "Georgia, 'Times New Roman', serif", valign: "bottom" }), role: undefined }];
  const dedication = blank(space);
  dedication.inColor = false;
  dedication.objects = fm.dedication.trim() ? [{ ...textBox(fm.dedication, [], pad({ ...safe, top: safe.top + height * 0.3, bottom: safe.top + height * 0.55 }, 30), typo, { max: 20 }), role: undefined }] : [];
  return [title, copyright, dedication];
}

/** The last page: "The End" and a small picture. */
export function endPage(fm: FrontMatter, space: PageSpace, typo: Typography): BookPage {
  const { safe } = geometryFromSpace(space);
  const height = safe.bottom - safe.top;
  const page = blank(space);
  page.objects = [
    { ...textBox(fm.theEnd, [], { ...safe, top: safe.top + height * 0.14, bottom: safe.top + height * 0.36 }, typo, { font: typo.titleFont, max: 54 }), role: undefined },
    ...(fm.endArt ? [contain(fm.endArt, pad({ ...safe, top: safe.top + height * 0.42, bottom: safe.bottom - height * 0.08 }, 20))] : []),
  ];
  return page;
}

/** "Listen to the story": the QR code that opens the narration, with a line above and the link under it. */
export function listenPage(space: PageSpace, qr: string, words: { heading: string; hint: string }, typo: Typography): BookPage {
  const { safe } = geometryFromSpace(space);
  const height = safe.bottom - safe.top;
  const side = Math.min(safe.right - safe.left, height) * 0.42;
  const page = blank(space);
  page.inColor = false;
  page.objects = [
    { ...textBox(words.heading, [], { ...safe, top: safe.top + height * 0.12, bottom: safe.top + height * 0.3 }, typo, { font: typo.titleFont, max: 40 }), role: undefined },
    stamp(qr, (space.width - side) / 2, safe.top + height * 0.34, side, side, "qr"),
    { ...textBox(words.hint, [], { ...safe, top: safe.top + height * 0.34 + side + 16, bottom: safe.bottom - height * 0.06 }, typo, { max: 16 }), role: undefined },
  ];
  return page;
}

/**
 * The wrap-around cover: the cover picture across the front panel (to the
 * bleed) with the title in its calm part and the author under it; on the
 * back, a small picture and the blurb on the paper color, clear of the
 * barcode box.
 */
export function pictureBookCover(layout: CoverLayout, input: { title: string; author: string; blurb: string; art: Art; area: CalmArea; backArt?: Art; paper: string }, typo: Typography): CoverDesign {
  const [backSafe, frontSafe] = coverSafeAreas(layout);
  const frontBox: Rect = { left: layout.front.left, top: 0, right: layout.space.width, bottom: layout.space.height };
  const art = cover(input.art, frontBox, "cover");
  const dark = input.area.light < DARK_LIMIT;
  const titleArea: Rect = pad(clip({ left: art.x + input.area.x * art.width, top: art.y + input.area.y * art.height, right: art.x + (input.area.x + input.area.w) * art.width, bottom: art.y + (input.area.y + input.area.h) * art.height }, frontSafe), 8);
  const titleBox = titleArea.right - titleArea.left > 160 && titleArea.bottom - titleArea.top > 60 ? titleArea : { ...frontSafe, bottom: frontSafe.top + (frontSafe.bottom - frontSafe.top) * 0.28 };
  const title: TextData = { ...textBox(input.title, [], titleBox, typo, { font: typo.titleFont, max: 72, fill: dark ? "#ffffff" : typo.ink }), role: "coverLayout" };
  const objects: PageObject[] = [art];
  if (input.area.busy > BUSY_LIMIT) objects.push(stamp(dark ? typo.glow.dark : typo.glow.light, title.x - 40, title.y - 30, title.width + 80, title.height + 60, "glow"));
  objects.push(title);
  const frontH = frontSafe.bottom - frontSafe.top;
  if (input.author.trim()) {
    const box = { ...frontSafe, top: frontSafe.bottom - frontH * 0.09 };
    objects.push(stamp(typo.glow.light, box.left + 40, box.top - 18, box.right - box.left - 80, box.bottom - box.top + 36, "glow"));
    objects.push({ ...textBox(input.author, [], box, typo, { max: 22 }), role: "coverLayout" });
  }
  const back: Rect = { ...backSafe, left: backSafe.left + 20, right: backSafe.right - 20, bottom: layout.barcode.top - 30 };
  const backH = back.bottom - back.top;
  if (input.backArt) objects.push(contain(input.backArt, { ...back, top: back.top + backH * 0.04, bottom: back.top + backH * 0.42 }));
  if (input.blurb.trim()) objects.push({ ...textBox(input.blurb, [], { ...back, top: back.top + backH * (input.backArt ? 0.48 : 0.2), bottom: back.top + backH * 0.94 }, typo, { max: 18 }), role: "coverLayout" });
  return {
    page: { id: makeId("cover"), pageNumber: 0, space: layout.space, lines: [], objects, isCover: true, coverBackgroundColor: input.paper, inColor: true },
    spineWidth: layout.spine,
  };
}
