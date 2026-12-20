// Setting a block of text (phase 2): the one line-breaking routine used both
// to DRAW editorial text on the canvas (CanvasEditor's editorial branch) and
// to CHECK it (layout quality, layout fitting) — so what is measured is what
// is drawn. Pure: the caller passes `measure(text, cssFont)`, the browser's
// canvas measureText (or a stand-in in tests).
//
// It follows the rich-text rules of utils/richText.ts (words split on
// spaces, explicit line breaks kept, emphasised words marked) and adds what
// professional text needs: weight, letter spacing, paragraph spacing,
// padding, vertical alignment, and words too long for the line — broken by
// character, as Konva does, and reported, never silently squeezed.

import { wordKey, type RichWord } from "@/utils/richText";

export type Measure = (text: string, cssFont: string) => number;

export interface TypesetStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight?: number;
  italic?: boolean;
  /** Extra space after each character, in points. */
  letterSpacing?: number;
  /** Line height as a multiple of the size (default 1.25 for editorial text). */
  lineHeight?: number;
  /** Extra space between paragraphs (explicit line breaks), in points. */
  paragraphSpacing?: number;
  /** Inner padding of the box, in points (all sides). */
  padding?: number;
  align?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle" | "bottom";
}

export interface SetLine {
  words: RichWord[];
  /** Width of the line, spaces and letter spacing included. */
  width: number;
  /** Left of the line inside the box (alignment and padding applied). */
  x: number;
  /** Baseline-middle of the line inside the box (the canvas draws with textBaseline "middle"). */
  y: number;
}

export interface SetText {
  lines: SetLine[];
  /** Height the text needs, padding included. */
  height: number;
  /** Words wider than the line, broken by character to fit. */
  brokenWords: string[];
  /** The CSS font string used. */
  font: string;
  /** Width of a space (letter spacing included). */
  space: number;
}

export const EDITORIAL_LINE_HEIGHT = 1.25;

export function cssFont(style: Pick<TypesetStyle, "fontFamily" | "fontSize" | "fontWeight" | "italic">): string {
  return `${style.italic ? "italic" : "normal"} ${style.fontWeight ?? 400} ${style.fontSize}px ${style.fontFamily}`;
}

/** Characters as people see them (a base letter and its combining accents count once). */
export function graphemes(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) return Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), (x) => x.segment);
  return Array.from(s.normalize("NFC"));
}

/** Text width with letter spacing (added after every character, as the canvas and Konva do). */
export function spacedWidth(text: string, font: string, letterSpacing: number, measure: Measure): number {
  if (!text) return 0;
  return measure(text, font) + (letterSpacing ? letterSpacing * graphemes(text).length : 0);
}

/** A word too wide for the line, cut into pieces that fit (by character). */
function breakWord(word: string, max: number, width: (s: string) => number): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const ch of graphemes(word)) {
    if (cur && width(cur + ch) > max) {
      parts.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Lays `text` out in a box `boxWidth` wide (and, for vertical alignment,
 * `boxHeight` tall). Lines never exceed the inner width: a word that alone is
 * too wide is broken by character and listed in `brokenWords`.
 */
export function typeset(text: string, emphasis: readonly string[], style: TypesetStyle, boxWidth: number, measure: Measure, boxHeight?: number): SetText {
  const font = cssFont(style);
  const ls = style.letterSpacing ?? 0;
  const pad = style.padding ?? 0;
  const inner = Math.max(1, boxWidth - 2 * pad);
  const lh = style.fontSize * (style.lineHeight ?? EDITORIAL_LINE_HEIGHT);
  const gap = style.paragraphSpacing ?? 0;
  const keys = new Set(emphasis.map(wordKey).filter(Boolean));
  const width = (s: string) => spacedWidth(s, font, ls, measure);
  const space = width(" ");
  const brokenWords: string[] = [];
  const raw: { words: RichWord[]; width: number; paragraphEnd: boolean }[] = [];

  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line: { words: RichWord[]; width: number } = { words: [], width: 0 };
    const tokens = paragraph.split(/[ \t]+/).filter(Boolean);
    for (const token of tokens) {
      const em = keys.has(wordKey(token));
      const pieces = width(token) > inner ? (brokenWords.push(token), breakWord(token, inner, width)) : [token];
      for (const piece of pieces) {
        const w = width(piece);
        const next = line.words.length ? line.width + space + w : w;
        if (line.words.length && next > inner + 0.01) {
          raw.push({ ...line, paragraphEnd: false });
          line = { words: [{ text: piece, em, width: w }], width: w };
        } else {
          line.words.push({ text: piece, em, width: w });
          line.width = next;
        }
      }
    }
    raw.push({ ...line, paragraphEnd: true });
  }

  let y = 0;
  const lines: SetLine[] = raw.map((l, i) => {
    const x = style.align === "center" ? pad + (inner - l.width) / 2 : style.align === "right" ? pad + inner - l.width : pad;
    const out = { words: l.words, width: l.width, x, y: y + lh / 2 };
    y += lh + (l.paragraphEnd && i < raw.length - 1 ? gap : 0);
    return out;
  });
  const height = y + 2 * pad;
  if (boxHeight !== undefined && style.verticalAlign && style.verticalAlign !== "top") {
    const free = boxHeight - height;
    const shift = style.verticalAlign === "middle" ? free / 2 : free;
    if (shift > 0) for (const l of lines) l.y += shift;
  }
  for (const l of lines) l.y += pad;
  return { lines, height, brokenWords, font, space };
}

/**
 * The largest size from `max` down to `min` (whole points) at which the text
 * fits the box. Never goes below `min`: if it doesn't fit there, `fits` is
 * false and the caller must say so (a different layout, fewer words, or the
 * user's own choice) — text is never silently made unreadable.
 */
export function fitSize(text: string, emphasis: readonly string[], style: TypesetStyle, box: { width: number; height: number }, min: number, measure: Measure): { size: number; fits: boolean; set: SetText } {
  const max = Math.max(min, Math.round(style.fontSize));
  for (let size = max; size >= min; size -= 1) {
    const set = typeset(text, emphasis, { ...style, fontSize: size }, box.width, measure, box.height);
    if (set.height <= box.height + 0.01 && set.brokenWords.length === 0) return { size, fits: true, set };
  }
  const set = typeset(text, emphasis, { ...style, fontSize: min }, box.width, measure, box.height);
  return { size: min, fits: set.height <= box.height + 0.01, set };
}

/** Text carrying phase-2 typography is set by `typeset` (canvas and checks alike); older text keeps its own rendering. */
export function isEditorialText(t: { textStyle?: unknown; fontWeight?: unknown; italic?: unknown; letterSpacing?: unknown; paragraphSpacing?: unknown; padding?: unknown; verticalAlign?: unknown; arc?: number; outline?: boolean; dashed?: boolean }): boolean {
  if (t.arc || t.outline || t.dashed) return false;
  return [t.textStyle, t.fontWeight, t.italic, t.letterSpacing, t.paragraphSpacing, t.padding, t.verticalAlign].some((v) => v !== undefined);
}

/** A text object's typesetting style. */
export function styleOfText(t: { fontFamily: string; fontSize: number; fontWeight?: number; italic?: boolean; letterSpacing?: number; lineHeight?: number; paragraphSpacing?: number; padding?: number; align?: "left" | "center" | "right"; verticalAlign?: "top" | "middle" | "bottom" }): TypesetStyle {
  return { fontFamily: t.fontFamily, fontSize: t.fontSize, fontWeight: t.fontWeight, italic: t.italic, letterSpacing: t.letterSpacing, lineHeight: t.lineHeight, paragraphSpacing: t.paragraphSpacing, padding: t.padding, align: t.align, verticalAlign: t.verticalAlign };
}
