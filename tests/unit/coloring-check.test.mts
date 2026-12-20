// Pagewright 2.0, phase 1B final validation — the deterministic coloring-page
// check (src/lib/coloringCheck.ts) on synthetic pictures with known answers,
// then on the two real Bold & Easy benchmark pictures kept as regression
// fixtures (v1: rejected by a person; v1-r2: failed the check). No network.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { checkColoringPage, dHash, hammingHex, type ColoringReport, type Pixels } from "../../src/lib/coloringCheck";
import { planPreviews, previewFile, previewShown, PREVIEW_PROMPT_OVERRIDES, type PreviewManifestEntry } from "../../src/lib/stylePreviewPlan";
import { STYLE_PRESETS } from "../../src/lib/styleLibrary";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- a tiny RGB canvas
const W = 600, H = 450;
const canvas = () => ({ data: new Uint8Array(W * H * 3).fill(255), width: W, height: H, channels: 3 as const });
type C = ReturnType<typeof canvas>;
const put = (c: C, x: number, y: number, rgb: [number, number, number]) => {
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
  const i = (y * c.width + x) * 3; c.data[i] = rgb[0]; c.data[i + 1] = rgb[1]; c.data[i + 2] = rgb[2];
};
const BLACK: [number, number, number] = [0, 0, 0];
const rect = (c: C, x0: number, y0: number, x1: number, y1: number, rgb = BLACK) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) put(c, x, y, rgb); };
/** An outlined rectangle with stroke t. */
const box = (c: C, x0: number, y0: number, x1: number, y1: number, t: number) => { rect(c, x0, y0, x1, y0 + t); rect(c, x0, y1 - t, x1, y1); rect(c, x0, y0, x0 + t, y1); rect(c, x1 - t, y0, x1, y1); };
/** Antialiasing: a 1px gray halo around every ink pixel. */
const halo = (c: C) => {
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < c.width && y < c.height && c.data[(y * c.width + x) * 3] === 0;
  const edge: [number, number][] = [];
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (!ink(x, y) && (ink(x - 1, y) || ink(x + 1, y) || ink(x, y - 1) || ink(x, y + 1))) edge.push([x, y]);
  for (const [x, y] of edge) put(c, x, y, [150, 150, 150]);
};
/** A clean bold coloring page: a few big shapes, 8px lines, wide margins. */
const clean = () => { const c = canvas(); box(c, 80, 80, 300, 370, 8); box(c, 330, 120, 520, 330, 8); rect(c, 80, 220, 300, 228); return c; };
const codes = (r: ColoringReport) => r.problems.map((p) => p.code).sort().join(",");

const base = checkColoringPage(clean());
ok(base.passed, "a clean page with bold lines and a few big areas passes", JSON.stringify(base.problems));
ok(base.metrics.strokePx >= 7 && base.metrics.enclosedRegions === 3 && base.metrics.borderSides === 0 && base.metrics.margins.every((m) => m > 0.1), "its metrics: ~8px lines, 3 enclosed areas, no frame, wide margins", JSON.stringify(base.metrics));
ok(base.notChecked.length >= 3 && base.notChecked.some((s) => /recognis/.test(s)), "what can't be measured is listed for a person to judge");

const aa = clean(); halo(aa);
const aaR = checkColoringPage(aa);
ok(aaR.passed && aaR.metrics.grayShare === 0, "antialiasing beside the lines is not counted as shading", JSON.stringify(aaR.problems));

const blue = clean(); rect(blue, 345, 135, 505, 315, [40, 90, 200]);
ok(codes(checkColoringPage(blue)).includes("color"), "a blue fill is found as color");

const gray = clean(); rect(gray, 100, 100, 280, 210, [160, 160, 160]);
const grayR = checkColoringPage(gray);
ok(codes(grayR) === "shading" && grayR.metrics.colorShare === 0, "a gray fill away from the lines is shading (and not color)", codes(grayR));

const thin = canvas(); box(thin, 80, 80, 300, 370, 2); box(thin, 330, 120, 520, 330, 2);
ok(codes(checkColoringPage(thin)) === "thin_lines", "2px lines are not bold", codes(checkColoringPage(thin)));

const solid = clean(); rect(solid, 360, 150, 490, 300);
ok(codes(checkColoringPage(solid)).includes("solid_black"), "a large solid black area is found");

const framed = clean(); box(framed, 15, 15, W - 15, H - 15, 8);
ok(codes(checkColoringPage(framed)) === "border", "a frame around the page is found", codes(checkColoringPage(framed)));

const busy = clean();
for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) box(busy, 340 + x * 18, 130 + y * 18, 340 + x * 18 + 18, 130 + y * 18 + 18, 6);
const busyR = checkColoringPage(busy);
ok(codes(busyR).includes("too_detailed") && busyR.metrics.tinyRegions > 60, "many tiny cells are too much detail", JSON.stringify({ tiny: busyR.metrics.tinyRegions, codes: codes(busyR) }));

const cropped = clean(); box(cropped, 330, 120, W + 20, 330, 8);
const croppedR = checkColoringPage(cropped);
ok(codes(croppedR) === "touches_edge" && croppedR.metrics.margins[1] === 0, "a shape running off the page edge is found", codes(croppedR));

// ---- duplicates: the same picture hashes the same; a different one doesn't
const lumOf = (p: Pixels) => { const l = new Uint8Array(p.width * p.height); for (let i = 0; i < l.length; i++) l[i] = Math.round(0.299 * p.data[i * p.channels] + 0.587 * p.data[i * p.channels + 1] + 0.114 * p.data[i * p.channels + 2]); return l; };
const h1 = dHash(lumOf(clean()), W, H), h2 = dHash(lumOf(aa), W, H), h3 = dHash(lumOf(busy), W, H);
ok(/^[0-9a-f]{16}$/.test(h1) && hammingHex(h1, h1) === 0 && hammingHex(h1, h2) <= 10 && hammingHex(h1, h3) > hammingHex(h1, h2), "dHash: 64 bits, same picture ≈ same hash, a different picture farther", JSON.stringify({ h1, h2, h3 }));
ok(hammingHex("0", "f") === 4 && hammingHex("00", "0") === 4, "hamming distance counts differing bits (and a length difference)");

// ---- the real benchmark pictures, as regression fixtures
const require = createRequire(import.meta.url);
const root = process.cwd();
const bench = (f: string) => path.join(root, "docs/pagewright-2/benchmark", f);
let sharp: ((p: string) => { flatten: (o: object) => { resize: (o: object) => { raw: () => { toBuffer: (o: object) => Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }> } } } }) | null = null;
try { sharp = require(path.join(root, "node_modules/sharp")); } catch { /* no sharp: skipped below */ }
const real = async (f: string) => {
  const { data, info } = await sharp!(bench(f)).flatten({ background: "#ffffff" }).resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  return checkColoringPage({ data, width: info.width, height: info.height, channels: info.channels as 3 | 4 });
};
if (sharp && fs.existsSync(bench("bold-easy-coloring@v1.png")) && fs.existsSync(bench("bold-easy-coloring@v1-r2.png"))) {
  const v1 = await real("bold-easy-coloring@v1.png");
  ok(codes(v1) === "border,color,shading,thin_lines,too_detailed", "the rejected v1 fails on color, gray shading, thin lines, detail and its frame — the same reasons a person gave", codes(v1));
  const r2 = await real("bold-easy-coloring@v1-r2.png");
  ok(codes(r2) === "thin_lines,too_detailed" && r2.metrics.colorShare === 0 && r2.metrics.borderSides === 0, "the corrected r2 has no color, gray or frame but still fails on thin lines and detail", codes(r2));
  ok(hammingHex(v1.metrics.dHash, r2.metrics.dHash) > 10, "v1 and r2 are different pictures by their hashes");
} else ok(false, "the benchmark fixtures and sharp are available");

// ---- the manifest's review states drive planning and display
const entry = (review?: PreviewManifestEntry["review"]): PreviewManifestEntry => ({ src: "/style-previews/bold-easy-coloring@v1.webp", styleVersion: 1, model: "m", width: 1, height: 1, ...(review ? { review } : {}) });
ok(previewFile("bold-easy-coloring", 1, "webp", 2) === "/style-previews/bold-easy-coloring@v1-r2.webp" && previewFile("x", 3) === "/style-previews/x@v3.webp", "a redraw of the same style version gets an -r2 name; the first keeps its plain name");
ok(previewShown(entry({ status: "approved", by: "human", at: "t" })) && previewShown(entry({ status: "candidate", by: "automatic", at: "t" })) && !previewShown(entry({ status: "rejected", by: "human", at: "t" })) && !previewShown(entry({ status: "failed-check", by: "automatic", at: "t" })) && !previewShown(undefined), "approved and candidate previews are shown; rejected and failed ones are not");
const rejected = planPreviews(STYLE_PRESETS, { "bold-easy-coloring": entry({ status: "rejected", by: "human", at: "t" }) }, { only: ["bold-easy-coloring"] });
ok(rejected.jobs.length === 1 && rejected.jobs[0].reason === "rejected" && rejected.jobs[0].render === 2 && rejected.jobs[0].file.endsWith("@v1-r2.webp"), "a rejected preview is planned again under a new render name (the old file is kept)", JSON.stringify(rejected.jobs[0]));
ok(rejected.jobs[0].prompt === PREVIEW_PROMPT_OVERRIDES["bold-easy-coloring@v1"] && /thick, smooth, consistent black outlines/.test(rejected.jobs[0].prompt) && /no decorative page border/.test(rejected.jobs[0].prompt), "Bold & Easy uses the reviewed corrected prompt");
const approved = planPreviews(STYLE_PRESETS, { "magical-watercolor": { ...entry({ status: "approved", by: "human", at: "t" }), styleVersion: 1 } }, { only: ["magical-watercolor"] });
ok(approved.jobs.length === 0, "an approved preview is never planned again without --force");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
