// Pagewright 2.0, phase 1E.2 — technical inspection and review records.
// Synthetic pictures only (built here with zlib): no stored benchmark image,
// no network, no AI. What is checked: the PNG decoder, the measured checks
// (format, size, shape, requested vs delivered size, blank, transparency,
// duplicates, outer bands, print resolution), the real page placement of a
// delivered picture, and the review rules (missing evidence is never a pass,
// hard failures can't be approved or overridden, approvals don't travel).
import { deflateSync } from "node:zlib";
import { decodePng } from "../../src/lib/pngDecode";
import { editorialFindings, inspectImage, makeGrid, outerBands, sniffFormat } from "../../src/lib/imageInspection";
import { clipToImage, placementGeometry } from "../../src/lib/editorialGeometry";
import { applyDecision, assetOwner, assetSha, bookProgress, cleanFindings, finalGate, initialState, mergeFindings, openFindings, resultFromAnswer, reviewStatus, REVIEW_ENGINE_VERSION, type Finding } from "../../src/lib/qualityReview";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};
const near = (a: number, b: number, eps = 0.6) => Math.abs(a - b) <= eps;

// ---- a tiny PNG encoder (tests only)
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const v of b) c = t[(c ^ v) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(CRC(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** RGBA pixels → PNG (colour type 6, or 2 when `rgb`), every row with filter `filter` (0 none, 1 sub, 2 up). */
function encodePng(w: number, h: number, px: (x: number, y: number) => [number, number, number, number], opts: { rgb?: boolean; filter?: 0 | 1 | 2; palette?: boolean } = {}): Uint8Array {
  const ch = opts.palette ? 1 : opts.rgb ? 3 : 4;
  const raw = Buffer.alloc(h * (1 + w * ch));
  const pal: number[][] = [];
  for (let y = 0; y < h; y++) {
    const f = opts.filter ?? 0;
    raw[y * (1 + w * ch)] = f;
    for (let x = 0; x < w; x++) {
      const p = px(x, y);
      let vals: number[];
      if (opts.palette) {
        let i = pal.findIndex((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2]);
        if (i < 0) { i = pal.length; pal.push([p[0], p[1], p[2]]); }
        vals = [i];
      } else vals = p.slice(0, ch);
      vals.forEach((v, c) => {
        const at = y * (1 + w * ch) + 1 + x * ch + c;
        const left = x > 0 ? px(x - 1, y) : null;
        const up = y > 0 ? px(x, y - 1) : null;
        const lv = opts.palette ? 0 : left ? left[c] : 0;
        const uv = opts.palette ? 0 : up ? up[c] : 0;
        raw[at] = (v - (f === 1 ? lv : f === 2 ? uv : 0)) & 0xff;
      });
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = opts.palette ? 3 : opts.rgb ? 2 : 6;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
  if (opts.palette) parts.push(chunk("PLTE", Uint8Array.from(pal.flat())));
  parts.push(chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0)));
  return new Uint8Array(Buffer.concat(parts));
}
const decode = (b: Uint8Array) => {
  const r = decodePng(b);
  if (!r.ok) throw new Error(r.reason);
  return r.png;
};

// ---- 1. PNG decoder
const scene = (x: number, y: number): [number, number, number, number] => [(x * 7) & 255, (y * 5) & 255, ((x + y) * 3) & 255, 255];
for (const filter of [0, 1, 2] as const) {
  const p = decode(encodePng(40, 30, scene, { filter }));
  const i = (17 * 40 + 23) * 4;
  ok(p.width === 40 && p.height === 30 && p.data[i] === ((23 * 7) & 255) && p.data[i + 1] === ((17 * 5) & 255) && p.data[i + 3] === 255, `decodes RGBA exactly (row filter ${filter})`);
}
const rgb = decode(encodePng(10, 10, scene, { rgb: true }));
ok(rgb.colorType === 2 && !rgb.hasAlphaChannel && rgb.data[3] === 255, "decodes RGB without alpha as opaque");
const pal = decode(encodePng(8, 8, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255]), { palette: true }));
ok(pal.colorType === 3 && pal.data[0] === 255 && pal.data[7 * 4 + 2] === 255, "decodes a palette picture");
ok(!decodePng(new Uint8Array([1, 2, 3])).ok, "not a PNG: an explained failure");
const good = encodePng(20, 20, scene);
const broken = good.slice(0, good.length - 30);
ok(!decodePng(broken).ok, "a truncated PNG fails — never made-up pixels");
ok(!decodePng(good, 100).ok, "a picture over the pixel limit is refused, not decoded");

// ---- 2. format sniffing
ok(sniffFormat(good) === "png" && sniffFormat(new Uint8Array([0xff, 0xd8, 0xff, 0])) === "jpeg" && sniffFormat(new Uint8Array(20)) === null, "format from the bytes, not the file name");

// ---- 3. measured checks
const big = (w: number, h: number, px = scene) => {
  const bytes = encodePng(w, h, px);
  const png = decode(bytes);
  return { bytes, pixels: png, header: { width: w, height: h } };
};
const by = (fs: Finding[], code: string) => fs.find((f) => f.code === code)!;
const busy = big(1344, 768);
const r1 = inspectImage({ ...busy, category: "picture-book", stage: "final", meta: { requestedSize: "1K", requestedQuality: "high" } as never, expectedRatio: "16:9" });
ok(by(r1.findings, "tech.format").result === "passed" && by(r1.findings, "tech.decode").result === "passed", "a good PNG: format and decode pass");
ok(by(r1.findings, "tech.ratio").result === "passed" && by(r1.findings, "tech.ratio").evidence?.delivered === 1.75 && by(r1.findings, "tech.ratio").evidence?.off === 0.016, "16:9 asked, 1344×768 delivered: the real shape (1.75:1, 1.6 % off) is measured and recorded — inside the 3 % tolerance", JSON.stringify(by(r1.findings, "tech.ratio")));
ok(by(inspectImage({ ...busy, category: "picture-book", stage: "final", expectedRatio: "1:1" }).findings, "tech.ratio").result === "failed", "a 1:1 page asked, a wide picture delivered: failed");
ok(by(r1.findings, "tech.size_tier").result === "passed", "1K asked, 1K delivered: passes");
const asked4k = inspectImage({ ...busy, category: "picture-book", stage: "final", meta: { requestedSize: "4K", requestedQuality: "high" } as never });
ok(by(asked4k.findings, "tech.size_tier").result === "failed" && /never labelled 4K/.test(by(asked4k.findings, "tech.size_tier").message), "4K asked, 1344 px delivered: failed and never called 4K");
const small = big(400, 300);
const rs = inspectImage({ ...small, category: "picture-book", stage: "final" });
ok(by(rs.findings, "tech.dimensions").result === "failed" && by(rs.findings, "tech.dimensions").hard === true, "a picture under 512 px is a hard failure");
const blank = big(600, 600, () => [250, 250, 250, 255]);
const rb = inspectImage({ ...blank, category: "picture-book", stage: "final" });
ok(by(rb.findings, "tech.blank").result === "failed" && by(rb.findings, "tech.blank").hard === true, "a flat empty picture is a hard failure");
const holes = big(600, 600, (x, y) => [...scene(x, y).slice(0, 3), x < 60 ? 0 : 255] as [number, number, number, number]);
ok(by(inspectImage({ ...holes, category: "picture-book", stage: "final" }).findings, "tech.transparency").result === "warning", "transparent pixels in a book page: a warning (prints as paper)");
ok(by(inspectImage({ ...holes, category: "sheet", stage: "reference" }).findings, "tech.transparency").result === "passed", "…allowed on a reference sheet");
const header = inspectImage({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2]), pixels: null, header: { width: 2048, height: 1152 }, category: "picture-book", stage: "final" });
ok(by(header.findings, "tech.decode").result === "not_evaluated" && ["tech.blank", "tech.transparency", "tech.duplicate", "tech.outer_band"].every((c) => by(header.findings, c).result === "not_evaluated"), "a JPEG (header only): the pixel checks are NOT EVALUATED — never passed");
const junk = inspectImage({ bytes: new Uint8Array([1, 2, 3]), pixels: null, header: null, category: "picture-book", stage: "final" });
ok(by(junk.findings, "tech.format").hard === true && by(junk.findings, "tech.decode").result === "failed", "unreadable bytes: hard failures");

// duplicates
const twin = inspectImage({ ...busy, category: "picture-book", stage: "final", others: [{ subject: "page:2", dHash: r1.dHash! }] });
ok(by(twin.findings, "tech.duplicate").result === "warning" && /page:2/.test(by(twin.findings, "tech.duplicate").message), "the same picture twice in a book: flagged as a near-duplicate (heuristic)");
const other = big(1344, 768, (x, y) => [(y * 9) & 255, (x * 2) & 255, 128, 255]);
const r2 = inspectImage({ ...other, category: "picture-book", stage: "final", others: [{ subject: "page:1", dHash: r1.dHash! }] });
ok(by(r2.findings, "tech.duplicate").result === "passed", "a different picture is not a duplicate");
ok(by(r1.findings, "tech.duplicate").method === "heuristic", "duplicates are labelled a heuristic");

// outer band: a picture of a book on a flat backdrop
const mock = big(1344, 768, (x, y) => (x < 120 || x > 1224 || y < 80 || y > 688 ? [120, 90, 70, 255] : scene(x, y)));
const fullPlace = placementGeometry({ imageWidth: 1344, imageHeight: 768, trimId: "8.25x6", layout: "full", textPlace: "top" });
const rm = inspectImage({ ...mock, category: "picture-book", stage: "final", placement: fullPlace });
ok(by(rm.findings, "tech.outer_band").result === "warning" && by(rm.findings, "tech.outer_band").method === "heuristic" && /mock-up/.test(by(rm.findings, "tech.outer_band").message), "a flat coloured band on all sides of a full-bleed page: 'possibly a mock-up' (heuristic warning)");
ok(by(inspectImage({ ...busy, category: "picture-book", stage: "final", placement: fullPlace }).findings, "tech.outer_band").result === "passed", "full-bleed art without a band: passes");
const bands = outerBands(makeGrid(mock.pixels));
ok(bands.depth.every((d) => d > 0.05), "the band depth is measured on every side", JSON.stringify(bands.depth));

// ---- 4. placement on the real page
const sq = placementGeometry({ imageWidth: 1344, imageHeight: 768, trimId: "8.5x8.5", layout: "full", textPlace: "top" });
ok(sq.fit === "cover" && sq.boxPt.w === 630 && near(sq.ptPerPx, 0.8203125, 1e-6) && sq.ppi === 87, "1344×768 on an 8.5″ full page with bleed: 630 pt box, 87 ppi", JSON.stringify({ k: sq.ptPerPx, ppi: sq.ppi }));
ok(near(sq.visible.x, 288) && near(sq.visible.w, 768) && sq.croppedShare === 0.429, "…the sides are cropped: 768 of 1344 px wide visible (42.9 % cut off)", JSON.stringify(sq.visible));
ok(near(sq.trim!.x, 288 + 9 / 0.8203125) && near(sq.safe!.x, 288 + 45 / 0.8203125), "trim and safe lines in picture pixels (9 pt bleed, 36 pt margin)");
ok(Boolean(sq.textZone) && near(sq.textZone!.y, 0) && near(sq.textZone!.x, 288), "the text zone follows the visible part of the picture, not the picture's own frame", JSON.stringify(sq.textZone));
const sp = placementGeometry({ imageWidth: 1344, imageHeight: 768, trimId: "8.5x8.5", layout: "spread", textPlace: "left" });
ok(sp.boxPt.w === 1242 && sp.ppi === 77 && near(sp.gutterX!, 672), "a spread: 1242 × 630 pt box, 77 ppi, the fold exactly at the picture's centre (672 px)", JSON.stringify({ ppi: sp.ppi, g: sp.gutterX }));
ok(Boolean(sp.fold) && sp.fold!.x < 672 && sp.fold!.x + sp.fold!.w > 672, "…and the fold band straddles it");
const fr = placementGeometry({ imageWidth: 1344, imageHeight: 768, trimId: "8.5x11", layout: "framed", textPlace: "bottom" });
ok(fr.fit === "contain" && fr.croppedShare === 0 && fr.ppi === 179 && fr.textZone === null && fr.trim === null, "framed: fitted inside the box (nothing cropped), 179 ppi, the words outside the picture", JSON.stringify({ ppi: fr.ppi }));
ok(clipToImage({ x: -10, y: -10, w: 30, h: 30 }, 100, 100)!.w === 20 && clipToImage({ x: 200, y: 0, w: 5, h: 5 }, 100, 100) === null, "rectangles are clipped to the picture");

// print resolution as a finding
const res = inspectImage({ ...busy, category: "picture-book", stage: "final", placement: sq });
ok(by(res.findings, "tech.resolution").result === "failed" && by(res.findings, "tech.resolution").evidence?.ppi === 87, "87 ppi on a final: failed (below 150)");
ok(by(inspectImage({ ...busy, category: "picture-book", stage: "draft", placement: sq }).findings, "tech.resolution").result === "passed", "…on a draft it is only noted (the final is drawn in high quality)");
ok(by(res.findings, "tech.crop").result === "warning", "42.9 % cropped: a warning to check nothing important is lost");

// ---- 5. editorial heuristics
const calmTop = big(1344, 768, (x, y) => (y < 300 ? [200, 220, 240, 255] : scene(x, y)));
const g1 = makeGrid(calmTop.pixels);
const ed1 = editorialFindings(g1, sq);
const tz = by(ed1, "edit.text_zone");
ok(tz.result === "passed" && tz.method === "heuristic" && !/\breadable\b(?! still)/i.test(tz.message.replace("Readability still has to be judged", "")), "a calm sky behind the words: passes as a heuristic, and never says 'readable'", tz.message);
const ed2 = editorialFindings(makeGrid(busy.pixels), sq);
ok(by(ed2, "edit.text_zone").result === "warning", "detail behind the words: a heuristic warning");
ok(ed2.some((f) => f.code === "edit.typography" && f.result === "not_evaluated") && ed2.some((f) => f.code === "edit.mockup" && f.method === "manual"), "drawn-in lettering and mock-ups are left to a person (not evaluated by pixels)");
const edSpread = editorialFindings(makeGrid(busy.pixels), sp);
const gut = by(edSpread, "edit.gutter");
ok(gut.result === "needs_human" && gut.method === "manual", "evenly busy art: the fold is no busier than the rest — still left to a person's eye (a face in the gutter isn't measurable)", JSON.stringify(gut));
const foldBusy = big(1344, 768, (x, y) => (Math.abs(x - 672) < 120 ? scene(x, y) : [180, 200, 160, 255]));
const gut2 = by(editorialFindings(makeGrid(foldBusy.pixels), sp), "edit.gutter");
ok(gut2.result === "warning" && gut2.method === "heuristic", "detail concentrated on the fold: a heuristic warning", JSON.stringify(gut2));

// ---- 6. review rules
const sha = "c".repeat(64), owner = "22222222-2222-4222-8222-222222222222";
const asset = `book-images/${owner}/${sha}.png`;
ok(assetSha(asset) === sha && assetOwner(asset) === owner && assetSha("book-images/x/y.png") === null, "the hash and owner come from the picture's id");
const manual: Finding = { code: "char.pip.mark", category: "character", result: "not_evaluated", severity: "major", method: "manual", message: "Pip's notch" };
const passed: Finding = { code: "tech.decode", category: "technical", result: "passed", severity: "info", method: "automatic", message: "ok" };
const hard: Finding = { code: "tech.blank", category: "technical", result: "failed", severity: "critical", method: "automatic", hard: true, message: "empty" };
const warn: Finding = { code: "edit.text_zone", category: "editorial", result: "warning", severity: "major", method: "heuristic", message: "busy" };
ok(initialState([passed]) === "unreviewed" && initialState([passed, manual]) === "needs_review", "an unanswered manual check makes a review 'needs review' — missing evidence is never a pass");
ok(openFindings([{ ...manual, human: { answer: "obscured", at: "t" }, result: "not_evaluated" }]).length === 0 && resultFromAnswer("obscured", manual) === "not_evaluated", "'obscured' closes the item but does not pass it (obscured ≠ missing)");
ok(resultFromAnswer("missing", manual) === "failed" && resultFromAnswer("present", manual) === "passed", "'missing' fails, 'present' passes");
ok(!applyDecision({ state: "needs_review", findings: [hard] }, { decision: "approve", reason: "fine by me" }).ok, "a hard failure can't be approved, even with a reason");
ok(!applyDecision({ state: "needs_review", findings: [hard] }, { decision: "override", findingCode: "tech.blank", reason: "ignore" }).ok, "…nor overridden");
ok(!applyDecision({ state: "needs_review", findings: [warn] }, { decision: "approve" }).ok && applyDecision({ state: "needs_review", findings: [warn] }, { decision: "approve", reason: "the words go in a box" }).ok, "open findings: approve needs a reason");
ok(!applyDecision({ state: "needs_review", findings: [warn] }, { decision: "override", findingCode: "edit.text_zone" }).ok, "an override needs a reason");
ok(applyDecision({ state: "needs_review", findings: [passed] }, { decision: "approve" }).ok, "nothing open: approve without a reason");
ok(!applyDecision({ state: "needs_review", findings: [] }, { decision: "request_correction" }).ok && applyDecision({ state: "needs_review", findings: [] }, { decision: "request_correction", findingCode: "char.pip.mark" }).ok, "a correction says what to correct");
const merged = mergeFindings([{ ...manual }, { ...warn }, { ...hard }], [{ ...manual, human: { answer: "present", at: "t" } }, { ...warn, overridden: { reason: "boxed text", at: "t" } }, { ...hard, overridden: { reason: "x", at: "t" } }]);
ok(merged[0].result === "passed" && Boolean(merged[1].overridden) && !merged[2].overridden, "re-inspection keeps manual answers and overrides — but never an override on a hard failure");
const review = { imageSha256: sha, bible: { id: "b", version: 2, fingerprint: "f" }, storyboard: null, engineVersion: REVIEW_ENGINE_VERSION };
ok(reviewStatus(review, { assetId: asset, bible: { id: "b", version: 2, fingerprint: "f" }, storyboard: null }) === "current", "same picture, same versions: the review is current");
ok(reviewStatus(review, { assetId: asset.replace(sha, "d".repeat(64)), bible: review.bible, storyboard: null }) === "other_image", "a corrected picture doesn't inherit the approval");
ok(reviewStatus(review, { assetId: asset, bible: { id: "b", version: 3, fingerprint: "g" }, storyboard: null }) === "stale_versions", "a new Bible version makes the review stale");
ok(reviewStatus({ ...review, engineVersion: "qc-old" }, { assetId: asset, bible: review.bible, storyboard: null }) === "stale_engine", "an older engine version is marked");
const prog = bookProgress([
  { review: { state: "approved", findings: [passed] }, current: true },
  { review: { state: "approved", findings: [passed] }, current: false },
  { review: { state: "needs_review", findings: [warn] }, current: true },
  { review: null, current: false },
]);
ok(prog.approved === 1 && prog.unreviewed === 2 && prog.open === 1, "book progress: an approval for an older picture counts as unreviewed", JSON.stringify(prog));
ok(finalGate(prog).warn && !finalGate(prog).block, "unreviewed pages warn");
ok(finalGate(bookProgress([{ review: { state: "correction_requested", findings: [] }, current: true }])).block && finalGate(bookProgress([{ review: { state: "needs_review", findings: [hard] }, current: true }])).block, "a requested correction or a hard failure blocks the final approval");
const cleaned = cleanFindings([passed, { code: 5 }, "x", { ...manual, result: "excellent" }]);
ok(cleaned.length >= 1 && cleaned.every((f) => typeof f.code === "string") && !cleaned.some((f) => (f.result as string) === "excellent"), "malformed findings don't survive a round trip", JSON.stringify(cleaned));

console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
