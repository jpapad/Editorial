// What the layout needs to know about a picture before it puts words near it:
// its flat outer bands (letterbox bars, a paper margin, a mock-up's backdrop)
// and where its detail is (the drawn characters and objects, as opposed to
// calm sky, paper or wash). Measured from the pixels, deterministic, no AI.
// It does not know WHAT is drawn — "detail" stands in for "something there",
// so the rules built on it err on the side of keeping words off the picture.

import { HEURISTICS, makeGrid, outerBands } from "@/lib/imageInspection";
import type { CropRect } from "@/types/editor";

export interface ArtFacts {
  /** The picture's natural size, pixels. */
  width: number;
  height: number;
  /** How far a flat band reaches in from each side (fraction of that dimension): top, right, bottom, left. */
  bands: [number, number, number, number];
  /** Per side: the band is dark or coloured (a bar, a backdrop), not paper-light. */
  bandDark: [boolean, boolean, boolean, boolean];
  /** Per side: the band ends in a sharp edge (a real bar or margin) — not a smooth sky or wash that happens to be even. */
  bandSharp: [boolean, boolean, boolean, boolean];
  /** Detail map, `w`×`h` cells over the whole picture, row by row: 1 = the cell holds drawn detail (a subject), 0 = calm. */
  detail: { w: number; h: number; v: number[] };
  /**
   * The picture's focal detail: its densest cells (above the detail limit and in the busiest 35% of the picture) —
   * where the characters and key objects most likely are, as opposed to a textured but quiet ground (a painted
   * sky or foliage). Used for words set over a picture on a gradient (a full-page cover title). Absent: use `detail`.
   */
  focal?: { w: number; h: number; v: number[] };
  /** Mean brightness of each cell (0 dark – 1 light), the same grid: words over a light area are set dark. Absent: unknown. */
  light?: { w: number; h: number; v: number[] };
}

/** A cell counts as "something drawn" above this local brightness change (calm watercolor sky and wash stay well below). */
export const SUBJECT_LIMIT = 0.045;
/** A band ends sharply when the colour just past it differs by more than this (sum of R, G, B steps, 0–3). */
export const SHARP_STEP = 0.18;
const CELLS = 48;

export function factsFromPixels(px: { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 }): ArtFacts {
  const grid = makeGrid(px, CELLS);
  const b = outerBands(grid);
  const { w, h, lum } = grid;
  // Local change per cell, then a 3×3 average so one stray edge doesn't count as a subject.
  const change = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = x + 1 < w ? Math.abs(lum[i] - lum[i + 1]) : 0;
      const d = y + 1 < h ? Math.abs(lum[i] - lum[i + w]) : 0;
      const sat = Math.max(grid.r[i], grid.g[i], grid.b[i]) - Math.min(grid.r[i], grid.g[i], grid.b[i]);
      const sr = x + 1 < w ? Math.abs(sat - (Math.max(grid.r[i + 1], grid.g[i + 1], grid.b[i + 1]) - Math.min(grid.r[i + 1], grid.g[i + 1], grid.b[i + 1]))) : 0;
      change[i] = (r + d) / 2 + sr * 0.5;
    }
  // Where each flat band ends, and whether it ends sharply (a bar or a margin) rather than fading (a smooth sky).
  const line = (s: number, d: number): [number, number, number] => {
    const cells = s % 2 === 0 ? Array.from({ length: w }, (_, x) => (s === 0 ? d : h - 1 - d) * w + x) : Array.from({ length: h }, (_, y) => y * w + (s === 3 ? d : w - 1 - d));
    const m: [number, number, number] = [0, 0, 0];
    for (const i of cells) {
      m[0] += grid.r[i] / cells.length;
      m[1] += grid.g[i] / cells.length;
      m[2] += grid.b[i] / cells.length;
    }
    return m;
  };
  const cellsDeep = b.depth.map((d, s) => Math.round(d * (s % 2 === 0 ? h : w)));
  const sharp = cellsDeep.map((cd, s) => {
    const span = s % 2 === 0 ? h : w;
    if (b.depth[s] < HEURISTICS.BAND_MIN || cd + 2 >= span) return false;
    const a = line(s, Math.max(0, cd - 1)), c = line(s, cd + 1);
    return Math.abs(a[0] - c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2]) > SHARP_STEP;
  }) as [boolean, boolean, boolean, boolean];
  // A sharp band's cells (and its edge) aren't drawn detail.
  const inBand = (x: number, y: number) => (sharp[0] && y <= cellsDeep[0]) || (sharp[2] && y >= h - 1 - cellsDeep[2]) || (sharp[3] && x <= cellsDeep[3]) || (sharp[1] && x >= w - 1 - cellsDeep[1]);
  const v: number[] = [];
  const avg: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += change[yy * w + xx];
          n++;
        }
      v.push(!inBand(x, y) && s / n > SUBJECT_LIMIT ? 1 : 0);
      avg.push(inBand(x, y) ? 0 : s / n);
    }
  const sorted = [...avg].sort((a, c) => a - c);
  const focalLimit = Math.max(SUBJECT_LIMIT, sorted[Math.floor(sorted.length * 0.65)] ?? SUBJECT_LIMIT);
  const focal = avg.map((a) => (a > focalLimit ? 1 : 0));
  const dark = b.colour.map(([r, g, bl]) => 0.299 * r + 0.587 * g + 0.114 * bl < 0.85 || Math.max(r, g, bl) - Math.min(r, g, bl) > 0.12) as [boolean, boolean, boolean, boolean];
  return { width: px.width, height: px.height, bands: b.depth, bandDark: dark, bandSharp: sharp, detail: { w, h, v }, focal: { w, h, v: focal }, light: { w, h, v: Array.from(lum, (l) => Math.round(l * 100) / 100) } };
}

/** Sides with a flat band (soft or sharp). */
const anyBand = (f: ArtFacts) => f.bands.map((d) => d >= HEURISTICS.BAND_MIN);
/** Sides with a band that ends sharply — a real bar or strip, safe to trim off. */
const banded = (f: ArtFacts) => f.bands.map((d, i) => d >= HEURISTICS.BAND_MIN && f.bandSharp[i]);

/**
 * Flat bands on three or four sides: a frame, a paper margin (a watercolour vignette fading to paper too)
 * or a picture of a book (mock-up) — not edge-to-edge art: shown full-bleed, it would read as a border.
 */
export function framedArt(f: ArtFacts): { framed: boolean; dark: boolean; sides: number } {
  const b = anyBand(f);
  const sides = b.filter(Boolean).length;
  return { framed: sides >= 3, dark: sides >= 3 && b.some((on, i) => on && f.bandDark[i]), sides };
}

/**
 * The usable part of a picture: without flat bars on one side or two opposite
 * sides (letterbox bars, a white strip). Null when there is nothing to trim —
 * or when bands run round three or four sides (a frame or a mock-up can't be
 * trimmed into a real illustration; it is flagged instead).
 */
export function usableCrop(f: ArtFacts): CropRect | null {
  const b = banded(f);
  const n = b.filter(Boolean).length;
  if (n === 0 || n >= 3) return null;
  // Two adjacent sides (a corner) aren't bars either: only one side, or two opposite sides.
  if (n === 2 && !((b[0] && b[2]) || (b[1] && b[3]))) return null;
  const extra = 0.006; // a hair more, past the band's soft edge
  const [t, r, bo, l] = f.bands.map((d, i) => (b[i] ? Math.min(0.3, d + extra) : 0));
  const crop = { x: Math.round(l * f.width), y: Math.round(t * f.height), width: Math.round((1 - l - r) * f.width), height: Math.round((1 - t - bo) * f.height) };
  return crop.width > f.width * 0.4 && crop.height > f.height * 0.4 ? crop : null;
}

/** A rectangle in the picture's own pixels. */
export interface PxBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Mean brightness (0–1) of the cells inside `r` (null when unknown). */
export function meanLight(f: ArtFacts, r: PxBox): number | null {
  if (!f.light) return null;
  const { w, h, v } = f.light;
  const x0 = Math.max(0, Math.floor((r.x / f.width) * w)), x1 = Math.min(w, Math.ceil(((r.x + r.w) / f.width) * w));
  const y0 = Math.max(0, Math.floor((r.y / f.height) * h)), y1 = Math.min(h, Math.ceil(((r.y + r.h) / f.height) * h));
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      s += v[y * w + x];
      n++;
    }
  return n ? s / n : null;
}

/** Spread of brightness (standard deviation, 0–0.5) of the cells inside `r`: how evenly lit the area is. Absent: unknown. */
export function lightSpread(f: ArtFacts, r: PxBox): number | null {
  if (!f.light) return null;
  const { w, h, v } = f.light;
  const x0 = Math.max(0, Math.floor((r.x / f.width) * w)), x1 = Math.min(w, Math.ceil(((r.x + r.w) / f.width) * w));
  const y0 = Math.max(0, Math.floor((r.y / f.height) * h)), y1 = Math.min(h, Math.ceil(((r.y + r.h) / f.height) * h));
  let s = 0, s2 = 0, n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      s += v[y * w + x];
      s2 += v[y * w + x] ** 2;
      n++;
    }
  return n ? Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) : null;
}

/** Share (0–1) of the cells inside `r` among the picture's densest detail (`focal`; the full detail map when absent). */
export function focalShare(f: ArtFacts, r: PxBox): number {
  return subjectShare(f.focal ? { ...f, detail: f.focal } : f, r);
}

/** Share (0–1) of the cells inside `r` that hold drawn detail. */
export function subjectShare(f: ArtFacts, r: PxBox): number {
  const { w, h, v } = f.detail;
  const x0 = Math.max(0, Math.floor((r.x / f.width) * w)), x1 = Math.min(w, Math.ceil(((r.x + r.w) / f.width) * w));
  const y0 = Math.max(0, Math.floor((r.y / f.height) * h)), y1 = Math.min(h, Math.ceil(((r.y + r.h) / f.height) * h));
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      s += v[y * w + x];
      n++;
    }
  return n ? s / n : 0;
}

/** Share (0–1) of all the picture's detail cells that fall outside `r` (what a crop to `r` would cut away). */
export function subjectOutside(f: ArtFacts, r: PxBox): number {
  const { w, h, v } = f.detail;
  let all = 0, out = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!v[y * w + x]) continue;
      all++;
      const cx = ((x + 0.5) / w) * f.width, cy = ((y + 0.5) / h) * f.height;
      if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) out++;
    }
  return all ? out / all : 0;
}

/** Where the detail is centred (0–1 of the picture), within an optional usable part — a crop's natural focus. */
export function subjectCentre(f: ArtFacts, within?: CropRect | null): { x: number; y: number } {
  const { w, h, v } = f.detail;
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!v[y * w + x]) continue;
      const px = ((x + 0.5) / w) * f.width, py = ((y + 0.5) / h) * f.height;
      if (within && (px < within.x || px > within.x + within.width || py < within.y || py > within.y + within.height)) continue;
      sx += px;
      sy += py;
      n++;
    }
  const u = within ?? { x: 0, y: 0, width: f.width, height: f.height };
  if (!n) return { x: 0.5, y: 0.5 };
  return { x: Math.min(1, Math.max(0, (sx / n - u.x) / u.width)), y: Math.min(1, Math.max(0, (sy / n - u.y) / u.height)) };
}
