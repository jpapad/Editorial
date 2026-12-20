// Phase 1E.7 — zero-cost replay of the quality engine over the EXISTING live-benchmark pictures.
// No provider is called, nothing is regenerated: it reads the PNGs already on disk, runs the deterministic
// checks (engine qc-2026.12.1, thresholds fixed before this replay and NOT tuned on its results), and writes
// docs/pagewright-2/benchmark/qc-replay/{replay.json, findings.md, overlays.png}.
//
// Run: node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json scripts/qc-benchmark-replay.mts
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { decodePng } from "../src/lib/pngDecode";
import { editorialFindings, inspectImage, HEURISTICS } from "../src/lib/imageInspection";
import { placementGeometry, type PxRect } from "../src/lib/editorialGeometry";
import { continuityChecklist } from "../src/lib/continuityReview";
import { coloringFindings, downscalePixels, CALIBRATION } from "../src/lib/coloringProfile";
import { REVIEW_ENGINE_VERSION, initialState, openFindings, type Finding } from "../src/lib/qualityReview";
import { proposeStoryboard, approveClean, continuityReport, type DirectedPage } from "../src/lib/artDirection";
import { classifyProviderError } from "../src/lib/providerFailure";
import { getTrimSize } from "../src/utils/trimSizes";
import { liveBibleV4 } from "../tests/staging/live-benchmark-fixture";
import { STORY_1D } from "../tests/unit/fixtures/fox-bible";

const root = process.cwd();
const bench = (...p: string[]) => path.join(root, "docs/pagewright-2/benchmark", ...p);
const out = bench("qc-replay");
fs.mkdirSync(out, { recursive: true });

const TRIM = "8.5x8.5";
const bible = liveBibleV4();
const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
// The same deterministic planning as the live runner (tests/staging/live-benchmark.mts): pure, no I/O.
const proposed = proposeStoryboard(pages, bible, { category: "picture-book", trim: TRIM, age: "3-5", bible: null });
const castIds = ["pip", "moss", "wren"];
const storyboard = approveClean(proposed, continuityReport({ storyboard: proposed, bible, pages, cast: castIds, sheets: new Set(castIds) }));

type Item = { id: string; file: string; page: number; arm: "legacy" | "directed" | "final" | "sheet"; ratio: string; requestedSize?: "4K" };
const items: Item[] = [
  ...[1, 2, 3].map((p) => ({ id: `L${p}`, file: `final/live/originals/L${p}-legacy.png`, page: p, arm: "legacy" as const, ratio: "1:1" })),
  ...[1, 2, 3].map((p) => ({ id: `N${p}`, file: `final/live/originals/N${p}-directed.png`, page: p, arm: "directed" as const, ratio: "1:1" })),
  { id: "N4", file: "final/live/originals/N4-directed.png", page: 4, arm: "directed", ratio: "16:9" },
  { id: "L4", file: "final/resume/originals/L4-legacy.png", page: 4, arm: "legacy", ratio: "16:9" },
  ...[5, 6].map((p) => ({ id: `L${p}`, file: `final/resume/originals/L${p}-legacy.png`, page: p, arm: "legacy" as const, ratio: "1:1" })),
  ...[5, 6].map((p) => ({ id: `N${p}`, file: `final/resume/originals/N${p}-directed.png`, page: p, arm: "directed" as const, ratio: "1:1" })),
  { id: "F2", file: "final/resume/originals/F2-final.png", page: 2, arm: "final", ratio: "1:1", requestedSize: "4K" },
  { id: "R1", file: "live/originals/R1-sheet-pip.png", page: 0, arm: "sheet", ratio: "3:2" },
  { id: "R2", file: "live/originals/R2-sheet-moss.png", page: 0, arm: "sheet", ratio: "3:2" },
  { id: "R3", file: "live/originals/R3-sheet-wren.png", page: 0, arm: "sheet", ratio: "3:2" },
];

const pick = (f: Finding) => ({ code: f.code, category: f.category, result: f.result, method: f.method, severity: f.severity, message: f.message, ...(f.evidence ? { evidence: f.evidence } : {}) });
const results: Record<string, unknown>[] = [];
const hashes: { id: string; arm: string; dHash: string }[] = [];
const overlays: { id: string; file: string; w: number; h: number; zone: PxRect | null; fold: PxRect | null; safe: PxRect | null; visible: PxRect | null }[] = [];

for (const it of items) {
  const bytes = new Uint8Array(fs.readFileSync(bench(it.file)));
  const sha = crypto.createHash("sha256").update(bytes).digest("hex");
  const dec = decodePng(bytes);
  if (!dec.ok) throw new Error(`${it.id}: ${dec.reason}`);
  const png = dec.png;
  const category = it.arm === "sheet" ? "sheet" : "picture-book";
  const sp = pages[it.page - 1];
  const scene = it.arm === "legacy" || it.page === 0 ? null : storyboard.scenes.find((s) => s.page === it.page) ?? null;
  // Both arms are laid out the same way (the page's own layout words); the directed arm's composition comes from its scene.
  const placement =
    category === "sheet" || !sp
      ? null
      : placementGeometry({ imageWidth: png.width, imageHeight: png.height, trimId: TRIM, layout: sp.layout as never, textPlace: sp.textPlace as never, composition: scene?.composition });
  // Duplicates are compared within the same arm, as a book would be (the final F2 joins the directed book).
  const book = it.arm === "final" ? "directed" : it.arm;
  const inspected = inspectImage({
    bytes,
    pixels: png,
    header: { width: png.width, height: png.height },
    category,
    stage: it.arm === "sheet" ? "reference" : it.arm === "final" ? "final" : "draft",
    meta: it.requestedSize ? ({ requestedSize: it.requestedSize, requestedQuality: "high" } as never) : null,
    expectedRatio: it.ratio,
    placement,
    others: hashes.filter((h) => h.arm === book).map((h) => ({ subject: h.id, dHash: h.dHash })),
  });
  if (inspected.dHash) hashes.push({ id: it.id, arm: book, dHash: inspected.dHash });
  const findings: Finding[] = [...inspected.findings];
  if (inspected.grid && placement) findings.push(...editorialFindings(inspected.grid, placement));
  if (category !== "sheet") findings.push(...continuityChecklist({ bible, scene, page: it.page, pageScene: sp?.scene, cast: sp?.cast }));
  results.push({
    id: it.id,
    arm: it.arm,
    page: it.page,
    file: it.file,
    sha256: sha,
    measured: `${png.width}x${png.height}`,
    placement: placement ? { layout: placement.layout, fit: placement.fit, ppi: placement.ppi, croppedShare: placement.croppedShare, gutterX: placement.gutterX } : null,
    state: initialState(findings),
    open: openFindings(findings).length,
    findings: findings.map(pick),
  });
  if (placement) overlays.push({ id: it.id, file: it.file, w: png.width, h: png.height, zone: placement.textZone, fold: placement.fold, safe: placement.safe, visible: placement.visible });
}

// F6: the attempt failed at the provider (Google 504 "Deadline expired"); there is no picture to inspect and it is NOT retried.
const f6Failure = classifyProviderError({ status: 504, message: "Deadline expired before operation could complete." });
results.push({ id: "F6", arm: "final", page: 6, file: null, generation: "failed", failure: f6Failure, state: "not_evaluated", open: 0, findings: [{ code: "generation.failed", result: "not_evaluated", method: "not_evaluated", message: "No picture was returned (provider 504); nothing to review. Not retried (brief)." }] });

// Bold & Easy samples (rejected previews): the coloring checks at the 3-5 / Bold & Easy profile on the 8.5" trim.
const require = createRequire(import.meta.url);
const sharp = require(path.join(root, "node_modules/sharp")) as unknown as (typeof import("sharp"))["default"];
const LONG_MM = (getTrimSize(TRIM).widthPt / 72) * 25.4;
for (const name of ["bold-easy-coloring@v1.png", "bold-easy-coloring@v1-r2.png"]) {
  const { data, info } = await sharp(bench(name)).flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
  const px = downscalePixels({ data, width: info.width, height: info.height, channels: info.channels as 3 | 4 });
  const r = coloringFindings({ pixels: px, age: "3-5", style: "bold-easy-coloring", printLongSideMm: LONG_MM, toTrim: true });
  results.push({ id: name.replace(".png", ""), arm: "coloring", page: 0, file: name, measured: `${info.width}x${info.height}`, state: initialState(r.findings), open: openFindings(r.findings).length, failed: r.findings.filter((f) => f.result === "failed").map((f) => f.code), findings: r.findings.map(pick) });
}

fs.writeFileSync(
  path.join(out, "replay.json"),
  JSON.stringify(
    {
      note: "Zero-cost replay: existing benchmark PNGs only; no provider call, no regeneration. Thresholds fixed before the replay (not tuned on these results).",
      engine: REVIEW_ENGINE_VERSION,
      heuristics: HEURISTICS,
      coloringCalibration: CALIBRATION,
      trim: TRIM,
      bible: "liveBibleV4 (tests/staging/live-benchmark-fixture.ts)",
      storyboard: "proposeStoryboard(STORY_1D, liveBibleV4) — the live runner's deterministic plan",
      results,
    },
    null,
    1,
  ),
);

// Overlay contact sheet: each page picture at 320 px with its text zone (amber), safe area (green), visible crop (blue) and fold (red).
const T = 320;
const tiles = await Promise.all(
  overlays.map(async (o) => {
    const s = T / Math.max(o.w, o.h);
    const w = Math.round(o.w * s), h = Math.round(o.h * s);
    const r = (q: PxRect | null, c: string, dash = "") => (q ? `<rect x="${q.x * s}" y="${q.y * s}" width="${q.w * s}" height="${q.h * s}" fill="none" stroke="${c}" stroke-width="2" ${dash ? `stroke-dasharray="${dash}"` : ""}/>` : "");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h + 22}"><rect y="${h}" width="${w}" height="22" fill="#111"/>${r(o.visible, "#3b82f6", "6 4")}${r(o.safe, "#22c55e")}${r(o.zone, "#f59e0b")}${r(o.fold, "#ef4444")}<text x="6" y="${h + 16}" font-family="sans-serif" font-size="14" fill="#fff">${o.id}</text></svg>`;
    const base = await sharp(bench(o.file)).resize(w, h).extend({ bottom: 22, background: "#111" }).png().toBuffer();
    return { input: await sharp(base).composite([{ input: Buffer.from(svg) }]).png().toBuffer(), w, h: h + 22 };
  }),
);
const cols = 4, cw = T + 8, ch = Math.max(...tiles.map((t) => t.h)) + 8;
await sharp({ create: { width: cols * cw, height: Math.ceil(tiles.length / cols) * ch, channels: 3, background: "#222" } })
  .composite(tiles.map((t, i) => ({ input: t.input, left: (i % cols) * cw + 4, top: Math.floor(i / cols) * ch + 4 })))
  .png()
  .toFile(path.join(out, "overlays.png"));

// A compact per-picture summary (the evidence table itself is written by hand in the report, against the human ground truth).
const lines = ["| id | measured | state | open | automatic/heuristic warnings & failures |", "|---|---|---|---|---|"];
for (const r of results as { id: string; measured?: string; state: string; open: number; findings: Finding[] }[]) {
  const bad = r.findings.filter((f) => (f.result === "failed" || f.result === "warning") && f.method !== "manual").map((f) => `${f.code} (${f.method}, ${f.result})`);
  lines.push(`| ${r.id} | ${r.measured ?? "—"} | ${r.state} | ${r.open} | ${bad.join("; ") || "—"} |`);
}
fs.writeFileSync(path.join(out, "findings.md"), `# QC replay — engine ${REVIEW_ENGINE_VERSION}\n\nGenerated by scripts/qc-benchmark-replay.mts (zero cost).\n\n${lines.join("\n")}\n`);
console.log(lines.join("\n"));
