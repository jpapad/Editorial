/**
 * Fixes for fontkit 2.0.4 (PDFKit's font engine) with the files browsers receive from Google Fonts.
 *
 * 1. variableInstance / woff2ToTtf — one weight of a variable font. Google serves one variable file for
 *    several weights of a family (Alegreya 500 and 800, Literata 500 and 700). fontkit applies variations
 *    only to TrueType: its getVariation can't reopen a WOFF2 file, and its WOFF2 glyph decoder never applies
 *    them. A variable WOFF2 is therefore rebuilt as the TrueType file it was made from (every table as it
 *    is, glyf and loca written back from the decoded points), and the weight is taken from that.
 *
 * 2. subsetFromOutlines — subsetting a WOFF2 font, or one weight of a variable font, into a PDF.
 *
 * Its subsetter copies each glyph's raw bytes out of the font's `glyf` table. WOFF2 files (every Google
 * Fonts file a browser receives) store that table transformed, so those bytes are not glyph data: a
 * compound glyph (an accented letter such as ά, έ, é) throws "Offset is outside the bounds of the
 * DataView", and a simple one would be copied wrong. A variable font's chosen weight takes fontkit's own
 * re-encoding path, which fails the same way. For such fonts each glyph is written again from its
 * outline instead (fontkit's own outline encoder can't be used: in 2.0.4 it fails against its restructure
 * version). Hinting instructions are left out (a PDF reader scales outlines; it does not need them).
 * Other fonts keep fontkit's own path.
 */

interface Glyph {
  path: { commands: { command: string; args: number[] }[] };
  advanceWidth: number;
  _decode(): unknown;
  _getMetrics(): { leftBearing: number };
}
interface FontkitFont {
  _variationProcessor?: unknown;
  directory?: { tables?: { glyf?: { transformed?: boolean } } };
  getGlyph(id: number): Glyph;
  createSubset(): object;
}
interface Subset {
  font: FontkitFont;
  glyf: Uint8Array[];
  offset: number;
  loca: { version: number; offsets: number[] };
  hmtx: { metrics: { advance: number; bearing: number }[] };
}
type AddGlyph = (this: Subset, gid: number) => number;

type Axis = { axisTag: string; minValue: number; maxValue: number; defaultValue: number };
interface OpenFont {
  type?: string;
  fvar?: { axis: Axis[] };
  stream: object;
  constructor: new (stream: unknown, coords?: number[] | null) => OpenFont;
}

/**
 * `font` (opened from `bytes`) at the given axis settings (e.g. { wght: 800 }), as a new TrueType font;
 * values are clamped to each axis, unset axes keep their default. The font itself if it has no axes, or if
 * it is a WOFF2 that can't be rebuilt (then the file's default weight is what can be set).
 */
export function variableInstance<F>(font: F, bytes: Uint8Array, settings: Record<string, number>): F {
  const f = font as unknown as OpenFont;
  if (!f.fvar?.axis?.length) return font;
  const coords = f.fvar.axis.map((a) => {
    const tag = a.axisTag.trim();
    return tag in settings ? Math.max(a.minValue, Math.min(a.maxValue, settings[tag])) : a.defaultValue;
  });
  const Stream = f.stream.constructor as new (b: Uint8Array) => unknown;
  if (f.type !== "WOFF2") return new f.constructor(new Stream(bytes), coords) as unknown as F;
  const ttf = woff2ToTtf(font);
  if (!ttf) return font;
  // fontkit's TrueType class is the one its WOFF2 class extends.
  const TrueType = Object.getPrototypeOf(f.constructor) as OpenFont["constructor"];
  return new TrueType(new Stream(ttf), coords) as unknown as F;
}

interface Woff2Glyph {
  numberOfContours: number;
  points?: { x: number; y: number; onCurve: boolean; endContour: boolean }[];
  components?: { glyphID: number; dx: number; dy: number; scaleX: number; scaleY: number; scale01: number; scale10: number }[];
}
interface Woff2Font {
  type?: string;
  directory: { tables: Record<string, { tag: string; offset: number; length: number; transformed?: boolean }> };
  stream: { buffer: Uint8Array };
  numGlyphs: number;
  _decompress(): void;
  _transformGlyfTable(): void;
  _transformedGlyphs?: Woff2Glyph[];
  getGlyph(id: number): { path: { cbox: { minX: number; minY: number; maxX: number; maxY: number } } };
}

/**
 * The TrueType file a WOFF2 font (opened by fontkit) holds: each table's bytes as they are, glyf and loca
 * written back from fontkit's decoded glyphs (points in their order, so a variable font's deltas still fit;
 * composite glyphs as their parts), loca in long form. Hinting instructions are left out. Null when the file
 * isn't a WOFF2 with glyf outlines, or uses a transform fontkit doesn't decode (hmtx).
 */
export function woff2ToTtf(font: unknown): Uint8Array | null {
  const f = font as Woff2Font;
  const tables = f?.directory?.tables;
  if (f?.type !== "WOFF2" || !tables?.glyf || !tables.loca || !tables.head) return null;
  if (Object.values(tables).some((t) => t.transformed && t.tag !== "glyf" && t.tag !== "loca")) return null;
  f._decompress();
  if (!f._transformedGlyphs) f._transformGlyfTable();
  const glyphs = f._transformedGlyphs ?? [];
  const raw = (tag: string) => {
    const t = tables[tag];
    return f.stream.buffer.slice(t.offset, t.offset + t.length);
  };

  const glyf: Uint8Array[] = [];
  const offsets = [0];
  for (let id = 0; id < glyphs.length; id++) {
    const g = glyphs[id];
    const bytes = g ? encodeGlyph(g, () => f.getGlyph(id).path.cbox) : new Uint8Array(0);
    glyf.push(bytes);
    offsets.push(offsets[offsets.length - 1] + bytes.length);
  }
  const loca = new Uint8Array(offsets.length * 4);
  offsets.forEach((o, i) => new DataView(loca.buffer).setUint32(i * 4, o));
  const head = raw("head");
  new DataView(head.buffer, head.byteOffset).setInt16(50, 1); // indexToLocFormat: long

  const out = new Map<string, Uint8Array>();
  for (const tag of Object.keys(tables).sort()) {
    if (tag === "DSIG") continue; // a signature of the original bytes no longer holds
    out.set(tag, tag === "glyf" ? concat(glyf) : tag === "loca" ? loca : tag === "head" ? head : raw(tag));
  }
  return sfnt(out);
}

function encodeGlyph(g: Woff2Glyph, cbox: () => { minX: number; minY: number; maxX: number; maxY: number }): Uint8Array {
  if (g.numberOfContours > 0 && g.points?.length) {
    const pts = g.points;
    const ends = pts.flatMap((p, i) => (p.endContour ? [i] : []));
    const size = 10 + 2 * ends.length + 2 + pts.length * 5;
    const out = new Uint8Array(size + ((4 - (size % 4)) % 4));
    const v = new DataView(out.buffer);
    let o = 0;
    const i16 = (n: number) => { v.setInt16(o, Math.round(n)); o += 2; };
    i16(ends.length);
    i16(Math.min(...pts.map((p) => p.x))); i16(Math.min(...pts.map((p) => p.y)));
    i16(Math.max(...pts.map((p) => p.x))); i16(Math.max(...pts.map((p) => p.y)));
    for (const e of ends) { v.setUint16(o, e); o += 2; }
    v.setUint16(o, 0); o += 2;
    for (const p of pts) out[o++] = p.onCurve ? 1 : 0;
    let last = 0;
    for (const p of pts) { i16(p.x - last); last = Math.round(p.x); }
    last = 0;
    for (const p of pts) { i16(p.y - last); last = Math.round(p.y); }
    return out;
  }
  if (g.numberOfContours < 0 && g.components?.length) {
    const parts = g.components;
    const scaled = (c: (typeof parts)[number]) => c.scaleX !== 1 || c.scaleY !== 1 || c.scale01 !== 0 || c.scale10 !== 0;
    const size = 10 + parts.reduce((n, c) => n + 8 + (scaled(c) ? 8 : 0), 0);
    const out = new Uint8Array(size + ((4 - (size % 4)) % 4));
    const v = new DataView(out.buffer);
    let o = 0;
    const box = cbox();
    for (const n of [-1, box.minX, box.minY, box.maxX, box.maxY]) { v.setInt16(o, Math.round(n)); o += 2; }
    const f2dot14 = (n: number) => { v.setInt16(o, Math.round(n * 16384)); o += 2; };
    parts.forEach((c, i) => {
      // ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES, MORE_COMPONENTS but on the last, WE_HAVE_A_TWO_BY_TWO when scaled
      const flags = 0x0001 | 0x0002 | (i < parts.length - 1 ? 0x0020 : 0) | (scaled(c) ? 0x0080 : 0);
      v.setUint16(o, flags); o += 2;
      v.setUint16(o, c.glyphID); o += 2;
      v.setInt16(o, Math.round(c.dx)); o += 2;
      v.setInt16(o, Math.round(c.dy)); o += 2;
      if (scaled(c)) { f2dot14(c.scaleX); f2dot14(c.scale01); f2dot14(c.scale10); f2dot14(c.scaleY); }
    });
    return out;
  }
  return new Uint8Array(0);
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** An sfnt (TrueType) file from its tables: directory, checksums, 4-byte alignment. */
function sfnt(tables: Map<string, Uint8Array>): Uint8Array {
  const n = tables.size;
  const pow = 2 ** Math.floor(Math.log2(n));
  const padded = (b: Uint8Array) => b.length + ((4 - (b.length % 4)) % 4);
  let size = 12 + 16 * n;
  for (const b of tables.values()) size += padded(b);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000);
  v.setUint16(4, n); v.setUint16(6, pow * 16); v.setUint16(8, Math.log2(pow)); v.setUint16(10, n * 16 - pow * 16);
  let dir = 12;
  let at = 12 + 16 * n;
  for (const [tag, b] of tables) {
    let sum = 0;
    const p = new Uint8Array(padded(b));
    p.set(b);
    const pv = new DataView(p.buffer);
    for (let i = 0; i < p.length; i += 4) sum = (sum + pv.getUint32(i)) >>> 0;
    for (let i = 0; i < 4; i++) out[dir + i] = tag.charCodeAt(i) || 0x20;
    v.setUint32(dir + 4, sum); v.setUint32(dir + 8, at); v.setUint32(dir + 12, b.length);
    out.set(p, at);
    dir += 16;
    at += p.length;
  }
  return out;
}

const PATCHED = Symbol.for("pagewright.outline-subset");
const needsOutlines = (f: FontkitFont) => Boolean(f.directory?.tables?.glyf?.transformed || f._variationProcessor);

/** Patches the subsetter class of `font`'s fontkit copy (once per copy). Safe to call for every font. */
export function subsetFromOutlines(font: unknown): void {
  const f = font as FontkitFont | null;
  if (!f || typeof f.createSubset !== "function" || !needsOutlines(f)) return;
  const proto = Object.getPrototypeOf(f.createSubset()) as { _addGlyph?: AddGlyph; [PATCHED]?: true };
  if (proto[PATCHED] || typeof proto._addGlyph !== "function") return;
  const original = proto._addGlyph;
  proto._addGlyph = function (this: Subset, gid: number) {
    if (!needsOutlines(this.font)) return original.call(this, gid);
    const glyph = this.font.getGlyph(gid);
    const outline = glyph._decode() ? encodeOutline(glyph.path.commands) : new Uint8Array(0);
    // Long offsets: the re-encoded glyphs need not fit the short (16-bit) form the source font used.
    this.loca.version = 1;
    this.glyf.push(outline);
    this.loca.offsets.push(this.offset);
    this.hmtx.metrics.push({ advance: glyph.advanceWidth, bearing: glyph._getMetrics().leftBearing });
    this.offset += outline.length;
    return this.glyf.length - 1;
  };
  proto[PATCHED] = true;
}

/**
 * A TrueType simple glyph from an outline of moveTo / lineTo / quadraticCurveTo / closePath commands (what
 * fontkit gives for a TrueType glyph, compound ones flattened): header, contour ends, no instructions,
 * one flag per point (on-curve or not) and 16-bit coordinate deltas. Empty for an empty outline (a space).
 */
export function encodeOutline(commands: { command: string; args: number[] }[]): Uint8Array {
  const contours: { x: number; y: number; on: boolean }[][] = [];
  let cur: { x: number; y: number; on: boolean }[] | null = null;
  const close = () => {
    if (cur && cur.length > 1) {
      const a = cur[0], b = cur[cur.length - 1];
      if (b.on && a.x === b.x && a.y === b.y) cur.pop(); // the closing point repeats the start
    }
    if (cur && cur.length) contours.push(cur);
    cur = null;
  };
  for (const { command, args } of commands) {
    const pt = (i: number, on: boolean) => ({ x: Math.round(args[i]), y: Math.round(args[i + 1]), on });
    if (command === "moveTo") {
      close();
      cur = [pt(0, true)];
    } else if (command === "lineTo") (cur ??= []).push(pt(0, true));
    else if (command === "quadraticCurveTo") (cur ??= []).push(pt(0, false), pt(2, true));
    else if (command === "closePath") close();
  }
  close();
  const points = contours.flat();
  if (!points.length) return new Uint8Array(0);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const size = 10 + 2 * contours.length + 2 + points.length * 5;
  const out = new Uint8Array(size + ((4 - (size % 4)) % 4));
  const v = new DataView(out.buffer);
  let o = 0;
  const i16 = (n: number) => { v.setInt16(o, n); o += 2; };
  i16(contours.length);
  i16(Math.min(...xs)); i16(Math.min(...ys)); i16(Math.max(...xs)); i16(Math.max(...ys));
  let end = -1;
  for (const c of contours) { end += c.length; v.setUint16(o, end); o += 2; }
  v.setUint16(o, 0); o += 2; // no instructions
  for (const p of points) out[o++] = p.on ? 1 : 0;
  let last = 0;
  for (const p of points) { i16(p.x - last); last = p.x; }
  last = 0;
  for (const p of points) { i16(p.y - last); last = p.y; }
  return out;
}
