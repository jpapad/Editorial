// Coloring-page quality at PRINT size (Pagewright 2.0, phase 1E.4), on top
// of the phase-1B pixel check (coloringCheck.ts — its thresholds are kept
// exactly as they are and still apply). What this adds: the same picture
// judged where it lands on paper — line weight in millimetres, the smallest
// areas a child of this age can colour in square millimetres, ink inside
// the trim's safe margin, stray specks — with a profile per age band and a
// stricter one for the Bold & Easy style. A profile may only ADD checks or
// be stricter; it never relaxes the base check.
//
// Calibration status: PRELIMINARY. The numbers come from print practice for
// children's colouring books and were checked on synthetic fixtures only;
// no human-approved coloring page exists yet to calibrate them on (Bold &
// Easy still has no approved preview). Every finding says so.
// Pure: decoded pixels in, findings out.

import { checkColoringPage, COLORING_THRESHOLDS, type ColoringReport, type Pixels } from "@/lib/coloringCheck";
import type { Finding } from "@/lib/qualityReview";

export type ColoringAge = "3-5" | "6-8" | "9+";

export interface ColoringPrintProfile {
  /** Thinnest acceptable line on paper. */
  minStrokeMm: number;
  /** An enclosed area smaller than this on paper is "small" for this age. */
  smallRegionMm2: number;
  /** How many small areas are acceptable. */
  maxSmallRegions: number;
  /** How many enclosed areas in all. */
  maxRegions: number;
}

export const COLORING_PRINT_PROFILES: Record<ColoringAge, ColoringPrintProfile> = {
  "3-5": { minStrokeMm: 1.2, smallRegionMm2: 60, maxSmallRegions: 8, maxRegions: 40 },
  "6-8": { minStrokeMm: 0.8, smallRegionMm2: 25, maxSmallRegions: 25, maxRegions: 120 },
  "9+": { minStrokeMm: 0.5, smallRegionMm2: 10, maxSmallRegions: 60, maxRegions: 250 },
};
/** Bold & Easy: at least as strict as the youngest band, whatever the age chosen. */
export const BOLD_EASY_PROFILE: ColoringPrintProfile = { minStrokeMm: 1.5, smallRegionMm2: 80, maxSmallRegions: 5, maxRegions: 30 };
/** Ink this far inside the trim may be cut off (the layout's 36 pt safe margin). */
export const SAFE_MARGIN_MM = 12.7;
/** Isolated ink smaller than this on paper is a speck (dust, a stray dot). */
export const SPECK_MM2 = 0.3;
export const MAX_SPECKS = 6;
export const CALIBRATION = "preliminary — synthetic fixtures only, not yet calibrated on human-approved pages";

/** The stricter of two profiles, value by value. */
export function strictest(a: ColoringPrintProfile, b: ColoringPrintProfile): ColoringPrintProfile {
  return { minStrokeMm: Math.max(a.minStrokeMm, b.minStrokeMm), smallRegionMm2: Math.max(a.smallRegionMm2, b.smallRegionMm2), maxSmallRegions: Math.min(a.maxSmallRegions, b.maxSmallRegions), maxRegions: Math.min(a.maxRegions, b.maxRegions) };
}

export function coloringProfile(age: ColoringAge, style?: string): ColoringPrintProfile {
  const base = COLORING_PRINT_PROFILES[age];
  return style && /bold/i.test(style) ? strictest(base, BOLD_EASY_PROFILE) : base;
}

/** Sizes (px) of enclosed white areas and of isolated ink blobs. */
export function coloringRegions(px: Pixels): { enclosed: number[]; inkBlobs: number[] } {
  const { width: W, height: H, data, channels: C } = px;
  const N = W * H;
  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const a = C === 4 ? data[i * C + 3] / 255 : 1;
    const l = (0.299 * data[i * C] + 0.587 * data[i * C + 1] + 0.114 * data[i * C + 2]) * a + 255 * (1 - a);
    ink[i] = l < COLORING_THRESHOLDS.INK_LUM ? 1 : 0;
  }
  const seen = new Uint8Array(N);
  const stack = new Int32Array(N);
  const enclosed: number[] = [], inkBlobs: number[] = [];
  for (let s = 0; s < N; s++) {
    if (seen[s]) continue;
    const v = ink[s];
    let top = 0, size = 0, touches = false;
    stack[top++] = s;
    seen[s] = 1;
    while (top) {
      const i = stack[--top];
      size++;
      const x = i % W, y = (i - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touches = true;
      const n = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of n) if (j >= 0 && !seen[j] && ink[j] === v) { seen[j] = 1; stack[top++] = j; }
    }
    if (v) inkBlobs.push(size);
    else if (!touches) enclosed.push(size);
  }
  return { enclosed, inkBlobs };
}

export interface ColoringInput {
  pixels: Pixels;
  age: ColoringAge;
  style?: string;
  /** The printed size of the picture's long side, mm (the trim's long side for a full page). */
  printLongSideMm: number;
  /** Whether the picture is printed edge to edge, so the trim's safe margin applies to it. */
  toTrim?: boolean;
}

const f = (code: string, ok: boolean, method: Finding["method"], severity: Finding["severity"], message: string, evidence: Record<string, unknown>, warnOnly = false): Finding => ({
  code,
  category: "coloring",
  result: ok ? "passed" : warnOnly ? "warning" : "failed",
  severity: ok ? "info" : severity,
  method,
  message,
  evidence: { ...evidence, calibration: CALIBRATION },
});

/** The phase-1B check's problems as findings (same thresholds), plus the print-size profile. */
export function coloringFindings(input: ColoringInput): { findings: Finding[]; report: ColoringReport } {
  const report = checkColoringPage(input.pixels);
  const m = report.metrics;
  const has = (c: string) => report.problems.find((p) => p.code === c);
  const T = COLORING_THRESHOLDS;
  const out: Finding[] = [];
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  out.push(f("coloring.color", !has("color"), "automatic", "major", has("color") ? `Colour in ${pct(m.colorShare)} of the page — a coloring page is black lines on white.` : "No colour.", { colorShare: m.colorShare, max: T.COLOR_SHARE_MAX }));
  out.push(f("coloring.shading", !has("shading"), "automatic", "major", has("shading") ? `Grey areas away from the lines: ${pct(m.grayShare)}.` : "No grey shading (antialiasing beside lines is not counted).", { grayShare: m.grayShare, max: T.GRAY_SHARE_MAX }));
  out.push(f("coloring.solid_black", !has("solid_black"), "automatic", "major", has("solid_black") ? `Solid black areas: ${pct(m.solidBlackShare)} — nothing left to colour there.` : "No large solid black areas.", { solidBlackShare: m.solidBlackShare, max: T.SOLID_BLACK_SHARE_MAX }));
  out.push(f("coloring.border", !has("border"), "automatic", "major", has("border") ? `A frame runs round the page (${m.borderSides} sides).` : "No frame round the page.", { borderSides: m.borderSides }));
  out.push(f("coloring.edge", !has("touches_edge"), "heuristic", "minor", has("touches_edge") ? `Lines run into the picture's edge (${pct(m.edgeInkShare)} of the edge band) — something may be cut off.` : "Nothing runs into the picture's edge.", { edgeInkShare: m.edgeInkShare, max: T.EDGE_INK_MAX }, true));
  out.push(f("coloring.line_weight", !has("thin_lines"), "automatic", "major", has("thin_lines") ? `Lines ≈${m.strokePx} px (${pct(m.strokeRel)} of the long side) — not bold.` : `Lines ≈${m.strokePx} px — bold enough by the base check.`, { strokePx: m.strokePx, strokeRel: m.strokeRel, min: T.BOLD_STROKE_REL }));
  out.push(f("coloring.detail", !has("too_detailed"), "heuristic", "major", has("too_detailed") ? (has("too_detailed")!.message + " (base check).") : `${m.enclosedRegions} areas to colour, ${m.tinyRegions} tiny (base check).`, { enclosed: m.enclosedRegions, tiny: m.tinyRegions, maxTiny: T.TINY_REGIONS_MAX, maxEnclosed: T.ENCLOSED_REGIONS_MAX }));

  // At print size.
  const prof = coloringProfile(input.age, input.style);
  const mmPerPx = input.printLongSideMm / Math.max(m.width, m.height);
  const strokeMm = Math.round(m.strokePx * mmPerPx * 100) / 100;
  out.push(f("coloring.stroke_print", strokeMm >= prof.minStrokeMm, "automatic", "major", `Lines ≈${strokeMm} mm on paper (${prof.minStrokeMm} mm wanted for ages ${input.age}${input.style && /bold/i.test(input.style) ? ", Bold & Easy" : ""}).`, { strokeMm, minStrokeMm: prof.minStrokeMm, mmPerPx: Math.round(mmPerPx * 1000) / 1000, age: input.age, style: input.style ?? null }));
  const regions = coloringRegions(input.pixels);
  const mm2 = mmPerPx * mmPerPx;
  const small = regions.enclosed.filter((s) => s * mm2 < prof.smallRegionMm2).length;
  const tooMany = regions.enclosed.length > prof.maxRegions;
  out.push(f("coloring.small_regions_print", small <= prof.maxSmallRegions && !tooMany, "heuristic", "major", `${regions.enclosed.length} closed areas; ${small} smaller than ${prof.smallRegionMm2} mm² on paper (at most ${prof.maxSmallRegions} small and ${prof.maxRegions} in all for ages ${input.age}).`, { enclosed: regions.enclosed.length, small, smallRegionMm2: prof.smallRegionMm2, maxSmallRegions: prof.maxSmallRegions, maxRegions: prof.maxRegions }));
  const specks = regions.inkBlobs.filter((s) => s * mm2 < SPECK_MM2).length;
  out.push(f("coloring.specks", specks <= MAX_SPECKS, "heuristic", "minor", specks > MAX_SPECKS ? `${specks} stray specks of ink (smaller than ${SPECK_MM2} mm² on paper).` : `${specks} stray specks.`, { specks, speckMm2: SPECK_MM2, max: MAX_SPECKS }, true));
  if (input.toTrim) {
    const [t, r, b, l] = m.margins;
    const mm = [t * m.height, r * m.width, b * m.height, l * m.width].map((v) => Math.round(v * mmPerPx * 10) / 10);
    const inside = Math.min(...mm) < SAFE_MARGIN_MM;
    out.push(f("coloring.margin_print", !inside, "automatic", "minor", inside ? `Lines come within ${Math.min(...mm)} mm of the cut — inside the ${SAFE_MARGIN_MM} mm safe margin, they may be trimmed.` : `All lines at least ${Math.min(...mm)} mm from the cut.`, { marginsMm: mm, safeMm: SAFE_MARGIN_MM }, true));
  }
  // What pixels can't judge.
  out.push({ code: "coloring.closed_contours", category: "coloring", result: "not_evaluated", severity: "minor", method: "manual", message: "Every shape a child will colour is closed (enclosed-area counts are only an indicator).", observability: "expected" });
  out.push({ code: "coloring.recognisable", category: "coloring", result: "not_evaluated", severity: "major", method: "manual", message: "The subject is what was asked for and easy to recognise for this age.", observability: "expected" });
  return { findings: out, report };
}

/**
 * A box-averaged RGB copy no larger than `maxSide` (alpha flattened onto
 * white), so a 4K page is measured in bounded time and memory. Lengths and
 * areas are then converted with the copy's own scale, so mm stay mm.
 */
export function downscalePixels(px: { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 }, maxSide = 1600): Pixels {
  const { width: W, height: H, data, channels: C } = px;
  const k = Math.max(1, Math.max(W, H) / maxSide);
  if (k === 1 && C === 3) return { data, width: W, height: H, channels: 3 };
  const w = Math.max(1, Math.round(W / k)), h = Math.max(1, Math.round(H / k));
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * H) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * H) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * W) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * W) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * W + xx) * C;
          const a = C === 4 ? data[i + 3] / 255 : 1;
          r += data[i] * a + 255 * (1 - a);
          g += data[i + 1] * a + 255 * (1 - a);
          b += data[i + 2] * a + 255 * (1 - a);
          n++;
        }
      const o = (y * w + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return { data: out, width: w, height: h, channels: 3 };
}
