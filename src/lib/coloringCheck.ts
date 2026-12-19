// Deterministic checks of a coloring page's pixels (Pagewright 2.0, phase 1B
// validation). Pure: it takes decoded pixels (RGB or RGBA) and measures what
// can be measured reliably — color, gray areas away from the lines, stroke
// thickness, solid black areas, enclosed regions and how many are tiny, a
// frame around the page, ink touching the edge — and a perceptual hash for
// finding duplicates later. Thresholds are preliminary heuristics, stated
// with each result; artistic judgments (charm, balance, how recognisable the
// shapes are) are NOT made here and are left to a person.
//
// Antialiasing: the gray pixels that smooth a black line are next to ink; only
// gray found away from every line counts as shading.

export interface Pixels {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  /** 3 (RGB) or 4 (RGBA; alpha is ignored — flatten onto white first). */
  channels: 3 | 4;
}

export interface ColoringProblem {
  code: "color" | "shading" | "thin_lines" | "solid_black" | "too_detailed" | "border" | "touches_edge";
  message: string;
  measured: number;
  threshold: number;
}

export interface ColoringMetrics {
  width: number;
  height: number;
  /** Share of pixels with clear color (chroma above COLOR_CHROMA), excluding near-white. */
  colorShare: number;
  /** Share of mid-gray pixels farther than ANTIALIAS_PX from any ink. */
  grayShare: number;
  inkShare: number;
  /** Estimated median-ish stroke width (2 × ink area / ink boundary), px and relative to the long side. */
  strokePx: number;
  strokeRel: number;
  /** Share of pixels in ink blobs much thicker than a line. */
  solidBlackShare: number;
  /** White regions fully enclosed by ink (not connected to the outer background). */
  enclosedRegions: number;
  tinyRegions: number;
  largeRegions: number;
  /** Sides (of 4) with a straight ink line along most of their length near the edge. */
  borderSides: number;
  /** Share of the outermost band that is ink (a crop or a frame). */
  edgeInkShare: number;
  /** Ink bounding box margins, relative to width/height: [top, right, bottom, left]. */
  margins: [number, number, number, number];
  /** 64-bit difference hash (hex) of the whole picture — for duplicate detection. */
  dHash: string;
}

export interface ColoringReport {
  passed: boolean;
  problems: ColoringProblem[];
  metrics: ColoringMetrics;
  /** What this check cannot judge — always left to human review. */
  notChecked: string[];
}

/** Preliminary thresholds (documented in docs/pagewright-2/phase-1b-validation-report.md). */
export const COLORING_THRESHOLDS = {
  INK_LUM: 128,
  COLOR_CHROMA: 48,
  COLOR_SHARE_MAX: 0.001,
  GRAY_LUM: [70, 215] as const,
  ANTIALIAS_PX: 2,
  GRAY_SHARE_MAX: 0.003,
  /** "Bold": at least ~0.6% of the long side (≈7 px on 1184, ≈1.3 mm on an 8.5 in page). */
  BOLD_STROKE_REL: 0.006,
  SOLID_BLACK_SHARE_MAX: 0.005,
  /** An enclosed region smaller than this share of the picture is "tiny". */
  TINY_REGION_SHARE: 0.0002,
  LARGE_REGION_SHARE: 0.002,
  TINY_REGIONS_MAX: 60,
  ENCLOSED_REGIONS_MAX: 250,
  BORDER_BAND: 0.08,
  BORDER_COVERAGE: 0.7,
  EDGE_BAND_PX: 4,
  EDGE_INK_MAX: 0.002,
};

const NOT_CHECKED = [
  "whether the subject is what was asked for and easy to recognise",
  "whether every contour is truly closed (enclosed regions are only an indicator)",
  "charm, balance and composition",
  "age-appropriateness of the detail level beyond the region counts",
];

export function checkColoringPage(px: Pixels): ColoringReport {
  const T = COLORING_THRESHOLDS;
  const { width: W, height: H, data, channels: C } = px;
  const N = W * H;
  const ink = new Uint8Array(N);
  const lum = new Uint8Array(N);
  let colored = 0;
  let inkCount = 0;
  for (let i = 0; i < N; i++) {
    const r = data[i * C], g = data[i * C + 1], b = data[i * C + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    lum[i] = l;
    if (l < T.INK_LUM) {
      ink[i] = 1;
      inkCount++;
    }
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (chroma > T.COLOR_CHROMA && l < 245) colored++;
  }

  // Box sums over the ink mask (integral image): "near ink" and "solid ink" tests in O(1) each.
  const S = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += ink[y * W + x];
      S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row;
    }
  }
  const box = (x: number, y: number, r: number) => {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(W, x + r + 1), y1 = Math.min(H, y + r + 1);
    return { sum: S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0], area: (x1 - x0) * (y1 - y0) };
  };

  // Gray away from lines = shading; gray beside a line = antialiasing.
  let grayFar = 0;
  let boundary = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const l = lum[i];
      if (!ink[i] && l >= T.GRAY_LUM[0] && l <= T.GRAY_LUM[1] && box(x, y, T.ANTIALIAS_PX).sum === 0) grayFar++;
      if (ink[i] && ((x > 0 && !ink[i - 1]) || (x < W - 1 && !ink[i + 1]) || (y > 0 && !ink[i - W]) || (y < H - 1 && !ink[i + W]))) boundary++;
    }
  const strokePx = boundary > 0 ? (2 * inkCount) / boundary : 0;
  const longSide = Math.max(W, H);

  // Ink much thicker than a line: survives an erosion wider than the stroke.
  const r = Math.max(4, Math.ceil(strokePx * 1.5));
  let solid = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!ink[y * W + x]) continue;
      const b = box(x, y, r);
      if (b.sum === b.area) solid++;
    }

  // White regions: 4-connected components of non-ink; those touching the edge are the background.
  const label = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  let enclosed = 0, tiny = 0, large = 0;
  for (let start = 0; start < N; start++) {
    if (ink[start] || label[start] !== -1) continue;
    let top = 0, size = 0, touches = false;
    stack[top++] = start;
    label[start] = start;
    while (top > 0) {
      const i = stack[--top];
      size++;
      const x = i % W, y = (i - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touches = true;
      if (x > 0 && !ink[i - 1] && label[i - 1] === -1) { label[i - 1] = start; stack[top++] = i - 1; }
      if (x < W - 1 && !ink[i + 1] && label[i + 1] === -1) { label[i + 1] = start; stack[top++] = i + 1; }
      if (y > 0 && !ink[i - W] && label[i - W] === -1) { label[i - W] = start; stack[top++] = i - W; }
      if (y < H - 1 && !ink[i + W] && label[i + W] === -1) { label[i + W] = start; stack[top++] = i + W; }
    }
    if (touches) continue;
    enclosed++;
    if (size < T.TINY_REGION_SHARE * N) tiny++;
    if (size >= T.LARGE_REGION_SHARE * N) large++;
  }

  // A frame: a straight ink line along most of a side, near that side.
  const bandY = Math.max(1, Math.round(H * T.BORDER_BAND)), bandX = Math.max(1, Math.round(W * T.BORDER_BAND));
  const rowCoverage = (y: number) => { let n = 0; for (let x = 0; x < W; x++) n += ink[y * W + x]; return n / W; };
  const colCoverage = (x: number) => { let n = 0; for (let y = 0; y < H; y++) n += ink[y * W + x]; return n / H; };
  const anyRow = (from: number, to: number) => { for (let y = from; y < to; y++) if (rowCoverage(y) >= T.BORDER_COVERAGE) return true; return false; };
  const anyCol = (from: number, to: number) => { for (let x = from; x < to; x++) if (colCoverage(x) >= T.BORDER_COVERAGE) return true; return false; };
  const borderSides = [anyRow(0, bandY), anyRow(H - bandY, H), anyCol(0, bandX), anyCol(W - bandX, W)].filter(Boolean).length;

  // Ink in the outermost few pixels: something runs off the page (or a frame sits on its edge).
  const e = T.EDGE_BAND_PX;
  let edgeInk = 0, edgeArea = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (x >= e && y >= e && x < W - e && y < H - e) continue;
      edgeArea++;
      edgeInk += ink[y * W + x];
    }

  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (ink[y * W + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  const margins: [number, number, number, number] = maxX < 0 ? [1, 1, 1, 1] : [minY / H, (W - 1 - maxX) / W, (H - 1 - maxY) / H, minX / W];

  const metrics: ColoringMetrics = {
    width: W,
    height: H,
    colorShare: colored / N,
    grayShare: grayFar / N,
    inkShare: inkCount / N,
    strokePx: Math.round(strokePx * 10) / 10,
    strokeRel: strokePx / longSide,
    solidBlackShare: solid / N,
    enclosedRegions: enclosed,
    tinyRegions: tiny,
    largeRegions: large,
    borderSides,
    edgeInkShare: edgeArea ? edgeInk / edgeArea : 0,
    margins,
    dHash: dHash(lum, W, H),
  };

  const problems: ColoringProblem[] = [];
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  if (metrics.colorShare > T.COLOR_SHARE_MAX) problems.push({ code: "color", message: `Color found in ${pct(metrics.colorShare)} of the page`, measured: metrics.colorShare, threshold: T.COLOR_SHARE_MAX });
  if (metrics.grayShare > T.GRAY_SHARE_MAX) problems.push({ code: "shading", message: `Gray areas away from the lines: ${pct(metrics.grayShare)}`, measured: metrics.grayShare, threshold: T.GRAY_SHARE_MAX });
  if (metrics.strokeRel < T.BOLD_STROKE_REL) problems.push({ code: "thin_lines", message: `Lines ≈${metrics.strokePx} px (${pct(metrics.strokeRel)} of the long side) — not bold`, measured: metrics.strokeRel, threshold: T.BOLD_STROKE_REL });
  if (metrics.solidBlackShare > T.SOLID_BLACK_SHARE_MAX) problems.push({ code: "solid_black", message: `Solid black areas: ${pct(metrics.solidBlackShare)}`, measured: metrics.solidBlackShare, threshold: T.SOLID_BLACK_SHARE_MAX });
  if (metrics.tinyRegions > T.TINY_REGIONS_MAX) problems.push({ code: "too_detailed", message: `${metrics.tinyRegions} tiny areas to color`, measured: metrics.tinyRegions, threshold: T.TINY_REGIONS_MAX });
  else if (metrics.enclosedRegions > T.ENCLOSED_REGIONS_MAX) problems.push({ code: "too_detailed", message: `${metrics.enclosedRegions} areas to color in all`, measured: metrics.enclosedRegions, threshold: T.ENCLOSED_REGIONS_MAX });
  if (metrics.borderSides >= 3) problems.push({ code: "border", message: `A frame around the page (${metrics.borderSides} sides)`, measured: metrics.borderSides, threshold: 3 });
  else if (metrics.edgeInkShare > T.EDGE_INK_MAX) problems.push({ code: "touches_edge", message: `Lines run into the page edge (${pct(metrics.edgeInkShare)} of the edge band) — something may be cropped`, measured: metrics.edgeInkShare, threshold: T.EDGE_INK_MAX });
  return { passed: problems.length === 0, problems, metrics, notChecked: NOT_CHECKED };
}

/** Difference hash: 9×8 box-averaged luminance, one bit per horizontal step (64 bits, hex). Hamming distance ≤ 10 ≈ the same picture. */
export function dHash(lum: Uint8Array, W: number, H: number): string {
  const cols = 9, rows = 8;
  const cell = (cx: number, cy: number) => {
    const x0 = Math.floor((cx * W) / cols), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * W) / cols));
    const y0 = Math.floor((cy * H) / rows), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * H) / rows));
    let s = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += lum[y * W + x];
    return s / ((x1 - x0) * (y1 - y0));
  };
  let hex = "";
  let nibble = 0, n = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols - 1; x++) {
      nibble = (nibble << 1) | (cell(x, y) > cell(x + 1, y) ? 1 : 0);
      if (++n === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        n = 0;
      }
    }
  return hex;
}

/** Bits that differ between two hashes of the same length. */
export function hammingHex(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let v = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (v) { d += v & 1; v >>= 1; }
  }
  return d + 4 * Math.abs(a.length - b.length);
}
