// The browser half of the digital PDF (phase 3; the plan and the writing are utils/digitalPdf.ts).
//
// Words: each text box is drawn once more by the editor's own code into a recording context —
// every fillText with its position, transform, font, colour — so the PDF sets the same words
// at the same places the editor does, whatever drew them (editorial typesetting, coloured words,
// plain text). They are set in the very font files the editor used (the Google Fonts stylesheet,
// one file per script range); a box with a letter none of those files has — the browser then
// borrows a system face, which cannot be embedded — is drawn as an image instead, never hidden.
// Pictures: fetched once each from their own source (the owner's signed link for a private one —
// the link itself never enters the PDF), reduced only to the pixels their shown size needs,
// photographs as JPEG, line art and transparency as lossless PNG. Everything else is drawn by the
// stage itself, the rest of the page hidden, into transparent images at their place.

import Konva from "konva";
import { SceneCanvas } from "konva/lib/Canvas";
import { create as openFont, type Font } from "fontkit";
import { KID_FONTS_STYLESHEET } from "@/components/editor/kidFonts";
import { STAGE_NAMES } from "@/components/editor/CanvasEditor";
import type { BookPage, StampData } from "@/types/editor";
import { tokenId } from "@/utils/privateAssets";
import { variableInstance } from "@/utils/fontkitFixes";
import { chooseFace, fileFor, parseCanvasFont, parseFontFaces, type WebFontFace } from "@/utils/webFonts";
import { neededPixels, objectMatrix, parseColor, pictureKey, planPage, PROFILES, stampIsVector, writeDigitalPdf, type DigitalPdfPage, type DigitalProfile, type DrawOp, type Matrix, type PlanStep, type RasterParts, type TextRun } from "@/utils/digitalPdf";

export interface DigitalExportReport {
  pages: number;
  bytes: number;
  /** Pages whose words are all real text. */
  textPages: number;
  /** Text boxes drawn as images (a letter the book's fonts lack, bent or hollow letters, no web font). */
  textAsImage: number;
  /** Parts of pages drawn as images (drawing, paint, patterns, SVG art, private stand-ins). */
  rasterParts: number;
  fonts: string[];
  pictures: { key: string; width: number; height: number; bytes: number; format: "jpeg" | "png" }[];
}

export interface DigitalExportOptions {
  pages: BookPage[];
  size: { width: number; height: number };
  profile: DigitalProfile;
  meta: { title?: string; author?: string; lang?: string };
  /** Shows a page on the editor's stage and resolves once its pictures and fonts have loaded. */
  showPage: (page: BookPage) => Promise<Konva.Stage | null>;
  progress: (step: "pictures" | "page" | "writing", n: number, total: number) => void;
}

export class ExportError extends Error {
  constructor(
    message: string,
    readonly page?: number
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- fonts

class FontLibrary {
  private faces: Promise<WebFontFace[]> | null = null;
  private files = new Map<string, Promise<{ bytes: Uint8Array; font: Font } | null>>();
  readonly used = new Map<string, Uint8Array>();
  /** Keys that stand for one weight of a variable font file: the setting the PDF applies. */
  readonly variations = new Map<string, Record<string, number>>();
  private instances = new Map<string, Font>();

  /**
   * A font file in use at a CSS weight: its PDF key and the font to measure with. A variable file (Google
   * serves one file for several weights of a family) is taken at that weight, clamped to the face's range
   * and the file's axis, as the browser draws it; a static file is itself.
   */
  async use(face: WebFontFace, weight: number): Promise<{ key: string; font: Font } | null> {
    const loaded = await this.file(face);
    if (!loaded) return null;
    const axis = loaded.font.variationAxes?.wght;
    if (!axis) {
      const key = fontKey(face);
      this.used.set(key, loaded.bytes);
      return { key, font: loaded.font };
    }
    const w = Math.round(Math.min(axis.max, Math.max(axis.min, face.weight[0], Math.min(face.weight[1], weight))));
    const key = `${fontKey(face)}-w${w}`;
    let font = this.instances.get(key);
    if (!font) {
      font = variableInstance(loaded.font, loaded.bytes, { wght: w });
      this.instances.set(key, font);
    }
    this.used.set(key, loaded.bytes);
    this.variations.set(key, { wght: w });
    return { key, font };
  }

  allFaces(): Promise<WebFontFace[]> {
    this.faces ??= fetch(KID_FONTS_STYLESHEET)
      .then((r) => (r.ok ? r.text() : ""))
      .then(parseFontFaces)
      .catch(() => []);
    return this.faces;
  }

  file(face: WebFontFace) {
    let f = this.files.get(face.url);
    if (!f) {
      f = fetch(face.url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((buf) => {
          const bytes = new Uint8Array(buf);
          return { bytes, font: openFont(bytes) as Font };
        })
        .catch(() => null);
      this.files.set(face.url, f);
    }
    return f;
  }
}

/** A short stable name for a font file in the PDF (its subset gets PDFKit's own prefix). */
const fontKey = (face: WebFontFace) => `F${face.family.replace(/[^A-Za-z0-9]/g, "")}${face.style === "italic" ? "I" : ""}${face.weight[0]}-${hash(face.url)}`;
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------- words

interface Recorded {
  text: string;
  x: number;
  y: number;
  m: Matrix;
  font: string;
  baseline: CanvasTextBaseline;
  align: CanvasTextAlign;
  fill: unknown;
  alpha: number;
  letterSpacing: number;
}

/** Draws one node into a recording context: its text calls, in page points. "stroke": it strokes letters (hollow or tracing text). */
function recordText(node: Konva.Node, stageScale: number): Recorded[] | "stroke" {
  const canvas = new SceneCanvas({ width: 4, height: 4, pixelRatio: 1 });
  const kctx = canvas.getContext() as unknown as { _context: CanvasRenderingContext2D };
  const real = kctx._context;
  const calls: Recorded[] = [];
  let stroked = false;
  const proxy = new Proxy(real, {
    get(target, prop) {
      if (prop === "fillText")
        return (text: string, x: number, y: number) => {
          const t = target.getTransform();
          calls.push({ text: String(text), x, y, m: [t.a / stageScale, t.b / stageScale, t.c / stageScale, t.d / stageScale, t.e / stageScale, t.f / stageScale], font: target.font, baseline: target.textBaseline, align: target.textAlign, fill: target.fillStyle, alpha: target.globalAlpha, letterSpacing: parseFloat(String((target as unknown as { letterSpacing?: string }).letterSpacing ?? "0")) || 0 });
        };
      if (prop === "strokeText")
        return () => {
          stroked = true;
        };
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
  kctx._context = proxy;
  try {
    (node as unknown as { drawScene(c: SceneCanvas): void }).drawScene(canvas);
  } finally {
    kctx._context = real;
  }
  return stroked ? "stroke" : calls;
}

const measureCtx = () => {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) throw new ExportError("This browser can't measure text.");
  return c;
};

/** How far below a drawn line's y the alphabetic baseline sits (canvas "middle", "top"… → "alphabetic"). */
function baselineShift(ctx: CanvasRenderingContext2D, font: string, baseline: CanvasTextBaseline): number {
  if (baseline === "alphabetic") return 0;
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  const a = ctx.measureText("H").actualBoundingBoxAscent;
  ctx.textBaseline = baseline;
  const b = ctx.measureText("H").actualBoundingBoxAscent;
  return a - b;
}

/** The PDF runs of one text box, or null when it must be drawn as an image. */
async function textRuns(node: Konva.Node, stageScale: number, fonts: FontLibrary, ctx: CanvasRenderingContext2D): Promise<TextRun[] | null> {
  const calls = recordText(node, stageScale);
  if (calls === "stroke") return null;
  const faces = await fonts.allFaces();
  const runs: TextRun[] = [];
  // Where the previous call on a line ended: Konva sets justified (and some spaced) lines a word or a letter
  // at a time and leaves the spaces out — the gap is kept as a real, invisible space so readers copy words apart.
  let prev: { end: number; y: number; m: TextRun["m"] } | null = null;
  for (const call of calls) {
    const f = parseCanvasFont(call.font);
    const color = typeof call.fill === "string" ? parseColor(call.fill) : null;
    if (!f || !color) return null;
    const face = chooseFace(faces, f.families, f.weight, f.italic);
    if (!face) return null;
    // Split the call by font file (script range), each piece placed after the one before by the font's own advances.
    const pieces: { face: WebFontFace; text: string }[] = [];
    for (const ch of call.text) {
      const cp = ch.codePointAt(0)!;
      const file = fileFor(face.files, cp);
      const loaded = file ? await fonts.file(file) : null;
      if (!file || !loaded || !loaded.font.hasGlyphForCodePoint(cp)) return null;
      const last = pieces[pieces.length - 1];
      if (last && last.face === file) last.text += ch;
      else pieces.push({ face: file, text: ch });
    }
    let x = call.x;
    if (call.align === "center" || call.align === "right" || call.align === "end") {
      ctx.font = call.font;
      const w = ctx.measureText(call.text).width + call.letterSpacing * [...call.text].length;
      x -= call.align === "center" ? w / 2 : w;
    }
    const y = call.y + baselineShift(ctx, call.font, call.baseline);
    const color4 = { rgb: color.rgb, a: color.a * call.alpha };
    if (prev && prev.y === y && prev.m.every((v, i) => v === call.m[i]) && x - prev.end > f.size * 0.12 && !/^\s/.test(call.text) && !/\s$/.test(runs[runs.length - 1]?.text ?? " ")) {
      const spaceFile = fileFor(face.files, 0x20);
      const space = spaceFile ? await fonts.use(spaceFile, f.weight) : null;
      if (space?.font.hasGlyphForCodePoint(0x20)) runs.push({ text: " ", x: prev.end, y, m: call.m, font: space.key, size: f.size, color: color4 });
    }
    for (const piece of pieces) {
      const used = await fonts.use(piece.face, f.weight);
      if (!used) return null;
      const { key, font } = used;
      runs.push({ text: piece.text, x, y, m: call.m, font: key, size: f.size, color: color4, characterSpacing: call.letterSpacing || undefined, syntheticItalic: face.syntheticItalic || undefined, syntheticBold: face.syntheticBold || undefined });
      x += (font.layout(piece.text).advanceWidth / font.unitsPerEm) * f.size + call.letterSpacing * [...piece.text].length;
    }
    prev = { end: x, y, m: call.m };
  }
  return runs;
}

// ---------------------------------------------------------------- pictures

interface PictureUse {
  src: string;
  crop?: StampData["crop"];
  /** Largest shown size, points (or a function of the picture's own size, for a page background that covers the page). */
  shown: { width: number; height: number };
  coverPage?: { width: number; height: number };
}

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
/** 8-bit, not interlaced: a PNG PDFKit embeds as it is. */
const simplePng = (b: Uint8Array) => isPng(b) && b[24] === 8 && b[28] === 0;

/** Pixels that are almost all neutral and mostly near-white or near-black: line art, kept lossless. */
function looksLikeLineArt(data: Uint8ClampedArray): { lineArt: boolean; alpha: boolean } {
  let neutral = 0, mid = 0, n = 0, alpha = false;
  const step = Math.max(4, Math.floor(data.length / 4 / 40000) * 4);
  for (let i = 0; i < data.length; i += step) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (data[i + 3] < 250) alpha = true;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 18) {
      neutral++;
      if (r > 70 && r < 190) mid++;
    }
    n++;
  }
  return { lineArt: neutral / n > 0.985 && mid / n < 0.12, alpha };
}

function canvasBytes(c: HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new ExportError("A picture could not be compressed."))),
      type,
      quality
    )
  );
}

interface Prepared {
  bytes: Uint8Array;
  width: number;
  height: number;
  format: "jpeg" | "png";
  natural: { width: number; height: number };
}

async function preparePicture(use: PictureUse, profile: DigitalProfile): Promise<Prepared> {
  const res = await fetch(use.src);
  if (!res.ok) throw new ExportError(`A picture could not be loaded (${res.status}).`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  const natural = { width: bitmap.width, height: bitmap.height };
  const region = use.crop ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  const shown = use.coverPage ? coverSize(bitmap, use.coverPage) : use.shown;
  const [w, h] = neededPixels(region, shown, PROFILES[profile].picturePpi);
  const whole = !use.crop && w === bitmap.width && h === bitmap.height;
  // Fidelity keeps the file itself; reading keeps a JPEG as it is (it is already compressed).
  if (whole && ((PROFILES[profile].keepOriginals && (isJpeg(bytes) || simplePng(bytes))) || isJpeg(bytes))) {
    bitmap.close();
    return { bytes, width: w, height: h, format: isJpeg(bytes) ? "jpeg" : "png", natural };
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, w, h);
  bitmap.close();
  const kind = looksLikeLineArt(ctx.getImageData(0, 0, w, h).data);
  if (kind.alpha || kind.lineArt) return { bytes: await canvasBytes(c, "image/png"), width: w, height: h, format: "png", natural };
  return { bytes: await canvasBytes(c, "image/jpeg", PROFILES[profile].jpegQuality), width: w, height: h, format: "jpeg", natural };
}

/** A page background picture covers the page (as the editor draws it): its shown size. */
const coverSize = (img: { width: number; height: number }, page: { width: number; height: number }) => {
  const k = Math.max(page.width / img.width, page.height / img.height);
  return { width: img.width * k, height: img.height * k };
};

// ---------------------------------------------------------------- parts drawn by the stage

/** The stage drawing only `parts`, cropped to `box` (page points), as an image. */
async function captureParts(stage: Konva.Stage, parts: RasterParts, box: { left: number; top: number; right: number; bottom: number }, profile: DigitalProfile, opaque: boolean): Promise<{ bytes: Uint8Array; width: number; height: number; format: "jpeg" | "png" }> {
  const keep = new Set(parts.objects);
  const changed: { node: Konva.Node; was: boolean }[] = [];
  const set = (node: Konva.Node, show: boolean) => {
    if (node.visible() !== show) {
      changed.push({ node, was: node.visible() });
      node.visible(show);
    }
  };
  for (const layer of stage.getLayers()) {
    const name = layer.name();
    if (name === STAGE_NAMES.cover) set(layer, Boolean(parts.cover));
    else if (name === STAGE_NAMES.background) set(layer, Boolean(parts.background));
    else if (name === STAGE_NAMES.pattern) set(layer, Boolean(parts.pattern));
    else if (name === STAGE_NAMES.ink) {
      for (const child of layer.getChildren()) {
        const n = child.name();
        if (n === STAGE_NAMES.paint) set(child, Boolean(parts.paint));
        else if (n === STAGE_NAMES.line) set(child, Boolean(parts.lines));
        else if (child.id() && keep.has(child.id())) set(child, true);
        else set(child, false);
      }
    } else set(layer, false);
  }
  try {
    const s = stage.scaleX();
    const w = box.right - box.left, h = box.bottom - box.top;
    const ratio = PROFILES[profile].rasterPpi / 72 / s;
    const canvas = stage.toCanvas({ x: box.left * s, y: box.top * s, width: w * s, height: h * s, pixelRatio: ratio });
    const ctx = canvas.getContext("2d")!;
    const kind = looksLikeLineArt(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    const png = !opaque || kind.alpha || kind.lineArt;
    return { bytes: await canvasBytes(canvas, png ? "image/png" : "image/jpeg", PROFILES[profile].jpegQuality), width: canvas.width, height: canvas.height, format: png ? "png" : "jpeg" };
  } finally {
    for (const c of changed.reverse()) c.node.visible(c.was);
  }
}

// ---------------------------------------------------------------- the book

const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

/** Exports the book as a digital PDF. Resolves to its bytes and what went into it. */
export async function exportDigitalPdf(opts: DigitalExportOptions): Promise<{ bytes: Uint8Array; report: DigitalExportReport }> {
  const { size, profile } = opts;
  const fonts = new FontLibrary();
  void fonts.allFaces();
  const measure = measureCtx();

  // 1. Every picture once, at the largest size it is shown.
  const uses = new Map<string, PictureUse>();
  const want = (key: string, use: PictureUse) => {
    const had = uses.get(key);
    if (!had) uses.set(key, use);
    else had.shown = { width: Math.max(had.shown.width, use.shown.width), height: Math.max(had.shown.height, use.shown.height) };
  };
  for (const page of opts.pages) {
    const b = page.background;
    if (b?.image && !tokenId(b.image)) want(pictureKey(b.image), { src: b.image, shown: size, coverPage: size });
    for (const o of page.objects) if (o.kind === "stamp" && !o.hidden && stampIsVector(o)) want(pictureKey(o.src, o.crop), { src: o.src, crop: o.crop, shown: { width: Math.abs(o.width * o.scaleX), height: Math.abs(o.height * o.scaleY) } });
  }
  const images = new Map<string, Uint8Array>();
  const naturals = new Map<string, { width: number; height: number }>();
  const pictures: DigitalExportReport["pictures"] = [];
  let i = 0;
  for (const [key, use] of uses) {
    opts.progress("pictures", ++i, uses.size);
    const p = await preparePicture(use, profile).catch((e: unknown) => {
      throw e instanceof ExportError ? e : new ExportError("A picture could not be loaded. Check your connection and try again.");
    });
    images.set(key, p.bytes);
    naturals.set(key, p.natural);
    pictures.push({ key: key.replace(/[?#].*$/, "").split("/").pop() ?? "", width: p.width, height: p.height, bytes: p.bytes.length, format: p.format });
  }

  // 2. Each page: its words recorded, its plan, the parts the stage must draw.
  const out: DigitalPdfPage[] = [];
  let textPages = 0, textAsImage = 0, rasterParts = 0;
  for (const [n, page] of opts.pages.entries()) {
    opts.progress("page", n + 1, opts.pages.length);
    const stage = await opts.showPage(page);
    if (!stage) throw new ExportError("The page could not be drawn.", n + 1);
    const s = stage.scaleX();
    const runs = new Map<string, TextRun[]>();
    let pageText = 0;
    for (const o of page.objects) {
      if (o.kind !== "text" || o.hidden || !o.text.trim()) continue;
      const node = stage.findOne((x: Konva.Node) => x.id() === o.id);
      const r = node ? await textRuns(node, s, fonts, measure) : null;
      if (r) {
        runs.set(o.id, r);
        pageText++;
      } else textAsImage++;
    }
    if (pageText && pageText === page.objects.filter((o) => o.kind === "text" && !o.hidden && o.text.trim()).length) textPages++;
    const plan = planPage(page, size, (id) => runs.has(id));
    const ops: DrawOp[] = [];
    for (const [k, step] of plan.entries()) ops.push(...(await drawStep(step, k, n, page)));
    out.push({ width: size.width, height: size.height, ops });

    async function drawStep(step: PlanStep, k: number, pageIndex: number, pg: BookPage): Promise<DrawOp[]> {
      const full = (fill: Extract<DrawOp, { kind: "rect" }>["fill"]): DrawOp => ({ kind: "rect", m: translate(0, 0), w: size.width, h: size.height, fill });
      if (step.kind === "coverFill") return [full({ color: parseColor(step.color) ?? { rgb: [255, 255, 255], a: 1 } })];
      if (step.kind === "background") {
        const b = pg.background!;
        const ops2: DrawOp[] = [];
        if (b.color) ops2.push(full({ color: parseColor(b.color)! }));
        if (b.gradient) ops2.push(full({ stops: [[0, parseColor(b.gradient[0])!], [1, parseColor(b.gradient[1])!]], from: [0, 0], to: [0, size.height] }));
        if (b.image) {
          const k2 = pictureKey(b.image);
          const c = coverSize(naturals.get(k2) ?? size, size);
          ops2.push({ kind: "image", m: translate((size.width - c.width) / 2, (size.height - c.height) / 2), w: c.width, h: c.height, image: k2, opacity: b.imageOpacity ?? 1 });
        }
        return ops2;
      }
      if (step.kind === "stamp") return [{ kind: "image", m: objectMatrix(step.obj), w: step.obj.width, h: step.obj.height, image: pictureKey(step.obj.src, step.obj.crop) }];
      if (step.kind === "shape") {
        const o = step.obj;
        const fill: Extract<DrawOp, { kind: "rect" }>["fill"] = o.gradient?.length ? { stops: o.gradient.map(([at, c]) => [at, parseColor(c)!]), from: [0, 0], to: [0, o.height] } : { color: parseColor(o.fill)! };
        return [{ kind: "rect", m: objectMatrix(o), w: o.width, h: o.height, ellipse: o.shapeKind === "circle", fill, ...(o.strokeWidth > 0 ? { stroke: { color: parseColor(o.stroke)!, width: o.strokeWidth } } : {}) }];
      }
      if (step.kind === "text") return [{ kind: "text", runs: runs.get(step.id)! }];
      rasterParts++;
      const box = { left: Math.floor(step.box.left), top: Math.floor(step.box.top), right: Math.ceil(step.box.right), bottom: Math.ceil(step.box.bottom) };
      if (box.right - box.left < 1 || box.bottom - box.top < 1) return [];
      const opaque = Boolean(step.parts.cover || step.parts.background) && k === 0;
      const shot = await captureParts(stage!, step.parts, box, profile, opaque);
      const key = `raster:${pageIndex}:${k}`;
      images.set(key, shot.bytes);
      return [{ kind: "image", m: translate(box.left, box.top), w: box.right - box.left, h: box.bottom - box.top, image: key }];
    }
  }

  // 3. The file.
  opts.progress("writing", 1, 1);
  const [pdfkit, helvetica] = await Promise.all([import("pdfkit"), import("pdfkit/standard-fonts/Helvetica")]);
  // PDFKit opens Helvetica as its starting font; the browser build has no file system to read it from. No text is set in it.
  (pdfkit as unknown as { registerStdFonts(...fonts: unknown[]): void }).registerStdFonts(helvetica.default);
  const bytes = await writeDigitalPdf(pdfkit.default as never, { pages: out, images, fonts: fonts.used, variations: fonts.variations, meta: opts.meta });
  return { bytes, report: { pages: out.length, bytes: bytes.length, textPages, textAsImage, rasterParts, fonts: [...fonts.used.keys()], pictures } };
}

/** Saves bytes as a download (the link stays valid long enough for every browser to start it). */
export function downloadPdf(bytes: Uint8Array, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
