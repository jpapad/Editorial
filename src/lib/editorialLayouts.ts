// Editorial layouts (phase 2): reusable, versioned page designs that place a
// page's picture and words as ordinary, editable page objects — the same
// stamps, text and shapes the editor already draws and exports. A layout is
// a pure function of the page size, the book design, the content and a few
// parameters; it never changes a picture (a crop is a non-destructive
// `crop` on the stamp, and only when the user asked for "cover"), never sets
// text below the readable minimum for the reader's age, and says what it did
// in `notes`. Applying one to a page (lib/applyLayout.ts) keeps whatever the
// user placed or moved by hand.

import type { CropRect, EditorialContent, PageBackground, PageEditorial, PageObject, PageSpace, ShapeData, StampData, TextData, TextStyleRole } from "@/types/editor";
import { inset, pageZones, rectHeight, rectWidth, type Rect } from "@/utils/pageGeometry";
import { fitSize, typeset, type Measure } from "@/utils/typeset";
import { contrastNeeded, contrastRatio, blend, layoutOf, MIN_SIZE, type AgeGroup, type BookDesign } from "@/lib/typography";

export type LayoutCategory = "picture-book" | "cover" | "matter" | "coloring";
export type ArtFit = "contain" | "cover";
export type LayoutParams = Record<string, string | number | boolean>;
export type Art = NonNullable<EditorialContent["art"]>;

export interface LayoutInput {
  space: PageSpace;
  design: BookDesign;
  age: AgeGroup;
  content: EditorialContent;
  params?: LayoutParams;
  measure: Measure;
  /** Object ids (tests pass a counter; the editor its own makeId). */
  newId?: (kind: string) => string;
  /** Shows a placeholder label (e.g. "Title") in the reader's language; the label stays English when absent. */
  translate?: (label: string) => string;
}

export interface LayoutNote {
  code: string;
  /** info: done as asked; warning: the user should look; approval: changes the picture's framing (a crop) — shown before applying. */
  level: "info" | "warning" | "approval";
  message: string;
  evidence?: Record<string, unknown>;
}

export interface LaidOutPage {
  objects: PageObject[];
  background?: PageBackground;
  editorial: PageEditorial;
  isCover?: boolean;
  inColor?: boolean;
}

export interface LayoutResult {
  pages: LaidOutPage[];
  notes: LayoutNote[];
}

export interface LayoutFamily {
  id: string;
  version: number;
  category: LayoutCategory;
  /** The brief's letter for picture-book families (A–H). */
  letter?: string;
  label: string;
  description: string;
  /** How many pages it produces from one page's content. */
  pages: 1 | 2;
  needsArt: boolean;
  /** Parameter choices offered in the editor. */
  options: { textPlace?: ("top" | "bottom" | "left" | "right")[]; artFit?: ArtFit[]; artSide?: ("left" | "right")[]; span?: ("page" | "spread")[] };
  place(input: LayoutInput): LayoutResult;
}

// ---------------------------------------------------------------------------
// Building blocks

let counter = 0;
const defaultId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const box = (r: Rect) => ({ x: r.left, y: r.top, width: rectWidth(r), height: rectHeight(r) });

interface ArtPlacement {
  stamp: StampData;
  /** Share of the source picture's area not shown (cover fit only). */
  croppedShare: number;
  rect: Rect;
}

/**
 * The picture in a box: "contain" fits it whole (no crop); "cover" fills the
 * box and shows the middle part (or the part around `focus`, 0–1) through a
 * non-destructive crop — the source is untouched and the stamp keeps the
 * exact aspect ratio of what it shows.
 */
export function placeArt(art: Art, area: Rect, fit: ArtFit, id: string, focus = { x: 0.5, y: 0.5 }): ArtPlacement {
  const bw = rectWidth(area);
  const bh = rectHeight(area);
  const base = { kind: "stamp" as const, id, src: art.src, rotation: 0, scaleX: 1, scaleY: 1, filter: "none" as const, slot: "art", ...(art.label ? { label: art.label } : {}) };
  // The usable part of the picture (art.crop, e.g. without letterbox bars) stands for the whole picture here.
  const u = art.crop && art.crop.width > 0 && art.crop.height > 0 ? art.crop : { x: 0, y: 0, width: art.width, height: art.height };
  const uCrop = art.crop && art.crop.width > 0 && art.crop.height > 0 ? { crop: { x: round(u.x), y: round(u.y), width: round(u.width), height: round(u.height) } } : {};
  if (fit === "contain" || u.width <= 0 || u.height <= 0) {
    const k = Math.min(bw / u.width, bh / u.height);
    const w = u.width * k;
    const h = u.height * k;
    const rect = { left: area.left + (bw - w) / 2, top: area.top + (bh - h) / 2, right: area.left + (bw + w) / 2, bottom: area.top + (bh + h) / 2 };
    return { stamp: { ...base, ...box(rect), ...uCrop }, croppedShare: 0, rect };
  }
  const k = Math.max(bw / u.width, bh / u.height);
  const cw = Math.min(u.width, bw / k);
  const ch = Math.min(u.height, bh / k);
  const cx = u.x + Math.min(Math.max(0, focus.x * u.width - cw / 2), u.width - cw);
  const cy = u.y + Math.min(Math.max(0, focus.y * u.height - ch / 2), u.height - ch);
  const crop: CropRect = { x: round(cx), y: round(cy), width: round(cw), height: round(ch) };
  const croppedShare = 1 - (crop.width * crop.height) / (u.width * u.height);
  return { stamp: { ...base, ...box(area), crop, pastMargin: true }, croppedShare: Math.max(0, croppedShare), rect: area };
}

const round = (n: number) => Math.round(n * 100) / 100;

interface TextSlot {
  object: TextData;
  fits: boolean;
  /** The height the words actually take. */
  used: number;
}

/** Words set in a box with a role's style, fitted from the style's size down to the readable minimum — never below. */
function textSlot(input: LayoutInput, slot: string, role: TextStyleRole, value: string, area: Rect, opts: { emphasis?: string[]; verticalAlign?: "top" | "middle" | "bottom"; color?: string; align?: "left" | "center" | "right"; italic?: boolean; storyText?: boolean; scale?: number } = {}): TextSlot {
  const st = input.design.styles[role];
  const size = Math.round(st.fontSize * (opts.scale ?? 1));
  const min = Math.min(size, MIN_SIZE[input.age][role]);
  const style = { fontFamily: st.fontFamily, fontSize: size, fontWeight: st.fontWeight, italic: opts.italic ?? st.italic, letterSpacing: st.letterSpacing, lineHeight: st.lineHeight, paragraphSpacing: st.paragraphSpacing, padding: st.padding, align: opts.align ?? st.align, verticalAlign: opts.verticalAlign ?? "top" };
  const fitted = fitSize(value, opts.emphasis ?? [], style, { width: rectWidth(area), height: rectHeight(area) }, min, input.measure);
  const object: TextData = {
    kind: "text",
    id: (input.newId ?? defaultId)("text"),
    text: value,
    fontFamily: style.fontFamily,
    fontSize: fitted.size,
    fontWeight: style.fontWeight,
    ...(style.italic ? { italic: true } : {}),
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
    paragraphSpacing: style.paragraphSpacing,
    padding: style.padding,
    verticalAlign: style.verticalAlign,
    align: style.align,
    fill: opts.color ?? st.color,
    isDragging: false,
    ...box(area),
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    slot,
    textStyle: role,
    ...(opts.storyText ? { role: "storyText" as const } : {}),
    ...(input.content.lang ? { lang: input.content.lang } : {}),
    ...(opts.emphasis?.length ? { emphasis: opts.emphasis, emphasisColor: input.design.colors.accent[0] } : {}),
  };
  return { object, fits: fitted.fits, used: fitted.set.height };
}

/** The height the words need at the role's own size in a given width (for sizing panels and bands). */
function neededHeight(input: LayoutInput, role: TextStyleRole, value: string, width: number, emphasis: string[] = []): number {
  const st = input.design.styles[role];
  return typeset(value, emphasis, { fontFamily: st.fontFamily, fontSize: st.fontSize, fontWeight: st.fontWeight, letterSpacing: st.letterSpacing, lineHeight: st.lineHeight, paragraphSpacing: st.paragraphSpacing, padding: st.padding }, width, input.measure).height;
}

function shape(input: LayoutInput, slot: string, r: Rect, fill: string, stroke = "transparent", strokeWidth = 0): ShapeData {
  return { kind: "shape", id: (input.newId ?? defaultId)("shape"), shapeKind: "rectangle", fill, stroke, strokeWidth, ...box(r), rotation: 0, scaleX: 1, scaleY: 1, slot };
}

function editorial(family: LayoutFamily, input: LayoutInput, objects: PageObject[], extra: LayoutParams = {}): PageEditorial {
  const placed: PageEditorial["placed"] = {};
  for (const o of objects) if (o.slot) placed[o.slot] = { x: o.x, y: o.y, width: o.width, height: o.height };
  return { layout: family.id, version: family.version, params: { ...(input.params ?? {}), ...extra }, placed, content: input.content };
}

const textOf = (c: EditorialContent) => (c.text ?? "").trim();
const str = (v: unknown, fallback: string) => (typeof v === "string" && v ? v : fallback);

function overflowNote(slot: TextSlot, role: TextStyleRole, input: LayoutInput): LayoutNote[] {
  if (slot.fits) return [];
  return [{ code: "text.overflow", level: "warning", message: `The words don't fit their box even at the smallest readable size for ages ${input.age} (${MIN_SIZE[input.age][role]} pt). Choose a layout with more room for words, or shorten them — the size is not reduced further.`, evidence: { slot: slot.object.slot, needed: Math.round(slot.used), box: Math.round(slot.object.height) } }];
}

function cropNote(p: ArtPlacement): LayoutNote[] {
  if (p.croppedShare <= 0.005) return [];
  return [{ code: "art.crop", level: "approval", message: `Fills its box by showing ${Math.round((1 - p.croppedShare) * 100)}% of the picture (the rest is hidden, not deleted — the original picture is unchanged). Check the framing before applying.`, evidence: { croppedShare: Math.round(p.croppedShare * 1000) / 1000, crop: p.stamp.crop } }];
}

function missingArtNote(): LayoutNote {
  return { code: "art.missing", level: "warning", message: "This layout has a place for a picture, but the page has none yet." };
}

/** Text colour that reads on a background, from the design's ink or white — whichever passes WCAG for the size. */
function readableOn(bg: string, design: BookDesign, size: number, weight: number): string {
  const ink = design.colors.ink;
  const need = contrastNeeded(size, weight);
  const a = contrastRatio(ink, bg) ?? 0;
  const b = contrastRatio("#ffffff", bg) ?? 0;
  return a >= need || a >= b ? ink : "#ffffff";
}

function placeholder(value: string | undefined, label: string, notes: LayoutNote[], code: string, input: LayoutInput): string {
  const v = (value ?? "").trim();
  if (v) return v;
  const shown = input.translate ? input.translate(label) : label;
  notes.push({ code, level: "warning", message: `${label} is empty — a bracketed placeholder marks its place until you write it. Nothing is filled in for you.` });
  return `[${shown}]`;
}

// ---------------------------------------------------------------------------
// Picture-book families (A–H)

function zones(input: LayoutInput, side?: "left" | "right") {
  return pageZones(input.space, { safeMarginPt: layoutOf(input.design).margin, textMarginPt: input.design.textMargin, ...(side ? { side } : {}) });
}

/** A colour mixed over another (alpha 0–1), as a hex colour. */
function tint(color: string, alpha: number, under: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return under;
  const n = parseInt(m[1], 16);
  return blend(`rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`, under) ?? under;
}

/** A picture's mount: the theme's soft mat (a slightly deeper paper, no hard border) or its line frame. */
function mount(input: LayoutInput, rect: Rect, pad: number): PageObject[] {
  const f = input.design.frame;
  const plate = layoutOf(input.design).plate;
  if (plate) return [shape(input, "mat", inset(rect, -pad), plate)];
  if (f.kind === "mat") return [shape(input, "mat", inset(rect, -pad), tint(f.color, 0.12, input.design.colors.paper))];
  if (f.kind === "line" || f.kind === "rounded") return [shape(input, "frame", inset(rect, -pad), "transparent", f.color, f.width)];
  return [];
}
const mountPad = (input: LayoutInput) => (layoutOf(input.design).plate ? 9 : input.design.frame.kind === "mat" ? 14 : input.design.frame.kind === "none" ? 0 : 10);

/** The theme's small decoration, centred on (cx, y): a short accent rule or three dots. Decoration only — never over a picture. */
/** Where an ornament sits across a text box: under the words' own alignment (a left-set theme gets left-set marks). */
function markX(input: LayoutInput, role: TextStyleRole, area: Rect, width: number, align?: "left" | "center" | "right"): number {
  const st = input.design.styles[role];
  const a = align ?? st.align;
  const pad = st.padding ?? 0;
  if (a === "left") return area.left + pad + width / 2;
  if (a === "right") return area.right - pad - width / 2;
  return (area.left + area.right) / 2;
}

function ornament(input: LayoutInput, cx: number, y: number, key: string, width = 56): PageObject[] {
  const kind = layoutOf(input.design).ornament;
  const color = input.design.colors.accent[0] ?? input.design.colors.ink;
  if (kind === "rule") return [shape(input, `ornament-${key}`, { left: cx - width / 2, right: cx + width / 2, top: y - 0.9, bottom: y + 0.9 }, color)];
  if (kind === "dots")
    return [-1, 0, 1].map((i) => {
      const r = i === 0 ? 3 : 2;
      const o = shape(input, `ornament-${key}-${i + 1}`, { left: cx + i * 14 - r, right: cx + i * 14 + r, top: y - r, bottom: y + r }, color);
      o.shapeKind = "circle";
      return o;
    });
  return [];
}

/** A soft fade over a picture (stacked translucent bands, strongest at the edge) — words read on it without a hard box. */
function scrim(input: LayoutInput, area: Rect, fromTop: boolean, light = false): PageObject[] {
  // One smooth gradient (phase 3; it replaces 2.1's stacked bands): deep where the words sit, easing out to nothing.
  // `light`: dark words on a light part of the picture — only a soft, light veil (the picture's own light does the work).
  const m = /rgba?\(([^)]+)\)/.exec(input.design.colors.panel);
  const rgb = light ? "255,251,242" : m ? m[1].split(",").slice(0, 3).map((x) => x.trim()).join(",") : "0,0,0";
  const c = (a: number) => `rgba(${rgb},${a})`;
  const k = light ? 0.5 : 1;
  const ramp: [number, string][] = [[0, c(0.88 * k)], [0.42, c(0.76 * k)], [0.7, c(0.38 * k)], [0.88, c(0.1 * k)], [1, c(0)]];
  const s = shape(input, "scrim", area, c(0.5));
  s.gradient = fromTop ? ramp : ramp.map(([o, col]) => [1 - o, col] as [number, string]).reverse();
  return [s];
}

/**
 * A soft local veil behind words set on a measured part of a picture (phase 4): a short band across the page that
 * fades in and out above and below the words — only where the measured contrast needs help, never a box.
 * `light`: a light veil under dark words; else the theme's dark panel colour under light words. `strength` 0–1.
 */
function localVeil(input: LayoutInput, words: Rect, light: boolean, strength: number): PageObject[] {
  const m = /rgba?\(([^)]+)\)/.exec(input.design.colors.panel);
  const rgb = light ? "255,251,242" : m ? m[1].split(",").slice(0, 3).map((x) => x.trim()).join(",") : "0,0,0";
  const a = Math.max(0.12, Math.min(0.62, strength));
  const c = (k: number) => `rgba(${rgb},${Math.round(a * k * 1000) / 1000})`;
  const z = zones(input);
  const h = rectHeight(words);
  const area: Rect = { left: z.canvas.left, right: z.canvas.right, top: Math.max(z.canvas.top, words.top - h * 0.7), bottom: Math.min(z.canvas.bottom, words.bottom + h * 0.7) };
  const s = shape(input, "scrim", area, c(0.5));
  s.gradient = [[0, c(0)], [0.3, c(0.85)], [0.5, c(1)], [0.7, c(0.85)], [1, c(0)]];
  return [s];
}

/** The theme's darkest colour for words on a light picture (a dark theme's paper, a light theme's ink). */
export function darkInk(design: BookDesign): string {
  const a = contrastRatio(design.colors.ink, "#ffffff") ?? 0;
  const b = contrastRatio(design.colors.paper, "#ffffff") ?? 0;
  return a >= b ? design.colors.ink : design.colors.paper;
}

const GAP = 18;

/**
 * Where a full-page picture's words go, as fractions of the page: a band across the top or the foot (up to
 * FULL_ART_BAND of the height), or a corner box in the upper left or upper right. The picture prompt names the
 * same areas (services/pictureBook.ts), so the painting leaves them quiet.
 */
export const FULL_ART_BAND = 0.36;
export const FULL_ART_CORNER = { w: 0.48, h: 0.42 } as const;

const fullArt: LayoutFamily = {
  id: "pb.full-art",
  version: 1,
  category: "picture-book",
  letter: "A",
  label: "Full-page illustration",
  description: "The picture fills the page; the words sit on a soft panel in a safe band at the top or bottom.",
  pages: 1,
  needsArt: true,
  options: { textPlace: ["bottom", "top", "left", "right"], artFit: ["cover", "contain"] },
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    const fit = (input.params?.artFit as ArtFit) ?? "cover";
    const place = str(input.params?.textPlace, "bottom");
    const corner = place === "left" || place === "right";
    // "zone" (phase 4): a words box found by measuring the picture — its left edge, top and width as fractions of the page.
    const measured = place === "zone";
    // ink "dark": the words' area of the picture is light (measured) — dark words, only a soft light veil under them.
    const darkWords = input.params?.ink === "dark" && layoutOf(input.design).scrim;
    // veil: "none" — the measured contrast is enough on its own; "local" — a soft band behind the words only; absent — the theme's fade (as before).
    const veil = str(input.params?.veil, "");
    if (input.content.art) {
      const p = placeArt(input.content.art, z.canvas, fit, (input.newId ?? defaultId)("stamp"), { x: Number(input.params?.focusX ?? 0.5), y: Number(input.params?.focusY ?? 0.5) });
      objects.push(p.stamp);
      notes.push(...cropNote(p));
    } else notes.push(missingArtNote());
    const text = textOf(input.content);
    if (text) {
      // A corner box (upper left / upper right) inside the page's own corner area; otherwise a band across the page.
      const cw = rectWidth(z.canvas) * FULL_ART_CORNER.w;
      const W = rectWidth(z.canvas), Hc = rectHeight(z.canvas);
      const frac = (k: string, d: number) => (Number.isFinite(Number(input.params?.[k])) ? Math.min(1, Math.max(0, Number(input.params?.[k]))) : d);
      const zx = z.canvas.left + W * frac("zoneX", 0.1), zw = W * frac("zoneW", 0.8), zy = z.canvas.top + Hc * frac("zoneY", 0.04);
      const zone: Rect = measured
        ? { left: Math.max(z.text.left, zx), right: Math.min(z.text.right, zx + zw), top: Math.max(z.text.top, zy), bottom: z.text.bottom }
        : corner ? { ...z.text, ...(place === "left" ? { right: Math.min(z.text.right, z.canvas.left + cw) } : { left: Math.max(z.text.left, z.canvas.right - cw) }) } : z.text;
      const width = rectWidth(zone);
      const pad = 14;
      const need = neededHeight(input, "body", text, width - 2 * pad, input.content.emphasis);
      const h = Math.min(measured ? zone.bottom - zone.top : corner ? z.canvas.top + rectHeight(z.canvas) * FULL_ART_CORNER.h - zone.top : rectHeight(z.text) * FULL_ART_BAND, need + 2 * pad);
      const band: Rect = place === "bottom" ? { ...zone, top: zone.bottom - h } : { ...zone, bottom: zone.top + h };
      const fromTop = place !== "bottom";
      const panelColor = input.design.colors.panel;
      if (layoutOf(input.design).scrim && (veil === "none" || veil === "local")) {
        if (veil === "local") objects.push(...localVeil(input, band, darkWords, Number(input.params?.veilStrength ?? 0.4)));
      } else if (layoutOf(input.design).scrim) {
        // A fade from the page edge, the full width: the picture stays open, the words stay readable.
        const fade: Rect = fromTop ? { ...z.canvas, bottom: band.bottom + rectHeight(band) * 0.8 } : { ...z.canvas, top: band.top - rectHeight(band) * 0.8 };
        objects.push(...scrim(input, fade, fromTop, darkWords));
      } else objects.push(shape(input, "panel", inset(band, -8), panelColor));
      const words = textSlot(input, "text", "body", text, inset(band, pad), { emphasis: input.content.emphasis, verticalAlign: "middle", storyText: true, ...(corner ? { align: place === "left" ? ("left" as const) : ("right" as const) } : {}), ...(darkWords ? { color: darkInk(input.design) } : {}) });
      objects.push(words.object);
      notes.push(...overflowNote(words, "body", input));
    }
    return { pages: [{ objects, editorial: editorial(fullArt, input, objects, { textPlace: place, artFit: fit }), inColor: true, ...(fit === "contain" ? { background: { color: input.design.colors.paper } } : {}) }], notes };
  },
};

function stacked(family: LayoutFamily, input: LayoutInput, artFirst: boolean, artShare: number): LayoutResult {
  const z = zones(input);
  const notes: LayoutNote[] = [];
  const objects: PageObject[] = [];
  const fit = (input.params?.artFit as ArtFit) ?? "contain";
  const text = textOf(input.content);
  const H = rectHeight(z.safe);
  // The picture's share of the page height: the theme's, or a larger one asked for (illustration first) — the words keep their size.
  const asked = Number(input.params?.artShare);
  artShare = Number.isFinite(asked) && asked > 0 ? Math.min(0.85, Math.max(0.5, asked)) : artShare;
  const textNeed = text ? Math.min(H * (1 - artShare) - GAP, neededHeight(input, "body", text, rectWidth(z.text), input.content.emphasis)) : 0;
  const artArea: Rect = artFirst ? { ...z.safe, bottom: z.safe.bottom - Math.max(textNeed, H * (1 - artShare) - GAP) - GAP } : { ...z.safe, top: z.safe.top + Math.max(textNeed, H * (1 - artShare) - GAP) + GAP };
  let artRect: Rect | null = null;
  // A theme's plate (dark themes) sits around a contained picture: the picture gives up the plate's width.
  const platePad = fit === "contain" && layoutOf(input.design).plate ? mountPad(input) : 0;
  if (input.content.art) {
    const p = placeArt(input.content.art, inset(artArea, platePad), fit, (input.newId ?? defaultId)("stamp"));
    // Contain: the picture keeps to the side nearest the words' opposite end, so the two read as one block.
    if (fit === "contain") {
      const inner = inset(artArea, platePad);
      const dy = artFirst ? inner.top - p.rect.top : inner.bottom - p.rect.bottom;
      p.stamp.y += dy;
      p.rect = { ...p.rect, top: p.rect.top + dy, bottom: p.rect.bottom + dy };
    }
    if (platePad) objects.push(...mount(input, p.rect, platePad));
    objects.push(p.stamp);
    notes.push(...cropNote(p));
    artRect = platePad ? inset(p.rect, -platePad) : p.rect;
  } else notes.push(missingArtNote());
  if (text) {
    const area: Rect = artFirst ? { ...z.text, top: Math.max(z.text.top, (artRect ?? artArea).bottom + GAP) } : { ...z.text, bottom: Math.min(z.text.bottom, (artRect ?? artArea).top - GAP) };
    const words = textSlot(input, "text", "body", text, area, { emphasis: input.content.emphasis, verticalAlign: artFirst ? "top" : "bottom", storyText: true });
    objects.push(words.object);
    notes.push(...overflowNote(words, "body", input));
  }
  return { pages: [{ objects, background: { color: input.design.colors.paper }, editorial: editorial(family, input, objects, { artFit: fit }), inColor: true }], notes };
}

const imageAbove: LayoutFamily = {
  id: "pb.image-above",
  version: 1,
  category: "picture-book",
  letter: "B",
  label: "Image above, text below",
  description: "The picture and the words each have their own part of the page — nothing is printed over the picture.",
  pages: 1,
  needsArt: true,
  options: { artFit: ["contain", "cover"] },
  place: (input) => stacked(imageAbove, input, true, layoutOf(input.design).artShare),
};

const textAbove: LayoutFamily = {
  id: "pb.text-above",
  version: 1,
  category: "picture-book",
  letter: "C",
  label: "Text above, image below",
  description: "The words open the page, the picture follows — for introductions and quiet, reflective moments.",
  pages: 1,
  needsArt: true,
  options: { artFit: ["contain", "cover"] },
  place: (input) => stacked(textAbove, input, false, layoutOf(input.design).artShare - 0.02),
};

const framed: LayoutFamily = {
  id: "pb.framed",
  version: 1,
  category: "picture-book",
  letter: "D",
  label: "Framed illustration",
  description: "The picture inside deliberate margins with a frame from the book design; the words set independently below.",
  pages: 1,
  needsArt: true,
  options: {},
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    const H = rectHeight(z.safe);
    // The picture takes what the words leave (never less than half the safe height), so a short text gives a large framed picture.
    const text0 = textOf(input.content);
    const textNeed = text0 ? neededHeight(input, "body", text0, rectWidth(z.text), input.content.emphasis) : 0;
    const frameBottom = text0 ? z.safe.bottom - Math.max(textNeed, H * 0.16) - GAP - 6 : z.safe.bottom - 12;
    const frameArea: Rect = { ...inset(z.safe, 12), bottom: Math.max(z.safe.top + H * 0.5, frameBottom) };
    const pad = mountPad(input);
    let bottom = frameArea.bottom;
    if (input.content.art) {
      const p = placeArt(input.content.art, inset(frameArea, pad), "contain", (input.newId ?? defaultId)("stamp"));
      const top = frameArea.top + pad - p.rect.top;
      p.stamp.y += top;
      p.rect = { ...p.rect, top: p.rect.top + top, bottom: p.rect.bottom + top };
      objects.push(...mount(input, p.rect, pad));
      objects.push(p.stamp);
      bottom = p.rect.bottom + pad;
    } else notes.push(missingArtNote());
    const text = textOf(input.content);
    if (text) {
      const words = textSlot(input, "text", "body", text, { ...inset(z.text, 0), top: bottom + GAP + 6 }, { emphasis: input.content.emphasis, verticalAlign: "top", storyText: true });
      objects.push(words.object);
      notes.push(...overflowNote(words, "body", input));
    }
    return { pages: [{ objects, background: { color: input.design.colors.paper }, editorial: editorial(framed, input, objects), inColor: true }], notes };
  },
};

const textPage = (input: LayoutInput, family: LayoutFamily, side: "left" | "right" | undefined, extra: LayoutParams): { page: LaidOutPage; notes: LayoutNote[] } => {
  const z = zones(input, side);
  const notes: LayoutNote[] = [];
  const objects: PageObject[] = [];
  const area = inset(z.text, rectWidth(z.text) * 0.04);
  let top = area.top;
  if (input.content.heading?.trim()) {
    const h = textSlot(input, "heading", "heading", input.content.heading.trim(), { ...area, bottom: area.top + rectHeight(area) * 0.2 }, { verticalAlign: "bottom" });
    objects.push(h.object);
    top = h.object.y + h.object.height + GAP;
  }
  const text = textOf(input.content);
  if (text) {
    const words = textSlot(input, "text", "body", text, { ...area, top }, { emphasis: input.content.emphasis, verticalAlign: "middle", storyText: true });
    objects.push(words.object);
    notes.push(...overflowNote(words, "body", input));
    // The theme's ornament just above the words (the same mark as the opening and closing pages: one rhythm through the book).
    const mid = (top + area.bottom) / 2;
    const y = mid - Math.min(words.used, area.bottom - top) / 2 - 26;
    if (!input.content.heading?.trim() && y > area.top) objects.push(...ornament(input, markX(input, "body", area, 56), y, "text"));
  }
  return { page: { objects, background: { color: input.design.colors.paper }, editorial: editorial(family, input, objects, extra), inColor: true }, notes };
};

const artTextSpread: LayoutFamily = {
  id: "pb.art-text-spread",
  version: 1,
  category: "picture-book",
  letter: "E",
  label: "Illustration and text spread",
  description: "Two facing pages: one is the picture, edge to edge; the other holds the words on the paper.",
  pages: 2,
  needsArt: true,
  options: { artSide: ["left", "right"], artFit: ["cover", "contain"] },
  place(input) {
    const artSide = str(input.params?.artSide, "left") as "left" | "right";
    const textSide = artSide === "left" ? "right" : "left";
    const notes: LayoutNote[] = [];
    const z = zones(input, artSide);
    const fit = (input.params?.artFit as ArtFit) ?? "cover";
    const artObjects: PageObject[] = [];
    if (input.content.art) {
      const p = placeArt(input.content.art, z.canvas, fit, (input.newId ?? defaultId)("stamp"), { x: Number(input.params?.focusX ?? 0.5), y: Number(input.params?.focusY ?? 0.5) });
      artObjects.push(p.stamp);
      notes.push(...cropNote(p));
    } else notes.push(missingArtNote());
    const artPage: LaidOutPage = { objects: artObjects, editorial: editorial(artTextSpread, input, artObjects, { artSide, artFit: fit, part: "art" }), inColor: true, ...(fit === "contain" ? { background: { color: input.design.colors.paper } } : {}) };
    const t = textPage(input, artTextSpread, textSide, { artSide, artFit: fit, part: "text" });
    notes.push(...t.notes);
    // The two pages always face each other in the book's order: art first when it is on the left.
    return { pages: artSide === "left" ? [artPage, t.page] : [t.page, artPage], notes };
  },
};

const vignette: LayoutFamily = {
  id: "pb.vignette",
  version: 1,
  category: "picture-book",
  letter: "F",
  label: "Vignette",
  description: "A small picture with plenty of breathing room, the words set below it.",
  pages: 1,
  needsArt: true,
  options: {},
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    const W = rectWidth(z.safe);
    const H = rectHeight(z.safe);
    const artArea: Rect = { left: z.safe.left + W * 0.22, right: z.safe.right - W * 0.22, top: z.safe.top + H * 0.08, bottom: z.safe.top + H * 0.56 };
    let bottom = artArea.bottom;
    if (input.content.art) {
      // A dark theme's plate round the small picture too: its light ground gets the same quiet border as every other picture.
      const platePad = layoutOf(input.design).plate ? mountPad(input) : 0;
      const p = placeArt(input.content.art, inset(artArea, platePad), "contain", (input.newId ?? defaultId)("stamp"));
      if (platePad) objects.push(...mount(input, p.rect, platePad));
      objects.push(p.stamp);
      bottom = p.rect.bottom + platePad;
    } else notes.push(missingArtNote());
    const text = textOf(input.content);
    if (text) {
      const area: Rect = { left: z.text.left + W * 0.08, right: z.text.right - W * 0.08, top: bottom + GAP * 1.5, bottom: z.text.bottom - H * 0.04 };
      const words = textSlot(input, "text", "body", text, area, { emphasis: input.content.emphasis, verticalAlign: "top", storyText: true });
      objects.push(words.object);
      notes.push(...overflowNote(words, "body", input));
    }
    return { pages: [{ objects, background: { color: input.design.colors.paper }, editorial: editorial(vignette, input, objects), inColor: true }], notes };
  },
};

const panorama: LayoutFamily = {
  id: "pb.panorama",
  version: 1,
  category: "picture-book",
  letter: "G",
  label: "Full-width panorama",
  description: "A wide picture across the whole width of the page (no fold to cross), the words above or below it — or, as a choice, across two facing pages.",
  pages: 1,
  needsArt: true,
  options: { textPlace: ["bottom", "top"], span: ["page", "spread"] },
  place(input) {
    const notes: LayoutNote[] = [];
    const span = str(input.params?.span, "page");
    const art = input.content.art;
    if (span === "spread") {
      // Across two facing pages: the picture covers both (the left page shows its left half), words on one side.
      const zl = zones(input, "left");
      const trimW = input.space.width - 2 * input.space.bleed;
      const both: Rect = { left: 0, top: 0, right: 2 * trimW + 2 * input.space.bleed, bottom: input.space.height };
      const left: PageObject[] = [];
      const right: PageObject[] = [];
      if (art) {
        const p = placeArt(art, both, "cover", (input.newId ?? defaultId)("stamp"));
        left.push(p.stamp);
        right.push({ ...p.stamp, id: (input.newId ?? defaultId)("stamp"), x: p.stamp.x - trimW });
        notes.push(...cropNote(p));
      } else notes.push(missingArtNote());
      notes.push({ code: "spread.gutter", level: "warning", message: "Across two pages the fold runs through the middle of the picture — check by eye that no face, word or key object sits on it. In a digital PDF the two halves are separate pages." });
      const text = textOf(input.content);
      if (text) {
        const place = str(input.params?.textPlace, "bottom");
        const pad = 14;
        const need = neededHeight(input, "body", text, rectWidth(zl.text) - 2 * pad, input.content.emphasis);
        const h = Math.min(rectHeight(zl.text) * 0.34, need + 2 * pad);
        const band: Rect = place === "top" ? { ...zl.text, bottom: zl.text.top + h } : { ...zl.text, top: zl.text.bottom - h };
        left.push(shape(input, "panel", inset(band, -8), input.design.colors.panel));
        const words = textSlot(input, "text", "body", text, inset(band, pad), { emphasis: input.content.emphasis, verticalAlign: "middle", storyText: true });
        left.push(words.object);
        notes.push(...overflowNote(words, "body", input));
      }
      return { pages: [{ objects: left, editorial: editorial(panorama, input, left, { span, part: "left" }), inColor: true }, { objects: right, editorial: editorial(panorama, input, right, { span, part: "right" }), inColor: true }], notes };
    }
    const z = zones(input);
    const objects: PageObject[] = [];
    const place = str(input.params?.textPlace, "bottom");
    const text = textOf(input.content);
    const H = rectHeight(z.safe);
    const textNeed = text ? Math.min(H * 0.4, neededHeight(input, "body", text, rectWidth(z.text), input.content.emphasis)) : 0;
    // Edge to edge across the page (the bleed too), never cropped: the band's height follows the picture's shape.
    const bandH = art ? (rectWidth(z.canvas) * art.height) / art.width : H * 0.5;
    const room = H - textNeed - GAP;
    const h = Math.min(bandH, room);
    const top = place === "top" ? z.safe.bottom - h : z.safe.top + Math.max(0, (room - h) * 0.35);
    const artArea: Rect = { left: z.canvas.left, right: z.canvas.right, top, bottom: top + h };
    let artRect = artArea;
    if (art) {
      if (art.width / art.height < 1.25) notes.push({ code: "art.not_wide", level: "warning", message: `This picture is not wide (${art.width}×${art.height}); a panorama suits pictures about twice as wide as they are tall.` });
      const p = placeArt(art, artArea, "contain", (input.newId ?? defaultId)("stamp"));
      objects.push(p.stamp);
      artRect = p.rect;
    } else notes.push(missingArtNote());
    if (text) {
      const area: Rect = place === "top" ? { ...z.text, bottom: artRect.top - GAP } : { ...z.text, top: artRect.bottom + GAP };
      const words = textSlot(input, "text", "body", text, area, { emphasis: input.content.emphasis, verticalAlign: place === "top" ? "bottom" : "top", storyText: true });
      objects.push(words.object);
      notes.push(...overflowNote(words, "body", input));
    }
    return { pages: [{ objects, background: { color: input.design.colors.paper }, editorial: editorial(panorama, input, objects, { span, textPlace: place }), inColor: true }], notes };
  },
};

const textOnly: LayoutFamily = {
  id: "pb.text-only",
  version: 1,
  category: "picture-book",
  letter: "H",
  label: "Text-only page",
  description: "Words alone on the paper — for pacing, introductions and turning points. An optional heading.",
  pages: 1,
  needsArt: false,
  options: {},
  place(input) {
    const t = textPage(input, textOnly, undefined, {});
    return { pages: [t.page], notes: t.notes };
  },
};

// ---------------------------------------------------------------------------
// Digital front covers: real, editable text over separately stored art.

function coverText(input: LayoutInput, area: Rect, onColor: string | null, notes: LayoutNote[], align?: "left" | "center" | "right"): PageObject[] {
  const out: PageObject[] = [];
  const c = input.content;
  const title = placeholder(c.title, "Title", notes, "cover.title_missing", input);
  let top = area.top;
  const color = (role: TextStyleRole) => (onColor ? readableOn(onColor, input.design, input.design.styles[role].fontSize, input.design.styles[role].fontWeight) : undefined);
  if (c.series?.trim()) {
    const s = textSlot(input, "series", "caption", c.series.trim(), { ...area, bottom: top + 28 }, { verticalAlign: "middle", color: color("caption") });
    s.object.letterSpacing = 1.5;
    out.push(s.object);
    top += 34;
  }
  const titleH = rectHeight(area) * (c.subtitle?.trim() ? 0.64 : 0.86) - (top - area.top);
  const t = textSlot(input, "title", "title", title, { ...area, top, bottom: top + titleH }, { verticalAlign: "middle", color: color("title"), scale: layoutOf(input.design).coverTitleScale, align });
  out.push(t.object);
  notes.push(...overflowNote(t, "title", input));
  // The theme's small ornament just under the title's last line.
  const titleBottom = top + titleH / 2 + Math.min(titleH, t.used) / 2;
  const cx = markX(input, "title", area, 56, align);
  if (!c.subtitle?.trim() && titleBottom + 14 < area.bottom) out.push(...ornament(input, cx, titleBottom + 12, "title"));
  if (c.subtitle?.trim()) {
    const s = textSlot(input, "subtitle", "subtitle", c.subtitle.trim(), { ...area, top: top + titleH + 6 }, { verticalAlign: "top", color: color("subtitle"), align });
    out.push(s.object);
  }
  return out;
}

function authorLine(input: LayoutInput, area: Rect, onColor: string | null): PageObject[] {
  const a = input.content.author?.trim();
  if (!a) return [];
  const st = input.design.styles.subtitle;
  const color = onColor ? readableOn(onColor, input.design, st.fontSize, st.fontWeight) : undefined;
  return [textSlot(input, "author", "subtitle", a, area, { verticalAlign: "middle", color }).object];
}

const coverFullArt: LayoutFamily = {
  id: "cover.full-art",
  version: 1,
  category: "cover",
  label: "Cover: full artwork",
  description: "The cover picture edge to edge; the title on a soft fade or panel, the author's name on its own.",
  pages: 1,
  needsArt: true,
  options: { textPlace: ["top", "bottom"], artFit: ["cover", "contain"] },
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    const fit = (input.params?.artFit as ArtFit) ?? "cover";
    if (input.content.art) {
      const p = placeArt(input.content.art, z.canvas, fit, (input.newId ?? defaultId)("stamp"), { x: Number(input.params?.focusX ?? 0.5), y: Number(input.params?.focusY ?? 0.5) });
      objects.push(p.stamp);
      notes.push(...cropNote(p));
    } else notes.push(missingArtNote());
    const place = str(input.params?.textPlace, "top");
    const H = rectHeight(z.text);
    // Phase 4: the title band's height (titleShare 0.18–0.3 of the page), its side (titleAlign) and width (titleWidth
    // 0.55–1) — chosen by measuring where the cover picture is calm; absent: the full-width 30% band, centred, as before.
    const ts = Number(input.params?.titleShare);
    const share = Number.isFinite(ts) && ts > 0 ? Math.min(0.3, Math.max(0.18, ts)) : 0.3;
    const tw = Number(input.params?.titleWidth);
    const widthShare = Number.isFinite(tw) && tw > 0 ? Math.min(1, Math.max(0.55, tw)) : 1;
    const titleAlign = input.params?.titleAlign === "left" || input.params?.titleAlign === "right" ? input.params.titleAlign : undefined;
    const across: Pick<Rect, "left" | "right"> = titleAlign === "left" ? { left: z.text.left, right: z.text.left + rectWidth(z.text) * widthShare } : titleAlign === "right" ? { left: z.text.right - rectWidth(z.text) * widthShare, right: z.text.right } : { left: z.text.left, right: z.text.right };
    const titleBand: Rect = place === "top" ? { ...z.text, ...across, bottom: z.text.top + H * share } : { ...z.text, ...across, top: z.text.bottom - H * share };
    const useScrim = layoutOf(input.design).scrim;
    // On a fade, words are judged against the fade's strongest colour over a mid-tone picture; on a panel, against the panel.
    const panel = (useScrim ? blend(input.design.colors.panel.replace(/[\d.]+\)$/, "0.62)"), "#808080") : blend(input.design.colors.panel, "#ffffff")) ?? "#ffffff";
    if (useScrim) objects.push(...scrim(input, place === "top" ? { ...z.canvas, bottom: titleBand.bottom + H * 0.18 } : { ...z.canvas, top: titleBand.top - H * 0.18 }, place === "top"));
    else objects.push(shape(input, "panel", inset(titleBand, -10), input.design.colors.panel));
    objects.push(...coverText(input, inset(titleBand, 8), panel, notes, titleAlign));
    if (input.content.author?.trim()) {
      const authorBand: Rect = place === "top" ? { ...z.text, top: z.text.bottom - 44 } : { ...z.text, bottom: z.text.top + 44 };
      if (useScrim) objects.push(...scrim(input, place === "top" ? { ...z.canvas, top: authorBand.top - 40 } : { ...z.canvas, bottom: authorBand.bottom + 40 }, place !== "top"));
      else objects.push(shape(input, "author-panel", inset(authorBand, -6), input.design.colors.panel));
      objects.push(...authorLine(input, authorBand, panel));
    }
    return { pages: [{ objects, isCover: true, inColor: true, editorial: editorial(coverFullArt, input, objects, { textPlace: place, artFit: fit }) }], notes };
  },
};

const coverFramed: LayoutFamily = {
  id: "cover.framed",
  version: 1,
  category: "cover",
  label: "Cover: framed artwork",
  description: "The title on the paper above a framed picture, the author's name below — a classic hardcover look.",
  pages: 1,
  needsArt: true,
  options: {},
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    const H = rectHeight(z.text);
    const paper = input.design.colors.paper;
    const hasAuthor = Boolean(input.content.author?.trim());
    // The title's share of the height (0.18–0.3): a short title leaves the picture more room.
    const ts = Number(input.params?.titleShare);
    const titleShare = Number.isFinite(ts) && ts > 0 ? Math.min(0.3, Math.max(0.18, ts)) : 0.27;
    objects.push(...coverText(input, { ...z.text, bottom: z.text.top + H * titleShare }, paper, notes));
    // The picture takes the rest of the cover, on the theme's mount.
    const pad = mountPad(input);
    // A smaller title band (asked for) also tightens the author's line: the picture takes the room.
    const authorShare = titleShare < 0.27 ? 0.075 : 0.1;
    const artArea: Rect = { ...z.safe, top: z.text.top + H * (titleShare + 0.03), bottom: (hasAuthor ? z.text.bottom - H * authorShare : z.safe.bottom) - pad };
    if (input.content.art) {
      const p = placeArt(input.content.art, inset(artArea, pad), "contain", (input.newId ?? defaultId)("stamp"));
      objects.push(...mount(input, p.rect, pad));
      objects.push(p.stamp);
    } else notes.push(missingArtNote());
    objects.push(...authorLine(input, { ...z.text, top: z.text.bottom - H * (titleShare < 0.27 ? 0.065 : 0.08) }, paper));
    return { pages: [{ objects, isCover: true, inColor: true, background: { color: paper }, editorial: editorial(coverFramed, input, objects) }], notes };
  },
};

const coverBand: LayoutFamily = {
  id: "cover.band",
  version: 1,
  category: "cover",
  label: "Cover: title band",
  description: "The picture whole on top; a solid colour block across the foot of the cover holds the title, set flush left.",
  pages: 1,
  needsArt: true,
  options: {},
  place(input) {
    const z = zones(input);
    const notes: LayoutNote[] = [];
    const objects: PageObject[] = [];
    // The picture on top, whole; a solid colour block across the foot of the cover holds the title, set flush left.
    const bandColor = input.design.colors.accent[0] ?? input.design.colors.ink;
    const bandTop = z.trim.top + rectHeight(z.trim) * 0.66;
    objects.push(shape(input, "band", { ...z.canvas, top: bandTop }, bandColor));
    const hasAuthor = Boolean(input.content.author?.trim());
    objects.push(...coverText(input, { ...z.text, top: bandTop + 16, bottom: z.text.bottom - (hasAuthor ? 34 : 0) }, bandColor, notes, "left"));
    const artArea: Rect = { ...z.safe, bottom: bandTop - 18 };
    if (input.content.art) objects.push(placeArt(input.content.art, artArea, "contain", (input.newId ?? defaultId)("stamp")).stamp);
    else notes.push(missingArtNote());
    if (hasAuthor) {
      const st = input.design.styles.subtitle;
      objects.push(textSlot(input, "author", "subtitle", input.content.author!.trim(), { ...z.text, top: z.text.bottom - 30 }, { verticalAlign: "bottom", align: "left", color: readableOn(bandColor, input.design, st.fontSize, st.fontWeight) }).object);
    }
    return { pages: [{ objects, isCover: true, inColor: true, background: { color: input.design.colors.paper }, editorial: editorial(coverBand, input, objects) }], notes };
  },
};

// ---------------------------------------------------------------------------
// Front and back matter: editable fields; nothing is invented.

function matter(id: string, label: string, description: string, build: (input: LayoutInput, z: ReturnType<typeof zones>, notes: LayoutNote[]) => PageObject[]): LayoutFamily {
  const family: LayoutFamily = {
    id,
    version: 1,
    category: "matter",
    label,
    description,
    pages: 1,
    needsArt: false,
    options: {},
    place(input) {
      const z = zones(input);
      const notes: LayoutNote[] = [];
      const objects = build(input, z, notes);
      return { pages: [{ objects, background: { color: input.design.colors.paper }, editorial: editorial(family, input, objects), inColor: true }], notes };
    },
  };
  return family;
}

const H_ = (z: ReturnType<typeof zones>) => rectHeight(z.text);

const titlePage = matter("matter.title", "Title page", "The title, an optional subtitle and small picture, and the author's name — as you write them.", (input, z, notes) => {
  const H = H_(z);
  const hasArt = Boolean(input.content.art);
  // Without a picture the title sits at the page's optical centre (a little above the middle).
  const titleArea: Rect = hasArt ? { ...z.text, top: z.text.top + H * 0.06, bottom: z.text.top + H * 0.34 } : { ...z.text, top: z.text.top + H * 0.22, bottom: z.text.top + H * 0.5 };
  const out: PageObject[] = [...ornament(input, markX(input, "title", titleArea, 40), titleArea.top - 14, "top", 40), ...coverText(input, titleArea, input.design.colors.paper, notes)];
  if (hasArt) {
    const pad = mountPad(input);
    const p = placeArt(input.content.art!, { ...inset(z.safe, rectWidth(z.safe) * 0.2), top: z.text.top + H * 0.4, bottom: z.text.top + H * 0.84 }, "contain", (input.newId ?? defaultId)("stamp"));
    out.push(...mount(input, p.rect, pad), p.stamp);
  }
  out.push(...authorLine(input, { ...z.text, top: z.text.bottom - H * 0.1 }, input.design.colors.paper));
  return out;
});

const dedicationPage = matter("matter.dedication", "Dedication", "A short dedication, centred, with room around it.", (input, z, notes) => {
  const text = placeholder(input.content.text, "Dedication", notes, "matter.empty", input);
  const H = H_(z);
  const area: Rect = { ...inset(z.text, rectWidth(z.text) * 0.1), top: z.text.top + H * 0.28, bottom: z.text.top + H * 0.58 };
  // A touch larger than a subtitle: the dedication is the page's only words, read slowly.
  const t = textSlot(input, "text", "subtitle", text, area, { verticalAlign: "middle", italic: true, scale: 1.2 });
  const mid = (area.top + area.bottom) / 2;
  const half = Math.min(t.used, rectHeight(area)) / 2;
  const mx = markX(input, "subtitle", area, 36);
  return [...ornament(input, mx, mid - half - 22, "above", 36), t.object, ...ornament(input, mx, mid + half + 22, "below", 36)];
});

const copyrightPage = matter("matter.copyright", "Copyright and publication details", "Your own copyright and publication text, small, at the foot of the page. Nothing is filled in for you — no names, years, ISBNs or legal wording.", (input, z, notes) => {
  const text = placeholder(input.content.text, "Copyright and publication details", notes, "matter.empty", input);
  return [textSlot(input, "text", "caption", text, { ...z.text, top: z.text.bottom - H_(z) * 0.4 }, { verticalAlign: "bottom", align: "left" }).object];
});

const dedicationCopyrightPage = matter("matter.dedication-copyright", "Dedication and copyright", "For a short digital book: the dedication in the middle of the page and your own copyright text small at its foot. Nothing is filled in for you.", (input, z, notes) => {
  const out: PageObject[] = [];
  const H = H_(z);
  const ded = (input.content.text ?? "").trim();
  if (ded) {
    const area: Rect = { ...inset(z.text, rectWidth(z.text) * 0.1), top: z.text.top + H * 0.2, bottom: z.text.top + H * 0.5 };
    const t = textSlot(input, "text", "subtitle", ded, area, { verticalAlign: "middle", italic: true, scale: 1.2 });
    const mid = (area.top + area.bottom) / 2;
    const half = Math.min(t.used, rectHeight(area)) / 2;
    const mx = markX(input, "subtitle", area, 36);
    out.push(...ornament(input, mx, mid - half - 22, "above", 36), t.object, ...ornament(input, mx, mid + half + 22, "below", 36));
  }
  // The copyright lines are the person's own (content.subtitle here): never written for them.
  const rights = (input.content.subtitle ?? "").trim();
  if (rights) out.push(textSlot(input, "copyright", "caption", rights, { ...z.text, top: z.text.bottom - H * 0.3 }, { verticalAlign: "bottom", align: "left" }).object);
  if (!ded && !rights) notes.push({ code: "matter.empty", level: "warning", message: "Neither a dedication nor copyright text is written — the page is empty. Nothing is filled in for you." });
  return out;
});

const closingPage = matter("matter.closing", "Closing page", "The closing words (\"The End\" or your own), with an optional small picture.", (input, z, notes) => {
  const heading = placeholder(input.content.heading, "Closing words", notes, "matter.empty", input);
  const H = H_(z);
  if (!input.content.art) {
    // Words alone: at the optical centre, between two ornaments.
    const area: Rect = { ...z.text, top: z.text.top + H * 0.3, bottom: z.text.top + H * 0.52 };
    const t = textSlot(input, "heading", "title", heading, area, { verticalAlign: "middle" });
    const mid = (area.top + area.bottom) / 2;
    const half = Math.min(t.used, rectHeight(area)) / 2;
    const mx = markX(input, "title", area, 44);
    return [...ornament(input, mx, mid - half - 20, "above", 44), t.object, ...ornament(input, mx, mid + half + 20, "below", 44)];
  }
  // With a picture: a generous vignette, the closing words under it.
  const pad = mountPad(input);
  // artSize "small": a vignette above the closing words (a picture already in the book, shown again small).
  const small = input.params?.artSize === "small";
  const artBox: Rect = small ? { ...inset(z.safe, rectWidth(z.safe) * 0.29), top: z.safe.top + H * 0.16, bottom: z.safe.top + H * 0.54 } : { ...inset(z.safe, rectWidth(z.safe) * 0.13), top: z.safe.top + H * 0.08, bottom: z.safe.top + H * 0.68 };
  const p = placeArt(input.content.art, inset(artBox, small ? pad : 0), "contain", (input.newId ?? defaultId)("stamp"));
  const area: Rect = { ...z.text, top: p.rect.bottom + pad + 22, bottom: Math.min(z.text.bottom, p.rect.bottom + pad + 22 + H * 0.2) };
  const t = textSlot(input, "heading", "title", heading, area, { verticalAlign: "top" });
  return [...mount(input, p.rect, pad), p.stamp, t.object, ...ornament(input, markX(input, "title", area, 44), area.top + Math.min(t.used, rectHeight(area)) + 18, "below", 44)];
});

const aboutPage = matter("matter.about", "About the author", "A heading and your own words about the author.", (input, z, notes) => {
  const heading = placeholder(input.content.heading, "About the author", notes, "matter.empty", input);
  const text = placeholder(input.content.text, "A few words about the author", notes, "matter.empty", input);
  const h = textSlot(input, "heading", "heading", heading, { ...z.text, top: z.text.top + H_(z) * 0.1, bottom: z.text.top + H_(z) * 0.22 }, { verticalAlign: "bottom" });
  return [h.object, textSlot(input, "text", "body", text, { ...z.text, top: z.text.top + H_(z) * 0.26, bottom: z.text.bottom - H_(z) * 0.1 }, { verticalAlign: "top", align: "left" }).object];
});

const seriesPage = matter("matter.series", "More books in the series", "A heading and the titles you list, one per line.", (input, z, notes) => {
  const heading = placeholder(input.content.heading, "More books in the series", notes, "matter.empty", input);
  const text = placeholder(input.content.text, "Titles, one per line", notes, "matter.empty", input);
  const h = textSlot(input, "heading", "heading", heading, { ...z.text, top: z.text.top + H_(z) * 0.1, bottom: z.text.top + H_(z) * 0.22 }, { verticalAlign: "bottom" });
  return [h.object, textSlot(input, "text", "body", text, { ...z.text, top: z.text.top + H_(z) * 0.28 }, { verticalAlign: "top" }).object];
});

// ---------------------------------------------------------------------------
// Coloring pages: black outlines on white, generous margins, nothing decorative.

/** White margin around a coloring picture (0.6 in) — room for small hands and for binding; above the 0.5 in safe line. */
export const COLORING_MARGIN_PT = 43;

function coloring(id: string, label: string, description: string, titled: boolean): LayoutFamily {
  const family: LayoutFamily = {
    id,
    version: 1,
    category: "coloring",
    label,
    description,
    pages: 1,
    needsArt: true,
    options: {},
    place(input) {
      const z = pageZones(input.space, { safeMarginPt: COLORING_MARGIN_PT, textMarginPt: 0 });
      const notes: LayoutNote[] = [];
      const objects: PageObject[] = [];
      let area = z.safe;
      const title = (input.content.title ?? input.content.text ?? "").trim();
      if (titled && title) {
        const t = textSlot(input, "title", "heading", title, { ...z.safe, bottom: z.safe.top + 54 }, { verticalAlign: "middle", color: "#000000" });
        objects.push(t.object);
        area = { ...z.safe, top: z.safe.top + 54 + 12 };
      } else if (titled) notes.push({ code: "coloring.no_title", level: "info", message: "No title or instruction given — the page is laid out without one." });
      if (input.content.art) objects.push(placeArt(input.content.art, area, "contain", (input.newId ?? defaultId)("stamp")).stamp);
      else notes.push(missingArtNote());
      return { pages: [{ objects, background: { color: "#ffffff" }, editorial: editorial(family, input, objects), inColor: false }], notes };
    },
  };
  return family;
}

// ---------------------------------------------------------------------------

export const LAYOUT_FAMILIES: LayoutFamily[] = [
  fullArt,
  imageAbove,
  textAbove,
  framed,
  artTextSpread,
  vignette,
  panorama,
  textOnly,
  coverFullArt,
  coverFramed,
  coverBand,
  titlePage,
  dedicationPage,
  copyrightPage,
  dedicationCopyrightPage,
  closingPage,
  aboutPage,
  seriesPage,
  coloring("coloring.full", "Coloring page", "The outline picture as large as it fits inside wide white margins — nothing else on the page.", false),
  coloring("coloring.titled", "Coloring page with a title", "A short title or instruction in plain black letters above the outline picture, wide white margins.", true),
];

export function layoutFamily(id: string | undefined): LayoutFamily | undefined {
  return LAYOUT_FAMILIES.find((f) => f.id === id);
}

export function layoutsFor(category: LayoutCategory): LayoutFamily[] {
  return LAYOUT_FAMILIES.filter((f) => f.category === category);
}
