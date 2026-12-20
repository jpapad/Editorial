// Digital PDF (phase 3): real text, the pictures as their own files, vector shapes and fades.
//
// The earlier export (utils/pdfExport.ts, still used for print and printables) drew every page
// to one bitmap. Here a page is split, in its own stacking order, into what PDF can hold
// natively — words in their embedded fonts, pictures, rectangles, ellipses, colour and gradient
// fills — and what it can't (freehand drawing, paint, patterns, bent or hollow letters, SVG art,
// private pictures a viewer may not open): those parts are drawn by the editor's own canvas and
// placed as images, in their place in the stack. Nothing is drawn twice and no text is hidden.
//
// This file is pure — the plan of a page and the writing of the PDF from prepared parts — so it
// runs in tests as it does in the browser. utils/digitalPdfCapture.ts prepares the parts.

import type { BookPage, PageObject, ShapeData, StampData } from "@/types/editor";
import { objectBounds } from "@/utils/objectGeometry";
import { tokenId } from "@/utils/privateAssets";
import { subsetFromOutlines, variableInstance } from "@/utils/fontkitFixes";

export type DigitalProfile = "standard" | "high";

/** Pixels per inch for pictures (never enlarged: a picture smaller than this is kept at its own size) and for parts drawn as images. */
export const PROFILES: Record<DigitalProfile, { picturePpi: number; rasterPpi: number; jpegQuality: number; keepOriginals: boolean }> = {
  // Reading and sharing: pictures at 200 ppi at their shown size, photographs as JPEG.
  standard: { picturePpi: 200, rasterPpi: 200, jpegQuality: 0.84, keepOriginals: false },
  // Fidelity: the source picture as it is (up to 400 ppi at its shown size), parts drawn as images at 300 ppi.
  high: { picturePpi: 400, rasterPpi: 300, jpegQuality: 0.93, keepOriginals: true },
};

// ---------------------------------------------------------------- colours

export interface Rgba {
  rgb: [number, number, number];
  a: number;
}

const NAMED: Record<string, string> = { white: "#ffffff", black: "#000000", red: "#ff0000", blue: "#0000ff", green: "#008000", yellow: "#ffff00", orange: "#ffa500", gray: "#808080", grey: "#808080" };

/** A CSS colour as RGB + alpha; null for what this export doesn't read (it then draws that part as an image). */
export function parseColor(value: string | undefined | null): Rgba | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (v === "transparent" || v === "none") return { rgb: [0, 0, 0], a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(NAMED[v] ?? v);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return { rgb: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)], a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,?\s*([\d.]+)\s*,?\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (fn) {
    const a = fn[4] === undefined ? 1 : fn[4].endsWith("%") ? Number(fn[4].slice(0, -1)) / 100 : Number(fn[4]);
    return { rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])].map((n) => Math.max(0, Math.min(255, Math.round(n)))) as [number, number, number], a: Math.max(0, Math.min(1, a)) };
  }
  return null;
}

// ---------------------------------------------------------------- the plan of a page

/** What of a page is drawn by the editor's canvas into one image (a run of neighbours in the stack). */
export interface RasterParts {
  cover?: boolean;
  background?: boolean;
  pattern?: boolean;
  objects: string[];
  lines?: boolean;
  paint?: boolean;
}

type Box = { left: number; top: number; right: number; bottom: number };

export type PlanStep =
  | { kind: "coverFill"; color: string }
  | { kind: "background" }
  | { kind: "stamp"; obj: StampData }
  | { kind: "shape"; obj: ShapeData }
  | { kind: "text"; id: string }
  | { kind: "raster"; parts: RasterParts; box: { left: number; top: number; right: number; bottom: number } };

const VECTOR_IMAGE = /^(https?:|blob:|data:image\/(png|jpe?g|webp)[;,])/i;

/** A picture PDF holds as itself: an ordinary picture file the viewer may open (not a private stand-in, an SVG drawing or a filtered copy). */
export function stampIsVector(o: StampData): boolean {
  return !tokenId(o.src) && (o.filter ?? "none") === "none" && VECTOR_IMAGE.test(o.src);
}

/** A shape PDF draws exactly: a rectangle or ellipse with readable colours. */
export function shapeIsVector(o: ShapeData): boolean {
  if (o.shapeKind !== "rectangle" && o.shapeKind !== "circle") return false;
  if (o.gradient?.length && (o.shapeKind !== "rectangle" || o.gradient.some(([, c]) => !parseColor(c)))) return false;
  return Boolean(parseColor(o.fill) && parseColor(o.stroke ?? "transparent"));
}

/** The page's own background as PDF: a colour, a top-to-bottom gradient, a picture (not a private stand-in). */
export function backgroundIsVector(page: BookPage): boolean {
  const b = page.background;
  if (!b) return true;
  if (b.color && !parseColor(b.color)) return false;
  if (b.gradient && b.gradient.some((c) => !parseColor(c))) return false;
  if (b.image && (tokenId(b.image) || !VECTOR_IMAGE.test(b.image))) return false;
  return true;
}

/**
 * The page in stacking order, each part as PDF or as an image of the canvas. `textIsVector(id)` says
 * whether a text box can be set in embedded fonts (the browser decides: its font files and coverage).
 * A page with paint (multiplied over the ink) or an eraser stroke (which cuts into what lies under it)
 * is drawn whole as one image, exactly as the editor shows it.
 */
export function planPage(page: BookPage, size: { width: number; height: number }, textIsVector: (id: string) => boolean): PlanStep[] {
  const full = { left: 0, top: 0, right: size.width, bottom: size.height };
  const visible = page.objects.filter((o) => !o.hidden);
  const lines = page.lines ?? [];
  if (page.fillDataUrl || lines.some((l) => l.tool === "eraser")) {
    return [{ kind: "raster", parts: { cover: page.isCover, background: Boolean(page.background), pattern: Boolean(page.backgroundPatternId), objects: visible.map((o) => o.id), lines: lines.length > 0, paint: Boolean(page.fillDataUrl) }, box: full }];
  }
  const steps: PlanStep[] = [];
  const raster = (part: Partial<RasterParts>, box: Box) => {
    const last = steps[steps.length - 1];
    if (last?.kind === "raster") {
      last.parts = { ...last.parts, ...part, objects: [...last.parts.objects, ...(part.objects ?? [])] };
      last.box = { left: Math.min(last.box.left, box.left), top: Math.min(last.box.top, box.top), right: Math.max(last.box.right, box.right), bottom: Math.max(last.box.bottom, box.bottom) };
    } else steps.push({ kind: "raster", parts: { objects: [], ...part }, box: { ...box } });
  };
  if (page.isCover) steps.push({ kind: "coverFill", color: page.coverBackgroundColor ?? "#ffffff" });
  if (page.background) {
    if (backgroundIsVector(page)) steps.push({ kind: "background" });
    else raster({ background: true }, full);
  }
  if (page.backgroundPatternId) raster({ pattern: true }, full);
  for (const o of visible) {
    const vector = o.kind === "stamp" ? stampIsVector(o) : o.kind === "shape" ? shapeIsVector(o) : textIsVector(o.id);
    if (vector) steps.push(o.kind === "stamp" ? { kind: "stamp", obj: o } : o.kind === "shape" ? { kind: "shape", obj: o } : { kind: "text", id: o.id });
    else raster({ objects: [o.id] }, clip(pad(objectBounds(o), o), full));
  }
  if (lines.length) raster({ lines: true }, full);
  return steps;
}

function pad(b: { left: number; top: number; right: number; bottom: number }, o: PageObject) {
  // Strokes, outlines and shadows reach a little past the box.
  const p = 2 + (o.kind === "shape" ? o.strokeWidth : o.kind === "text" ? o.fontSize * 0.35 : 0);
  return { left: b.left - p, top: b.top - p, right: b.right + p, bottom: b.bottom + p };
}
const clip = (b: { left: number; top: number; right: number; bottom: number }, to: { left: number; top: number; right: number; bottom: number }) => ({ left: Math.max(b.left, to.left), top: Math.max(b.top, to.top), right: Math.min(b.right, to.right), bottom: Math.min(b.bottom, to.bottom) });

/** The pixels a picture needs at its shown size (never more than its own): [width, height]. */
export function neededPixels(region: { width: number; height: number }, shownPt: { width: number; height: number }, ppi: number): [number, number] {
  const k = Math.min(1, Math.max((Math.abs(shownPt.width) / 72) * ppi / region.width, (Math.abs(shownPt.height) / 72) * ppi / region.height));
  return [Math.max(1, Math.round(region.width * k)), Math.max(1, Math.round(region.height * k))];
}

/** One picture key per source and crop: a picture used on several pages (the cover and its scene) is stored once. */
export const pictureKey = (src: string, crop?: { x: number; y: number; width: number; height: number }) => (crop ? `${src}#${Math.round(crop.x)},${Math.round(crop.y)},${Math.round(crop.width)},${Math.round(crop.height)}` : src);

// ---------------------------------------------------------------- what is written

/** A 2D matrix, canvas order [a, b, c, d, e, f], page points, y down. */
export type Matrix = [number, number, number, number, number, number];

export const objectMatrix = (o: { x: number; y: number; rotation?: number; scaleX?: number; scaleY?: number }): Matrix => {
  const r = ((o.rotation ?? 0) * Math.PI) / 180;
  const sx = o.scaleX ?? 1, sy = o.scaleY ?? 1;
  return [Math.cos(r) * sx, Math.sin(r) * sx, -Math.sin(r) * sy, Math.cos(r) * sy, o.x, o.y];
};

export interface TextRun {
  text: string;
  /** Baseline start, in the run's own space (matrix m maps it to the page). */
  x: number;
  y: number;
  m: Matrix;
  font: string;
  size: number;
  color: Rgba;
  characterSpacing?: number;
  syntheticItalic?: boolean;
  syntheticBold?: boolean;
}

export type Paint = { color: Rgba } | { stops: [number, Rgba][]; from: [number, number]; to: [number, number] };

export type DrawOp =
  | { kind: "rect"; m: Matrix; w: number; h: number; ellipse?: boolean; fill?: Paint; stroke?: { color: Rgba; width: number } }
  | { kind: "image"; m: Matrix; w: number; h: number; image: string; opacity?: number }
  | { kind: "text"; runs: TextRun[] };

export interface DigitalPdfPage {
  width: number;
  height: number;
  ops: DrawOp[];
}

export interface DigitalPdfInput {
  pages: DigitalPdfPage[];
  /** Picture bytes (PNG or JPEG) by key. */
  images: Map<string, Uint8Array>;
  /** Font files (TrueType, OpenType, WOFF, WOFF2) by key. */
  fonts: Map<string, Uint8Array>;
  /** For a variable font file: the axis settings its key stands for (e.g. { wght: 800 }). */
  variations?: Map<string, Record<string, number>>;
  meta: { title?: string; author?: string; lang?: string };
}

/**
 * After doc.font(key). A key that stands for one weight of a variable file gets its own embedded font at that
 * weight: PDFKit opens the file at its default weight and shares one embedded font between every key whose
 * file has the same PostScript name (all weights of one variable file), so each weight is made here and kept
 * under its key, where PDFKit finds it again and embeds it at the end. The default-weight font PDFKit opened
 * is dropped unused. Every font then gets the subsetter that writes outlines (see fontkitFixes).
 */
function selectFontFile(doc: Pdf, key: string, bytes: Uint8Array | undefined, variation: Record<string, number> | undefined) {
  interface Embedded { font: unknown; name?: string; pwSource?: unknown; constructor: new (doc: unknown, font: unknown, id: string) => Embedded }
  const d = doc as unknown as { _font?: Embedded; _fontFamilies: Record<string, Embedded>; _fontCount: number };
  const opened = d._font;
  if (!opened?.font) return;
  if (variation && bytes && !(opened.pwSource && d._fontFamilies[key] === opened)) {
    const source = opened.pwSource ?? opened.font;
    const own = new opened.constructor(doc, variableInstance(source, bytes, variation), `F${++d._fontCount}`);
    own.pwSource = source;
    d._fontFamilies[key] = own;
    if (!opened.pwSource) for (const [k, v] of Object.entries(d._fontFamilies)) if (v === opened) delete d._fontFamilies[k];
    d._font = own;
  }
  subsetFromOutlines(d._font!.font);
}

// The parts of PDFKit used here (its browser and Node builds share them).
interface Pdf {
  addPage(o: { size: [number, number]; margin: number }): Pdf;
  registerFont(name: string, src: Uint8Array): Pdf;
  font(name: string): Pdf;
  fontSize(n: number): Pdf;
  openImage(src: Uint8Array): unknown;
  image(src: unknown, x: number, y: number, o: { width: number; height: number }): Pdf;
  save(): Pdf;
  restore(): Pdf;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): Pdf;
  rect(x: number, y: number, w: number, h: number): Pdf;
  ellipse(x: number, y: number, rx: number, ry: number): Pdf;
  fill(color?: unknown): Pdf;
  fillAndStroke(fill?: unknown, stroke?: unknown): Pdf;
  stroke(color?: unknown): Pdf;
  fillColor(c: unknown, o?: number): Pdf;
  strokeColor(c: unknown, o?: number): Pdf;
  fillOpacity(o: number): Pdf;
  strokeOpacity(o: number): Pdf;
  opacity(o: number): Pdf;
  lineWidth(w: number): Pdf;
  linearGradient(x1: number, y1: number, x2: number, y2: number): { stop(at: number, color: unknown, opacity?: number): unknown };
  text(t: string, x: number, y: number, o: Record<string, unknown>): Pdf;
  on(ev: string, fn: (...a: never[]) => void): void;
  end(): void;
}
type PdfCtor = new (o: Record<string, unknown>) => Pdf;

/** Skia's synthetic italic: a quarter of the height leaned right. */
const ITALIC_SKEW = 0.25;

/** Writes the PDF. Resolves to its bytes. */
export function writeDigitalPdf(PDFDocument: PdfCtor, input: DigitalPdfInput): Promise<Uint8Array> {
  const first = input.pages[0];
  if (!first) return Promise.reject(new Error("No pages to export."));
  const info: Record<string, string> = {};
  if (input.meta.title?.trim()) info.Title = input.meta.title.trim();
  if (input.meta.author?.trim()) info.Author = input.meta.author.trim();
  const doc = new PDFDocument({ size: [first.width, first.height], margin: 0, autoFirstPage: false, info, ...(input.meta.lang ? { lang: input.meta.lang } : {}), displayTitle: Boolean(info.Title), compress: true });
  const chunks: Uint8Array[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on("data", (c: Uint8Array) => chunks.push(c));
    doc.on("end", () => {
      const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      resolve(out);
    });
    doc.on("error", reject);
  });
  for (const [name, bytes] of input.fonts) doc.registerFont(name, bytes);
  const opened = new Map<string, unknown>();
  const image = (key: string) => {
    let img = opened.get(key);
    if (!img) {
      const bytes = input.images.get(key);
      if (!bytes) throw new Error(`A picture is missing from the export (${key.slice(0, 40)}).`);
      img = doc.openImage(bytes);
      opened.set(key, img);
    }
    return img;
  };
  const rgb = (c: Rgba) => c.rgb;
  for (const page of input.pages) {
    doc.addPage({ size: [page.width, page.height], margin: 0 });
    for (const op of page.ops) {
      if (op.kind === "rect") {
        doc.save();
        doc.transform(...op.m);
        const path = () => (op.ellipse ? doc.ellipse(op.w / 2, op.h / 2, op.w / 2, op.h / 2) : doc.rect(0, 0, op.w, op.h));
        if (op.fill) {
          path();
          if ("stops" in op.fill) {
            const g = doc.linearGradient(op.fill.from[0], op.fill.from[1], op.fill.to[0], op.fill.to[1]);
            for (const [at, c] of op.fill.stops) g.stop(Math.max(0, Math.min(1, at)), rgb(c), c.a);
            doc.fill(g);
          } else if (op.fill.color.a > 0) {
            doc.fillColor(rgb(op.fill.color), op.fill.color.a).fill();
          }
        }
        if (op.stroke && op.stroke.width > 0 && op.stroke.color.a > 0) {
          path();
          doc.lineWidth(op.stroke.width).strokeColor(rgb(op.stroke.color), op.stroke.color.a).stroke();
        }
        doc.restore();
      } else if (op.kind === "image") {
        doc.save();
        doc.transform(...op.m);
        if (op.opacity !== undefined && op.opacity < 1) doc.opacity(op.opacity);
        doc.image(image(op.image), 0, 0, { width: op.w, height: op.h });
        doc.restore();
      } else {
        for (const r of op.runs) {
          if (!r.text) continue;
          doc.save();
          doc.transform(...r.m);
          if (r.syntheticItalic) doc.transform(1, 0, -ITALIC_SKEW, 1, ITALIC_SKEW * r.y, 0);
          doc.font(r.font).fontSize(r.size).fillColor(rgb(r.color), r.color.a);
          selectFontFile(doc, r.font, input.fonts.get(r.font), input.variations?.get(r.font));
          const opts: Record<string, unknown> = { lineBreak: false, baseline: "alphabetic", characterSpacing: r.characterSpacing ?? 0 };
          if (r.syntheticBold) {
            doc.lineWidth(r.size / 30).strokeColor(rgb(r.color), r.color.a);
            Object.assign(opts, { fill: true, stroke: true });
          }
          doc.text(r.text, r.x, r.y, opts);
          doc.restore();
        }
      }
    }
  }
  doc.end();
  return done;
}

/** The text a PDF's pages hold, for checks: the runs in order. */
export function pageText(page: DigitalPdfPage): string {
  return page.ops.flatMap((op) => (op.kind === "text" ? op.runs.map((r) => r.text) : [])).join("");
}
