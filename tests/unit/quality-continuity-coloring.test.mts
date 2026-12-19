// Pagewright 2.0, phases 1E.3–1E.4 — the continuity checklist (from the
// Visual Bible and the storyboard) and the coloring checks at print size.
// Synthetic only: the fox Bible fixture, drawn test canvases. The two real
// Bold & Easy pictures stay negatives (coloring-check.test.mts) and must
// still fail here. No network, no AI, no vision model.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { proposeStoryboard, type DirectedPage } from "../../src/lib/artDirection";
import { cleanBibleContent, freezeBible } from "../../src/lib/visualBible";
import { attachVisionSuggestions, continuityChecklist, NO_VISION_REVIEWER } from "../../src/lib/continuityReview";
import { BOLD_EASY_PROFILE, coloringFindings, coloringProfile, COLORING_PRINT_PROFILES, CALIBRATION } from "../../src/lib/coloringProfile";
import { COLORING_THRESHOLDS } from "../../src/lib/coloringCheck";
import { initialState, openFindings, type Finding } from "../../src/lib/qualityReview";
import { foxBible, STORY_1D } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};
const by = (fs_: Finding[], code: string) => fs_.find((f) => f.code === code);

// ---- 1. continuity checklist
const bible = cleanBibleContent(foxBible());
const snap = freezeBible("5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a", 1, bible);
const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
const sb = proposeStoryboard(pages, bible, { category: "picture-book", trim: "8.5x8.5", bible: { id: "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a", version: 1, fingerprint: snap.fingerprint } });
const s = (n: number) => sb.scenes[n - 1];

const p1 = continuityChecklist({ bible, scene: s(1), page: 1 });
ok(p1.length > 0 && p1.every((f) => f.method === "manual" && f.result === "not_evaluated"), "every continuity item is a manual check, not evaluated until a person answers — pixels never decide identity");
ok(Boolean(by(p1, "char.pip.identity")) && Boolean(by(p1, "char.pip.fixed.the-notched-left-ear")), "Pip's identity and the notched left ear come from the Bible", p1.map((f) => f.code).join(","));
ok(by(p1, "char.pip.fixed.the-notched-left-ear")!.observability === "may_be_hidden", "a small fixed trait may be hidden by the pose: 'obscured' is a valid answer");
ok(/Exactly 1 character/.test(by(p1, "char.count")!.message), "how many characters: exactly the storyboard's cast (one Pip, no duplicates)");
ok(!p1.some((f) => f.code.startsWith("char.moss")), "only the characters in this picture are checked");
ok(initialState(p1) === "needs_review" && openFindings(p1).length === p1.length, "an unanswered checklist keeps the page in review — missing evidence never passes");

const p6 = continuityChecklist({ bible, scene: s(6), page: 6 });
ok(/Exactly 3 characters \(Pip, Moss, Wren\)/.test(by(p6, "char.count")!.message), "the soup page: exactly Pip, Moss and Wren — a duplicated Wren is a 'wrong' answer here", by(p6, "char.count")?.message);
ok(Boolean(by(p6, "char.moss.fixed.the-round-spectacles")), "Moss's spectacles are on Moss's list");
const lantern6 = by(p6, "state.lantern");
ok(Boolean(lantern6) && /lit, glowing warm amber/.test(lantern6!.message), "the lantern is expected lit on page 6 (approved state from page 4)", lantern6?.message);
const p2 = continuityChecklist({ bible, scene: s(2), page: 2 });
const before = by(p2, "state.lantern");
ok(Boolean(before) && /NOT yet lit/.test(before!.message) && (before!.evidence as { notYet?: string }).notYet === "lit, glowing warm amber", "…and on page 2 the lantern is expected NOT yet lit (the change starts on page 4)", before?.message ?? p2.map((f) => f.code).join(","));
ok(by(p6, "char.pip.colors") !== undefined && !by(continuityChecklist({ bible, scene: s(6), page: 6, coloring: true }), "char.pip.colors"), "colour expectations are left out of a coloring page");
ok(continuityChecklist({ bible: null, scene: s(1), page: 1 }).length === 0, "no Bible: nothing to compare against — continuity simply isn't evaluated");
const legacy = continuityChecklist({ bible, scene: null, page: 3, pageScene: "Pip hops across the stepping stones of the creek", cast: ["pip"] });
ok(Boolean(by(legacy, "char.pip.identity")) && legacy.some((f) => f.code.startsWith("env.")), "without a storyboard the page's own cast and words are used");
ok(p6.every((f) => f.code.length <= 80), "codes fit the database's limit");

// a future vision reviewer: suggestions only
ok(!NO_VISION_REVIEWER.configured, "no vision reviewer is configured in phase 1E");
let threw = false;
try { await NO_VISION_REVIEWER.review({ image: { data: new Uint8Array(), mimeType: "image/png" }, references: [], checklist: p1 }); } catch { threw = true; }
ok(threw, "calling it sends nothing and says so");
const suggested = attachVisionSuggestions(p1, [{ code: "char.pip.fixed.the-notched-left-ear", answer: "missing", explanation: "left ear looks whole" }], "test");
const notch = by(suggested, "char.pip.fixed.the-notched-left-ear")!;
ok(notch.result === "needs_human" && (notch.evidence as { suggestion: { answer: string } }).suggestion.answer === "missing" && !("confidence" in (notch.evidence as object)), "a suggestion never fails or passes an item: it asks a person, and carries no invented confidence");
const answered = attachVisionSuggestions([{ ...notch, result: "passed", human: { answer: "present", at: "t" } }], [{ code: notch.code, answer: "missing", explanation: "x" }], "test");
ok(answered[0].result === "passed", "a person's answer is never replaced by a suggestion");

// ---- 2. coloring checks at print size
const canvas = (W = 1200, H = 1200) => ({ data: new Uint8Array(W * H * 3).fill(255), width: W, height: H, channels: 3 as const });
type C = ReturnType<typeof canvas>;
const rect = (c: C, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number] = [0, 0, 0]) => {
  for (let y = Math.max(0, y0); y < Math.min(c.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(c.width, x1); x++) { const i = (y * c.width + x) * 3; c.data[i] = rgb[0]; c.data[i + 1] = rgb[1]; c.data[i + 2] = rgb[2]; }
};
const box = (c: C, x0: number, y0: number, x1: number, y1: number, t: number) => { rect(c, x0, y0, x1, y0 + t); rect(c, x0, y1 - t, x1, y1); rect(c, x0, y0, x0 + t, y1); rect(c, x0, y0 + 0, x0 + t, y1); rect(c, x1 - t, y0, x1, y1); };
/** A bold easy page: three big shapes, 14 px lines (≈2.5 mm on an 8.5×11 page's long side… scaled below). */
const easy = () => { const c = canvas(); box(c, 200, 200, 640, 1000, 14); box(c, 700, 300, 1000, 800, 14); rect(c, 200, 560, 640, 574); return c; };
const LONG_MM = 279.4; // 8.5 × 11 in, the long side
const e1 = coloringFindings({ pixels: easy(), age: "3-5", style: "bold-easy-coloring", printLongSideMm: LONG_MM, toTrim: true });
const auto = e1.findings.filter((f) => f.method !== "manual");
ok(auto.every((f) => f.result === "passed"), "a synthetic bold easy page passes every measured check for ages 3–5 (Bold & Easy profile)", JSON.stringify(auto.filter((f) => f.result !== "passed").map((f) => [f.code, f.message])));
ok(e1.findings.some((f) => f.code === "coloring.recognisable" && f.method === "manual" && f.result === "not_evaluated"), "recognisability and closed contours stay a person's check");
ok(e1.findings.every((f) => f.method === "manual" || (f.evidence as { calibration?: string }).calibration === CALIBRATION), "every measured finding says it is preliminary (synthetic fixtures only)");
const strokeMm = (by(e1.findings, "coloring.stroke_print")!.evidence as { strokeMm: number }).strokeMm;
ok(strokeMm > 3 && strokeMm < 3.6, "line weight is measured in mm on paper (14 px of 1200 on 279.4 mm ≈ 3.3 mm)", String(strokeMm));

// line weight depends on the printed size and the age
const fine = canvas(); box(fine, 200, 200, 640, 1000, 5); box(fine, 700, 300, 1000, 800, 5);
const fineYoung = coloringFindings({ pixels: fine, age: "3-5", printLongSideMm: LONG_MM });
const fineOld = coloringFindings({ pixels: fine, age: "9+", printLongSideMm: LONG_MM });
ok(by(fineYoung.findings, "coloring.stroke_print")!.result === "failed" && by(fineOld.findings, "coloring.stroke_print")!.result === "passed", "≈1.2 mm lines: too thin for ages 3–5, fine for 9+ at print size");
ok(by(fineOld.findings, "coloring.line_weight")!.result === by(fineYoung.findings, "coloring.line_weight")!.result, "the base check's own line threshold is unchanged by the age (never relaxed)");
const smallPrint = coloringFindings({ pixels: easy(), age: "3-5", printLongSideMm: 100 });
ok(by(smallPrint.findings, "coloring.stroke_print")!.result === "failed", "the same picture printed small: its lines become too thin");

// small regions in mm²
const cells = easy();
for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) box(cells, 720 + x * 40, 320 + y * 40, 720 + x * 40 + 40, 320 + y * 40 + 40, 10);
const cellsR = coloringFindings({ pixels: cells, age: "3-5", printLongSideMm: LONG_MM });
ok(by(cellsR.findings, "coloring.small_regions_print")!.result === "failed", "30 small cells: too many small areas for ages 3–5", by(cellsR.findings, "coloring.small_regions_print")!.message);
ok(by(coloringFindings({ pixels: cells, age: "9+", printLongSideMm: LONG_MM }).findings, "coloring.small_regions_print")!.result === "passed", "…acceptable for 9+");

// negatives from the base check
const tinted = easy(); rect(tinted, 720, 320, 980, 780, [60, 120, 220]);
ok(by(coloringFindings({ pixels: tinted, age: "6-8", printLongSideMm: LONG_MM }).findings, "coloring.color")!.result === "failed", "colour fails");
const grey = easy(); rect(grey, 230, 230, 610, 540, [160, 160, 160]);
ok(by(coloringFindings({ pixels: grey, age: "6-8", printLongSideMm: LONG_MM }).findings, "coloring.shading")!.result === "failed", "grey shading fails");
const blackFill = easy(); rect(blackFill, 730, 330, 970, 770);
ok(by(coloringFindings({ pixels: blackFill, age: "6-8", printLongSideMm: LONG_MM }).findings, "coloring.solid_black")!.result === "failed", "a solid black fill fails");
const framed = easy(); box(framed, 20, 20, 1180, 1180, 14);
ok(by(coloringFindings({ pixels: framed, age: "6-8", printLongSideMm: LONG_MM }).findings, "coloring.border")!.result === "failed", "a frame round the page fails");
const nearCut = easy(); box(nearCut, 15, 200, 300, 600, 14);
const nc = coloringFindings({ pixels: nearCut, age: "6-8", printLongSideMm: LONG_MM, toTrim: true });
ok(by(nc.findings, "coloring.margin_print")!.result === "warning", "lines inside the 12.7 mm safe margin: a warning they may be trimmed", by(nc.findings, "coloring.margin_print")!.message);
const dusty = easy(); for (let i = 0; i < 20; i++) rect(dusty, 100 + i * 50, 1100, 102 + i * 50, 1102);
ok(by(coloringFindings({ pixels: dusty, age: "6-8", printLongSideMm: LONG_MM }).findings, "coloring.specks")!.result === "warning", "stray ink specks are found");

// profiles only get stricter
const be = coloringProfile("9+", "bold-easy-coloring");
ok(be.minStrokeMm >= BOLD_EASY_PROFILE.minStrokeMm && be.maxSmallRegions <= BOLD_EASY_PROFILE.maxSmallRegions && be.minStrokeMm >= COLORING_PRINT_PROFILES["9+"].minStrokeMm, "Bold & Easy is at least as strict as its own profile, whatever the age");
ok(COLORING_THRESHOLDS.BOLD_STROKE_REL === 0.006 && COLORING_THRESHOLDS.TINY_REGIONS_MAX === 60 && COLORING_THRESHOLDS.COLOR_SHARE_MAX === 0.001 && COLORING_THRESHOLDS.GRAY_SHARE_MAX === 0.003, "the phase-1B thresholds are unchanged");

// ---- 3. the real rejected Bold & Easy samples stay negatives
const require = createRequire(import.meta.url);
const root = process.cwd();
const bench = (f: string) => path.join(root, "docs/pagewright-2/benchmark", f);
type Sharp = (p: string) => { flatten: (o: object) => { raw: () => { toBuffer: (o: object) => Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }> } } };
let sharp: Sharp | null = null;
try { sharp = require(path.join(root, "node_modules/sharp")); } catch { /* reported below */ }
if (sharp && fs.existsSync(bench("bold-easy-coloring@v1.png")) && fs.existsSync(bench("bold-easy-coloring@v1-r2.png"))) {
  for (const name of ["bold-easy-coloring@v1.png", "bold-easy-coloring@v1-r2.png"]) {
    const { data, info } = await sharp(bench(name)).flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
    const r = coloringFindings({ pixels: { data, width: info.width, height: info.height, channels: info.channels as 3 | 4 }, age: "3-5", style: "bold-easy-coloring", printLongSideMm: LONG_MM, toTrim: true });
    const failed = r.findings.filter((f) => f.result === "failed").map((f) => f.code);
    ok(failed.length >= 2 && failed.includes("coloring.small_regions_print"), `${name} (rejected) still fails — ${failed.join(", ")}`, failed.join(","));
  }
} else ok(false, "the Bold & Easy benchmark samples and sharp are available");

console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
