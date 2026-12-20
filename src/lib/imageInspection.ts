// Deterministic inspection of a stored picture (Pagewright 2.0, phases
// 1E.2–1E.3): what can be MEASURED about it — format, decoding, size, shape,
// delivered vs requested size, emptiness, transparency, duplicates, outer
// bands, effective print resolution — and a few HEURISTICS about the page
// it goes on (detail in the text zone, on a spread's fold, near the trim; a
// uniform band around the picture, as a mock-up or a paper margin gives).
//
// What it never claims: that a character is who it should be, that a mark
// or a lantern is there, that words will be readable, that the picture is
// good. Those are manual findings (continuityReview.ts) or the person's own
// judgment. Thresholds are per category and documented here; they are
// preliminary until calibrated on human-approved pages (phase-1e-report §).
// Pure: takes bytes and decoded pixels, no I/O.

import { dHash, hammingHex } from "@/lib/coloringCheck";
import { sizeTier, type ImageMeta } from "@/lib/imageAsset";
import { clipToImage, type Placement, type PxRect } from "@/lib/editorialGeometry";
import type { Finding, ReviewCategory } from "@/lib/qualityReview";

export type ImageFormat = "png" | "jpeg" | "webp";

/** Per-category technical requirements (preliminary; see phase-1e-plan.md §5). */
export const TECH_PROFILES: Record<ReviewCategory, { minPpiFail: number; minPpiWarn: number; ratioWarn: number; ratioFail: number; minSide: number; transparency: "warn" | "allow"; cropWarn: number }> = {
  "picture-book": { minPpiFail: 150, minPpiWarn: 300, ratioWarn: 0.03, ratioFail: 0.08, minSide: 512, transparency: "warn", cropWarn: 0.06 },
  cover: { minPpiFail: 150, minPpiWarn: 300, ratioWarn: 0.03, ratioFail: 0.08, minSide: 512, transparency: "warn", cropWarn: 0.06 },
  coloring: { minPpiFail: 200, minPpiWarn: 300, ratioWarn: 0.03, ratioFail: 0.08, minSide: 512, transparency: "warn", cropWarn: 0.04 },
  // A model sheet is a reference, never printed: resolution and crop don't apply.
  sheet: { minPpiFail: 0, minPpiWarn: 0, ratioWarn: 0.03, ratioFail: 0.08, minSide: 512, transparency: "allow", cropWarn: 1 },
};

/** Heuristic thresholds (preliminary). BUSY is the same measure and limit the layout uses to add a glow behind words. */
export const HEURISTICS = {
  GRID_MAX_SIDE: 384,
  EDGE_STEP: 0.08,
  BUSY_LIMIT: 0.035,
  ZONE_EDGE_RATIO_WARN: 0.85,
  FOLD_EDGE_RATIO_WARN: 1.1,
  TRIM_EDGE_RATIO_WARN: 1.25,
  BAND_STD: 0.035,
  BAND_MEAN_DRIFT: 0.06,
  BAND_MIN: 0.015,
  BLANK_STD: 0.012,
  DUPLICATE_BITS: 6,
};

export function sniffFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
  return null;
}

/** A small RGB + luminance copy of the picture (box-averaged), and its alpha facts. */
export interface Grid {
  w: number;
  h: number;
  /** Scale from grid cells to picture pixels. */
  sx: number;
  sy: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  lum: Float32Array;
  /** Share of picture pixels with alpha < 255 (0 for opaque formats). */
  transparentShare: number;
}

export function makeGrid(px: { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 }, maxSide = HEURISTICS.GRID_MAX_SIDE): Grid {
  const { width: W, height: H, data, channels: C } = px;
  const k = Math.max(1, Math.max(W, H) / maxSide);
  const w = Math.max(1, Math.round(W / k)), h = Math.max(1, Math.round(H / k));
  const r = new Float32Array(w * h), g = new Float32Array(w * h), b = new Float32Array(w * h), lum = new Float32Array(w * h), n = new Float32Array(w * h);
  let transparent = 0;
  for (let y = 0; y < H; y++) {
    const gy = Math.min(h - 1, Math.floor((y * h) / H));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * C;
      const a = C === 4 ? data[i + 3] / 255 : 1;
      if (a < 1) transparent++;
      // Flattened onto white, as print would show it.
      const R = (data[i] / 255) * a + (1 - a), G = (data[i + 1] / 255) * a + (1 - a), B = (data[i + 2] / 255) * a + (1 - a);
      const gi = gy * w + Math.min(w - 1, Math.floor((x * w) / W));
      r[gi] += R; g[gi] += G; b[gi] += B; n[gi]++;
    }
  }
  for (let i = 0; i < w * h; i++) {
    const c = n[i] || 1;
    r[i] /= c; g[i] /= c; b[i] /= c;
    lum[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
  }
  return { w, h, sx: W / w, sy: H / h, r, g, b, lum, transparentShare: transparent / (W * H) };
}

/** Mean neighbour change (the layout's "busy"), edge share, mean and spread of brightness, inside a picture-pixel rectangle. */
export function regionStats(grid: Grid, rect: PxRect | null): { busy: number; edges: number; mean: number; std: number; cells: number } | null {
  if (!rect) return null;
  const x0 = Math.max(0, Math.floor(rect.x / grid.sx)), y0 = Math.max(0, Math.floor(rect.y / grid.sy));
  const x1 = Math.min(grid.w - 1, Math.ceil((rect.x + rect.w) / grid.sx)), y1 = Math.min(grid.h - 1, Math.ceil((rect.y + rect.h) / grid.sy));
  let change = 0, edges = 0, sum = 0, sq = 0, n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * grid.w + x;
      const v = grid.lum[i];
      const d = Math.abs(v - grid.lum[i + 1]) + Math.abs(v - grid.lum[i + grid.w]);
      change += d;
      if (d > HEURISTICS.EDGE_STEP) edges++;
      sum += v;
      sq += v * v;
      n++;
    }
  if (!n) return null;
  const mean = sum / n;
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return { busy: r4(change / n / 2), edges: r4(edges / n), mean: r4(mean), std: r4(Math.sqrt(Math.max(0, sq / n - mean * mean))), cells: n };
}

/**
 * How far a uniform band reaches in from each side (fraction of that
 * dimension): [top, right, bottom, left], with the band's mean colour.
 * A paper margin, a frame or a mock-up's backdrop all read as bands.
 */
export function outerBands(grid: Grid): { depth: [number, number, number, number]; colour: [number, number, number][] } {
  const { w, h } = grid;
  const line = (cells: number[]) => {
    let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0;
    for (const i of cells) { sr += grid.r[i]; sg += grid.g[i]; sb += grid.b[i]; sl += grid.lum[i]; sl2 += grid.lum[i] * grid.lum[i]; }
    const n = cells.length;
    const m = sl / n;
    return { rgb: [sr / n, sg / n, sb / n] as [number, number, number], std: Math.sqrt(Math.max(0, sl2 / n - m * m)) };
  };
  const row = (y: number) => Array.from({ length: w }, (_, x) => y * w + x);
  const col = (x: number) => Array.from({ length: h }, (_, y) => y * w + x);
  const sides: ((d: number) => number[])[] = [(d) => row(d), (d) => col(w - 1 - d), (d) => row(h - 1 - d), (d) => col(d)];
  const depth: [number, number, number, number] = [0, 0, 0, 0];
  const colour: [number, number, number][] = [];
  sides.forEach((cellsAt, s) => {
    const max = Math.floor((s % 2 === 0 ? h : w) * 0.3);
    const first = line(cellsAt(0));
    colour.push(first.rgb);
    let d = 0;
    for (; d < max; d++) {
      const l = line(cellsAt(d));
      const drift = Math.abs(l.rgb[0] - first.rgb[0]) + Math.abs(l.rgb[1] - first.rgb[1]) + Math.abs(l.rgb[2] - first.rgb[2]);
      if (l.std > HEURISTICS.BAND_STD || drift > HEURISTICS.BAND_MEAN_DRIFT) break;
    }
    depth[s] = Math.round((d / (s % 2 === 0 ? h : w)) * 1000) / 1000;
  });
  return { depth, colour };
}

export interface InspectInput {
  bytes: Uint8Array;
  /** Decoded pixels when the format could be decoded here (PNG); null otherwise (checks that need pixels are "not evaluated"). */
  pixels: { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 } | null;
  /** Why the pixels are missing, when they are. */
  decodeError?: string;
  /** Measured width/height from the file header (always available for PNG/JPEG/WebP). */
  header: { width: number; height: number } | null;
  category: ReviewCategory;
  /** draft: a page's first picture (not for print yet); final: what will print. */
  stage: "draft" | "final" | "reference";
  meta?: Pick<ImageMeta, "requestedSize" | "requestedQuality"> | null;
  /** The ratio asked of the model ("16:9"). */
  expectedRatio?: string;
  /** Where it goes on the page (editorialGeometry.placementGeometry), when known. */
  placement?: Placement | null;
  /** Other pictures of the same book, for duplicates. */
  others?: { subject: string; dHash: string }[];
}

export interface InspectOutput {
  findings: Finding[];
  /** The picture's difference hash (when decoded) — stored so later pictures can be compared. */
  dHash: string | null;
  grid: Grid | null;
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

export function inspectImage(input: InspectInput): InspectOutput {
  const prof = TECH_PROFILES[input.category];
  const f: Finding[] = [];
  const add = (x: Finding) => f.push(x);
  const format = sniffFormat(input.bytes);
  add(format ? { code: "tech.format", category: "technical", result: "passed", severity: "info", method: "automatic", message: `A ${format.toUpperCase()} picture.`, evidence: { format, bytes: input.bytes.length } } : { code: "tech.format", category: "technical", result: "failed", severity: "critical", method: "automatic", hard: true, message: "Not a supported picture format (PNG, JPEG or WebP).", evidence: { bytes: input.bytes.length } });
  const size = input.pixels ? { width: input.pixels.width, height: input.pixels.height } : input.header;
  if (!format || !size) {
    add({ code: "tech.decode", category: "technical", result: "failed", severity: "critical", method: "automatic", hard: true, message: "The picture can't be read.", evidence: { reason: input.decodeError ?? "no readable header" } });
    return { findings: f, dHash: null, grid: null };
  }
  add(
    input.pixels
      ? { code: "tech.decode", category: "technical", result: "passed", severity: "info", method: "automatic", message: "Decoded in full.", evidence: { width: size.width, height: size.height } }
      : { code: "tech.decode", category: "technical", result: "not_evaluated", severity: "info", method: "not_evaluated", message: "Only the file header was read here; pixel checks were not run.", evidence: { reason: input.decodeError ?? `${format} pixels aren't decoded on the server` } },
  );
  const tooSmall = Math.min(size.width, size.height) < prof.minSide;
  add({ code: "tech.dimensions", category: "technical", result: tooSmall ? "failed" : "passed", severity: tooSmall ? "critical" : "info", method: "automatic", ...(tooSmall ? { hard: true } : {}), message: `${size.width} × ${size.height} px (measured).`, evidence: { width: size.width, height: size.height, minSide: prof.minSide } });

  if (input.expectedRatio) {
    const [a, b] = input.expectedRatio.split(":").map(Number);
    const want = a / b, got = size.width / size.height;
    const off = Math.abs(got / want - 1);
    add({ code: "tech.ratio", category: "technical", result: off <= prof.ratioWarn ? "passed" : off <= prof.ratioFail ? "warning" : "failed", severity: off <= prof.ratioWarn ? "info" : off <= prof.ratioFail ? "minor" : "major", method: "automatic", message: off <= prof.ratioWarn ? `Shape ${got.toFixed(3)} : 1, as asked (${input.expectedRatio}).` : `Shape ${got.toFixed(3)} : 1 where ${input.expectedRatio} (${want.toFixed(3)}) was asked — ${pct(off)} off.`, evidence: { requested: input.expectedRatio, delivered: Math.round(got * 1000) / 1000, off: Math.round(off * 1000) / 1000 } });
  }
  const tier = sizeTier(size.width, size.height);
  const asked = input.meta?.requestedSize;
  if (asked) {
    const rank = { small: 0, "1K": 1, "2K": 2, "4K": 3 } as const;
    const short = rank[tier] < rank[asked];
    add({ code: "tech.size_tier", category: "technical", result: short ? "failed" : "passed", severity: short ? "major" : "info", method: "automatic", message: short ? `${asked} was asked; the picture is ${tier} (${size.width} × ${size.height}) — never labelled ${asked}.` : `${tier} as measured (${asked} asked).`, evidence: { requested: asked, delivered: tier } });
  } else add({ code: "tech.size_tier", category: "technical", result: "passed", severity: "info", method: "automatic", message: `${tier} as measured (no size was asked of the model).`, evidence: { delivered: tier } });

  // Print resolution at the real placed size.
  if (input.placement && prof.minPpiFail > 0) {
    const ppi = input.placement.ppi;
    const draft = input.stage === "draft";
    const result = ppi >= prof.minPpiWarn ? "passed" : draft ? "passed" : ppi >= prof.minPpiFail ? "warning" : "failed";
    add({
      code: "tech.resolution",
      category: "technical",
      result,
      severity: result === "failed" ? "major" : result === "warning" ? "minor" : "info",
      method: "automatic",
      message: draft && ppi < prof.minPpiWarn ? `${ppi} ppi at print size — fine for a draft; finish it in high quality before printing.` : `${ppi} ppi at print size (${prof.minPpiWarn} wanted, below ${prof.minPpiFail} not printable).`,
      evidence: { ppi, placedInches: { w: Math.round(((input.placement.imageWidth * input.placement.ptPerPx) / 72) * 100) / 100, h: Math.round(((input.placement.imageHeight * input.placement.ptPerPx) / 72) * 100) / 100 }, stage: input.stage, thresholds: { fail: prof.minPpiFail, warn: prof.minPpiWarn } },
    });
    if (input.placement.fit === "cover") {
      const c = input.placement.croppedShare;
      add({ code: "tech.crop", category: "technical", result: c > prof.cropWarn ? "warning" : "passed", severity: c > prof.cropWarn ? "minor" : "info", method: "automatic", message: c > prof.cropWarn ? `${pct(c)} of the picture is cut off by the page shape — check nothing important is lost.` : `${pct(c)} of the picture is cut off by the page shape.`, evidence: { croppedShare: c, visible: input.placement.visible } });
    }
  }

  if (!input.pixels) {
    for (const code of ["tech.blank", "tech.transparency", "tech.duplicate", "tech.outer_band"])
      add({ code, category: "technical", result: "not_evaluated", severity: "info", method: "not_evaluated", message: "Needs the picture's pixels (not decoded here)." });
    return { findings: f, dHash: null, grid: null };
  }

  const grid = makeGrid(input.pixels);
  const whole = regionStats(grid, { x: 0, y: 0, w: size.width, h: size.height })!;
  const blank = whole.std < HEURISTICS.BLANK_STD;
  add({ code: "tech.blank", category: "technical", result: blank ? "failed" : "passed", severity: blank ? "critical" : "info", method: "automatic", ...(blank ? { hard: true } : {}), message: blank ? "The picture is empty (a single flat colour)." : "Not empty.", evidence: { lumStd: whole.std, lumMean: whole.mean } });
  const tShare = grid.transparentShare;
  add({ code: "tech.transparency", category: "technical", result: tShare > 0.001 && prof.transparency === "warn" ? "warning" : "passed", severity: tShare > 0.001 && prof.transparency === "warn" ? "minor" : "info", method: "automatic", message: tShare > 0.001 ? `${pct(tShare)} of the picture is transparent — it prints as the paper colour.` : "Opaque.", evidence: { transparentShare: Math.round(tShare * 10000) / 10000 } });

  const lum8 = new Uint8Array(grid.lum.length);
  for (let i = 0; i < grid.lum.length; i++) lum8[i] = Math.round(grid.lum[i] * 255);
  const hash = dHash(lum8, grid.w, grid.h);
  const near = (input.others ?? []).map((o) => ({ ...o, bits: hammingHex(hash, o.dHash) })).filter((o) => o.bits <= HEURISTICS.DUPLICATE_BITS).sort((a, b) => a.bits - b.bits);
  add({ code: "tech.duplicate", category: "technical", result: near.length ? "warning" : "passed", severity: near.length ? "minor" : "info", method: "heuristic", message: near.length ? `Looks almost the same as ${near.map((n) => n.subject).join(", ")} (difference hash, ${near[0].bits} of 64 bits apart).` : (input.others?.length ? "No near-duplicate among the book's other pictures (difference hash)." : "No other pictures to compare yet."), evidence: { dHash: hash, matches: near.slice(0, 5) } });

  const bands = outerBands(grid);
  const banded = bands.depth.filter((d) => d >= HEURISTICS.BAND_MIN).length;
  const coloured = bands.colour.some(([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b < 0.85 || Math.max(r, g, b) - Math.min(r, g, b) > 0.12);
  const fullBleed = input.category !== "sheet" && input.placement?.fit === "cover";
  add({
    code: "tech.outer_band",
    category: "technical",
    result: banded >= 3 && fullBleed ? "warning" : "passed",
    severity: banded >= 3 && fullBleed ? "minor" : "info",
    method: "heuristic",
    message:
      banded >= 3
        ? coloured
          ? `A flat coloured band runs round ${banded} sides — possibly a mock-up (a picture of a book) or a frame rather than full-bleed art (heuristic).`
          : `A flat light band runs round ${banded} sides — a paper margin or vignette; on a full-bleed page it prints as a border (heuristic).`
        : "No flat band round the picture.",
    evidence: { depth: bands.depth, colour: bands.colour.map((c) => c.map((v) => Math.round(v * 255))), coloured },
  });
  return { findings: f, dHash: hash, grid };
}

/**
 * Editorial heuristics on the page the picture goes on (1E.3): detail in
 * the storyboard's text zone, on a spread's fold, and between the safe line
 * and the trim. Heuristics only — words need checking with the real words,
 * and "calm" never means "readable".
 */
export function editorialFindings(grid: Grid, placement: Placement): Finding[] {
  const out: Finding[] = [];
  const W = placement.imageWidth, H = placement.imageHeight;
  const vis = clipToImage(placement.visible, W, H);
  const all = regionStats(grid, vis)!;
  const zone = clipToImage(placement.textZone, W, H);
  const z = regionStats(grid, zone);
  if (placement.textZone && z) {
    const ratio = all.edges > 0 ? z.edges / all.edges : 0;
    const busy = z.busy > HEURISTICS.BUSY_LIMIT || ratio > HEURISTICS.ZONE_EDGE_RATIO_WARN;
    out.push({
      code: "edit.text_zone",
      category: "editorial",
      result: busy ? "warning" : "passed",
      severity: busy ? "major" : "info",
      method: "heuristic",
      message: busy
        ? `The text zone is busy (detail ${z.busy.toFixed(3)} vs the layout's limit ${HEURISTICS.BUSY_LIMIT}; ${Math.round(ratio * 100)}% of the picture's edge density) — words there need a glow or another layout (heuristic).`
        : `The text zone measures calm (detail ${z.busy.toFixed(3)}, ${Math.round(ratio * 100)}% of the picture's edge density). Readability still has to be judged with the real words (heuristic).`,
      evidence: { zone, busy: z.busy, edges: z.edges, pictureEdges: all.edges, edgeRatio: Math.round(ratio * 100) / 100, mean: z.mean, std: z.std },
    });
  } else
    out.push({ code: "edit.text_zone", category: "editorial", result: "passed", severity: "info", method: "automatic", message: placement.fit === "contain" ? "The words sit outside the picture on this layout." : "No text zone on this page.", evidence: { layout: placement.layout } });
  if (placement.fold) {
    const fold = clipToImage(placement.fold, W, H);
    const s = regionStats(grid, fold);
    const ratio = s && all.edges > 0 ? s.edges / all.edges : 0;
    out.push({
      code: "edit.gutter",
      category: "editorial",
      result: ratio > HEURISTICS.FOLD_EDGE_RATIO_WARN ? "warning" : "needs_human",
      severity: ratio > HEURISTICS.FOLD_EDGE_RATIO_WARN ? "major" : "minor",
      method: ratio > HEURISTICS.FOLD_EDGE_RATIO_WARN ? "heuristic" : "manual",
      message:
        ratio > HEURISTICS.FOLD_EDGE_RATIO_WARN
          ? `Much detail on the spread's fold (${Math.round(ratio * 100)}% of the picture's edge density) — check no face or key object sits in the gutter (heuristic).`
          : `Little detail measured on the fold (${Math.round(ratio * 100)}% of the picture's edge density) — still check by eye that no face or key object sits in the gutter.`,
      evidence: { fold, gutterX: placement.gutterX, edges: s?.edges, pictureEdges: all.edges, edgeRatio: Math.round(ratio * 100) / 100 },
    });
  }
  if (placement.safe && vis) {
    const safe = clipToImage(placement.safe, W, H)!;
    // The band between the safe line and the visible edge (trim + bleed), from the picture's whole-band minus the safe area.
    const inSafe = regionStats(grid, safe)!;
    const outerEdges = (all.edges * all.cells - inSafe.edges * inSafe.cells) / Math.max(1, all.cells - inSafe.cells);
    const ratio = inSafe.edges > 0 ? outerEdges / inSafe.edges : 0;
    out.push({
      code: "edit.edge_clipping",
      category: "editorial",
      result: ratio > HEURISTICS.TRIM_EDGE_RATIO_WARN ? "warning" : "needs_human",
      severity: "minor",
      method: ratio > HEURISTICS.TRIM_EDGE_RATIO_WARN ? "heuristic" : "manual",
      message:
        ratio > HEURISTICS.TRIM_EDGE_RATIO_WARN
          ? `More detail between the safe line and the edge than inside it (${ratio.toFixed(2)}×) — check nothing important is cut at the trim (heuristic).`
          : "Check by eye that nothing important (a face, a hand, a key object) crosses the safe line.",
      evidence: { safe, outerEdges: Math.round(outerEdges * 10000) / 10000, innerEdges: inSafe.edges, ratio: Math.round(ratio * 100) / 100 },
    });
  }
  out.push({ code: "edit.typography", category: "editorial", result: "not_evaluated", severity: "minor", method: "manual", message: "Check there are no letters or words drawn into the picture (not detectable here without OCR)." });
  out.push({ code: "edit.mockup", category: "editorial", result: "not_evaluated", severity: "major", method: "manual", message: "Check it is the illustration itself — not a picture of a book, a frame or a page on a table (see the outer-band hint)." });
  return out;
}
