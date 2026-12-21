// Phase 2 — the editorial design engine: geometry and units, typesetting (Greek and English), the layout families,
// applying layouts (overrides kept, nothing silently lost), suggestions, layout checks and the design system.
// Pure functions with a deterministic stand-in for the browser's text measuring (per-character widths); the real
// canvas measurement is exercised in tests/staging/browser-editorial.test.mts.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "unit-test-anon-key";
import { getTrimSize, trimOrientation, TRIM_SIZES } from "../../src/utils/trimSizes";
import { GUTTER_PT, interiorSpace, objectRect, pageZones, rectInside, SAFE_MARGIN_PT, TEXT_MARGIN_PT } from "../../src/utils/pageGeometry";
import { effectivePpi, formatLength, mmToPt, previewScale, ptToMm, ptToPx, pxToPt } from "../../src/utils/units";
import { cssFont, fitSize, graphemes, typeset, type Measure } from "../../src/utils/typeset";
import { themeValues, bibleAccents, cleanDesign, contrastNeeded, contrastRatio, DESIGN_PRESETS, layoutOf, makeDesign, MIN_SIZE, uncoveredCharacters, withAccents } from "../../src/lib/typography";
import { LAYOUT_FAMILIES, layoutFamily, layoutsFor, placeArt, COLORING_MARGIN_PT, type LayoutInput } from "../../src/lib/editorialLayouts";
import { applyLaidOut, commitPlans, contentFromPage, manualOverrides, planLayout } from "../../src/lib/applyLayout";
import { suggestLayouts } from "../../src/lib/layoutSuggestions";
import { checkLayout, summarise } from "../../src/lib/layoutQuality";
import type { BookPage, TextData } from "../../src/types/editor";
import { FONT_OPTIONS } from "../../src/components/editor/kidFonts";
import type { Finding } from "../../src/lib/qualityReview";

let failed = 0;
let passed = 0;
const ok = (cond: boolean, name: string, detail: unknown = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) <= eps;

// A deterministic stand-in for canvas measureText: per-character widths as fractions of the size.
const NARROW = new Set([..."il.,:;'!|ΙιΪϊ"]);
const WIDE = new Set([..."mwMWΜΩΨΦωψφ@"]);
const measure: Measure = (text, font) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16);
  const bold = /\s(6|7|8|9)00\s/.test(font) ? 1.06 : 1;
  let w = 0;
  for (const ch of graphemes(text)) w += (ch === " " ? 0.28 : NARROW.has(ch) ? 0.28 : WIDE.has(ch) ? 0.82 : 0.56) * size;
  return w * bold;
};

console.log("── geometry and units");
ok(getTrimSize("a4").widthPt === 595 && getTrimSize("a4").heightPt === 842, "A4 is 595 × 842 pt (the editor's legacy canvas)");
ok(near(ptToMm(595), 209.9, 0.1) && near(ptToMm(842), 297.0, 0.1), "A4 in mm: 210 × 297 (to 0.1 mm)");
ok(trimOrientation("8.5x8.5") === "square" && trimOrientation("a4-landscape") === "landscape" && trimOrientation("8.5x11") === "portrait" && trimOrientation("11x8.5") === "landscape", "portrait, landscape and square formats");
ok(TRIM_SIZES.filter((t) => t.id === "8.5x11" || t.id === "8.5x8.5" || t.id === "6x9").length === 3, "existing KDP trims unchanged");
ok(near(mmToPt(25.4), 72) && near(ptToPx(72, 300), 300) && near(pxToPt(300, 300), 72), "pt ↔ mm ↔ px conversions");
ok(formatLength(612, "in") === "8.5 in" && formatLength(595, "mm") === "209.9 mm", "formatted lengths");
ok(near(effectivePpi({ width: 1024, height: 1024 }, { width: 612, height: 612 }), 120.47, 0.05), "effective ppi: a 1024 px picture over 8.5 in = 120.5 ppi");
ok(near(effectivePpi({ width: 4096, height: 4096 }, { width: 612, height: 612 }, { width: 2048, height: 2048 }), 240.94, 0.05), "effective ppi counts only the cropped part shown");
ok(near(previewScale({ width: 612, height: 792 }, { width: 400, height: 400 }, 0), 400 / 792), "preview scale fits the page into the viewport");
const digital = interiorSpace("8.5x8.5", false);
const print = interiorSpace("8.5x8.5", true);
const zd = pageZones(digital);
ok(zd.bleed === 0 && zd.gutter === null && zd.trim.left === 0, "a digital page has no bleed and no gutter (nothing print-specific is required)");
ok(zd.safe.left === SAFE_MARGIN_PT && zd.text.left === SAFE_MARGIN_PT + TEXT_MARGIN_PT, "zones nest: trim ⊇ safe ⊇ text");
const zp = pageZones(print, { side: "left" });
ok(zp.bleed === 9 && zp.trim.left === 9 && zp.gutter !== null && near(zp.gutter!.right, zp.trim.right) && near(zp.gutter!.left, zp.trim.right - GUTTER_PT), "a print left-hand page: bleed outside, the gutter on its inner (right) edge");
const zr = pageZones(print, { side: "right" });
ok(zr.gutter!.left === zr.trim.left && zr.text.left >= zr.gutter!.right, "a right-hand page: gutter on the left, the text area clear of it");
ok(rectInside(objectRect({ x: 10, y: 10, width: 20, height: 20, scaleX: -1, scaleY: 1 }), { left: -11, top: 0, right: 11, bottom: 40 }), "a flipped object's box is measured from its origin");

console.log("── typesetting (Greek and English)");
const body = { fontFamily: '"Literata", Georgia, serif', fontSize: 20, lineHeight: 1.3 };
const greek = "Κάθε πρωί ο Πιπ άνοιγε την στρογγυλή πράσινη πόρτα.";
const g = typeset(greek, [], body, 300, measure);
ok(g.lines.length >= 2 && g.lines.every((l) => l.width <= 300 + 0.01), "Greek paragraph wraps within the width");
ok(g.lines.map((l) => l.words.map((w) => w.text).join(" ")).join(" ") === greek, "every Greek word (with its accent) is kept, in order");
const accents = "ΆΈΉΊΌΎΏ άέήίόύώ ϊΐϋΰ";
ok(typeset(accents, [], body, 1000, measure).lines[0].words.map((w) => w.text).join(" ") === accents, "Greek accents, tonos and dialytika survive setting");
ok(graphemes("ΐ").length === 1 && graphemes("ΐ".normalize("NFD")).length === 1, "a Greek letter with combining accents counts as one character (letter spacing, breaking)");
const upper = "ΚΑΘΕ ΠΡΩΙ Ο ΠΙΠ ΑΝΟΙΓΕ ΤΗΝ ΠΟΡΤΑ";
ok(typeset(upper, [], body, 260, measure).lines.length >= 2, "Greek uppercase wraps like lowercase");
const mixed = "Ο Pip είπε «Hello, Moss!» — και γέλασαν (μαζί).";
const m = typeset(mixed, [], body, 280, measure);
ok(m.lines.flatMap((l) => l.words.map((w) => w.text)).join(" ") === mixed, "mixed Greek/English text and punctuation («», —, ()) keep their order");
const long = typeset("Ένα υπερκαλιφραγκιλιστικεξπιαλιδοσιουσοειδέστατο λουλούδι", [], body, 160, measure);
ok(long.brokenWords.length === 1 && long.lines.every((l) => l.width <= 160 + 0.01), "a word too long for the line is broken by character and reported", long.brokenWords);
const para = typeset("First line.\nSecond paragraph.", [], { ...body, paragraphSpacing: 12 }, 400, measure);
ok(para.lines.length === 2 && near(para.height, 20 * 1.3 * 2 + 12), "multiline paragraphs: explicit breaks kept, paragraph spacing added between them");
const spaced = typeset("ABC", [], { ...body, letterSpacing: 2 }, 400, measure);
ok(near(spaced.lines[0].width, measure("ABC", cssFont(body)) + 6), "letter spacing adds after every character (as the canvas draws it)");
const padded = typeset("Hi", [], { ...body, padding: 10, align: "center" }, 200, measure);
ok(near(padded.height, 20 * 1.3 + 20) && padded.lines[0].x > 10, "padding is inside the box");
const middle = typeset("Hi", [], { ...body, verticalAlign: "middle" }, 200, measure, 100);
ok(near(middle.lines[0].y, (100 - 26) / 2 + 13), "vertical alignment centres the block in the box height");
ok(cssFont({ fontFamily: "Comfortaa", fontSize: 18, fontWeight: 700, italic: true }) === "italic 700 18px Comfortaa", "the CSS font string carries weight and style");
const story = "Αλλά σήμερα το Φανάρι της Λάμψης δεν ήθελε να φέξει, όσο κι αν το κουνούσε ο Πιπ.";
const fit = fitSize(story, [], body, { width: 200, height: 50 }, 18, measure);
ok(fit.size >= 18, "fitting never goes below the minimum size", fit.size);
ok(!fit.fits, "…and reports that the words don't fit instead of shrinking further");
const fit2 = fitSize(story, [], { ...body, fontSize: 24 }, { width: 420, height: 160 }, 18, measure);
ok(fit2.fits && fit2.size <= 24 && fit2.size >= 18, "text that fits is set at the largest size that fits", fit2.size);

console.log("── design system");
ok(DESIGN_PRESETS.length >= 4 && DESIGN_PRESETS.every((p) => p.make("3-5").styles.body.fontSize >= MIN_SIZE["3-5"].body), "presets set body text at or above the age minimum");
const d35 = makeDesign("classic-storybook", "3-5");
const d9 = makeDesign("classic-storybook", "9+");
ok(d35.styles.body.fontSize > d9.styles.body.fontSize, "body size follows the reader's age");
ok(makeDesign("coloring-plain", "6-8").styles.body.color === "#000000" && makeDesign("coloring-plain", "6-8").frame.kind === "none", "the coloring preset is black on white, no frames");
ok(near(contrastRatio("#000000", "#ffffff")!, 21) && near(contrastRatio("#777777", "#ffffff")!, 4.48, 0.02), "WCAG contrast ratios");
ok(contrastNeeded(24) === 3 && contrastNeeded(14, 700) === 3 && contrastNeeded(14) === 4.5, "WCAG thresholds by size and weight");
ok(uncoveredCharacters("Γεια σου", '"Fredoka", "Comic Sans MS", cursive').length > 0, "missing glyphs: Greek in a Latin-only face (declared coverage)");
ok(uncoveredCharacters("Γεια σου! «Pip» — €5", '"Literata", Georgia, serif').length === 0, "a Greek-capable face covers Greek, Latin, punctuation and €");
ok(uncoveredCharacters("Hi 🦊", '"Literata", Georgia, serif').join("") === "🦊", "emoji are flagged in any text face");
ok(bibleAccents({ identity: { palette: "warm amber #F2A541 and moss green #5c7d4e", colorRules: [] }, characters: [{ colors: ["rust orange"] }] }).join(",") === "#f2a541,#5c7d4e", "Bible accents: only colours named in hex; words are never turned into colours");
ok(withAccents(d35, []).colors.accent === d35.colors.accent && withAccents(d35, ["#123456"]).colors.accent[0] === "#123456", "accents are replaced only when the Bible has some");

console.log("── layout families");
let n = 0;
const base = (over: Partial<LayoutInput> = {}): LayoutInput => ({ space: interiorSpace("8.5x8.5", false), design: d35, age: "3-5", content: {}, measure, newId: (k) => `${k}-${++n}`, ...over });
const square = { src: "https://x.test/sq.png", width: 1024, height: 1024 };
const wide = { src: "https://x.test/wide.png", width: 1344, height: 768 };
const words = { text: "Κάθε πρωί ο Πιπ άνοιγε την στρογγυλή πράσινη πόρτα.", lang: "el" };
const pb = layoutsFor("picture-book");
const rectsOverlapLocal = (a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
ok(pb.length === 8 && "ABCDEFGH".split("").every((l) => pb.some((f) => f.letter === l)), "eight picture-book families (A–H)");
ok(layoutsFor("cover").length === 3 && layoutsFor("matter").length === 7 && layoutsFor("coloring").length === 2, "3 cover, 7 front/back matter and 2 coloring families");
ok(new Set(LAYOUT_FAMILIES.map((f) => f.id)).size === LAYOUT_FAMILIES.length && LAYOUT_FAMILIES.every((f) => f.version >= 1), "unique, versioned family ids");
for (const fam of LAYOUT_FAMILIES) {
  const r = fam.place(base({ content: { ...words, title: "Το Φανάρι της Λάμψης", heading: "Τέλος", ...(fam.needsArt ? { art: fam.id === "pb.panorama" ? wide : square } : {}) } }));
  const objs = r.pages.flatMap((p) => p.objects);
  const space = interiorSpace("8.5x8.5", false);
  const textsInside = objs.filter((o) => o.kind === "text").every((o) => rectInside(objectRect(o), pageZones(space).safe));
  const stampsOk = objs.filter((o) => o.kind === "stamp").every((s) => {
    const src = s.kind === "stamp" && s.crop ? s.crop : fam.id === "pb.panorama" ? wide : square;
    return Math.abs(s.width / s.height / (src.width / src.height) - 1) < 0.005;
  });
  ok(r.pages.length === fam.pages && r.pages.every((p) => p.editorial.layout === fam.id && p.editorial.version === fam.version), `${fam.id}: ${fam.pages} page(s), each recording its layout and version`);
  ok(textsInside, `${fam.id}: every text box inside the safe area`);
  ok(stampsOk, `${fam.id}: pictures keep their exact proportions`);
}
const a = layoutFamily("pb.full-art")!.place(base({ content: { ...words, art: square } }));
const aText = a.pages[0].objects.find((o) => o.slot === "text") as TextData;
ok(aText.role === "storyText" && aText.textStyle === "body" && aText.fontSize >= MIN_SIZE["3-5"].body && aText.lang === "el", "full-page layout: the words are the story text, in the body style, at a readable size");
ok(a.pages[0].objects.some((o) => o.slot === "panel"), "full-page layout: words sit on a panel in a safe band");
ok(a.notes.every((x) => x.code !== "art.crop"), "a square picture on a square page is not cropped");
const aWide = layoutFamily("pb.full-art")!.place(base({ content: { ...words, art: wide } }));
const crop = aWide.notes.find((x) => x.code === "art.crop");
const st = aWide.pages[0].objects.find((o) => o.slot === "art");
ok(Boolean(crop) && crop!.level === "approval" && st?.kind === "stamp" && Boolean(st.crop) && st.src === wide.src, "filling a square page with a wide picture is a non-destructive crop that needs approval (the source is unchanged)");
const b = layoutFamily("pb.image-above")!.place(base({ content: { ...words, art: square } }));
const bArt = b.pages[0].objects.find((o) => o.slot === "art")!;
const bText = b.pages[0].objects.find((o) => o.slot === "text")!;
ok(objectRect(bArt).bottom <= objectRect(bText).top, "image above: the words are entirely below the picture (no overlap)");
const c = layoutFamily("pb.text-above")!.place(base({ content: { ...words, art: square } }));
ok(objectRect(c.pages[0].objects.find((o) => o.slot === "text")!).bottom <= objectRect(c.pages[0].objects.find((o) => o.slot === "art")!).top, "text above: the words are entirely above the picture");
const e = layoutFamily("pb.art-text-spread")!.place(base({ space: interiorSpace("8.5x8.5", true), content: { ...words, art: square } }));
ok(e.pages.length === 2 && e.pages[0].objects.some((o) => o.slot === "art") && e.pages[1].objects.some((o) => o.slot === "text") && !e.pages[0].objects.some((o) => o.kind === "text"), "illustration and text spread: the picture page carries no words, the facing page holds them");
const g1 = layoutFamily("pb.panorama")!.place(base({ content: { ...words, art: wide } }));
const gArt = g1.pages[0].objects.find((o) => o.slot === "art")!;
ok(near(gArt.width, 612, 0.5) && !(gArt.kind === "stamp" && gArt.crop) && objectRect(gArt).bottom <= objectRect(g1.pages[0].objects.find((o) => o.slot === "text")!).top, "panorama on one page: the wide picture spans the page width, uncropped, the words below it");
const g2 = layoutFamily("pb.panorama")!.place(base({ space: interiorSpace("8.5x8.5", true), params: { span: "spread" }, content: { ...words, art: wide } }));
ok(g2.pages.length === 2 && g2.notes.some((x) => x.code === "spread.gutter"), "panorama across a spread: two pages and a fold warning");
const h = layoutFamily("pb.text-only")!.place(base({ content: { text: words.text, heading: "Κεφάλαιο 1" } }));
ok(h.pages[0].objects.every((o) => o.kind === "text") && h.pages[0].objects.length === 2, "text-only page: a heading and the words, nothing else");
const over = layoutFamily("pb.image-above")!.place(base({ content: { text: Array(14).fill(words.text).join(" "), art: square } }));
const overText = over.pages[0].objects.find((o) => o.slot === "text") as TextData;
ok(over.notes.some((x) => x.code === "text.overflow") && overText.fontSize === MIN_SIZE["3-5"].body, "too many words: set at the minimum readable size and reported — never smaller");
const cv = layoutFamily("cover.full-art")!.place(base({ content: { title: "Το Φανάρι της Λάμψης", subtitle: "Μια ιστορία για τον Πιπ", author: "", series: "Οι φίλοι του δάσους", art: square } }));
const cvObjs = cv.pages[0].objects;
ok(cv.pages[0].isCover === true && cvObjs.some((o) => o.slot === "title" && o.kind === "text" && o.text === "Το Φανάρι της Λάμψης") && cvObjs.some((o) => o.slot === "series") && cvObjs.some((o) => o.slot === "subtitle"), "cover: real editable title, subtitle and series text over the separately stored art");
ok(!cvObjs.some((o) => o.slot === "author"), "cover: no author line is invented when none is given");
const cvNoTitle = layoutFamily("cover.framed")!.place(base({ content: { art: square } }));
ok(cvNoTitle.notes.some((x) => x.code === "cover.title_missing") && cvNoTitle.pages[0].objects.some((o) => o.kind === "text" && o.text === "[Title]"), "cover without a title: a bracketed placeholder and a warning");
const band = layoutFamily("cover.band")!.place(base({ content: { title: "Pip", art: square } }));
const bandTitle = band.pages[0].objects.find((o) => o.slot === "title") as TextData;
ok((contrastRatio(bandTitle.fill, d35.colors.accent[0]) ?? 0) >= 3, "title band: the title colour is chosen to read on the band (WCAG large text)");
const cp = layoutFamily("matter.copyright")!.place(base({ content: {} }));
ok(cp.notes.some((x) => x.code === "matter.empty") && (cp.pages[0].objects[0] as TextData).text.startsWith("[") && !/©|ISBN|\d{4}/.test((cp.pages[0].objects[0] as TextData).text), "copyright page: a placeholder, never invented names, years, ISBNs or legal text");
const tp = layoutFamily("matter.title")!.place(base({ content: { title: "Pip", author: "Ελένη Π." } }));
ok(tp.pages[0].objects.some((o) => o.slot === "author" && o.kind === "text" && o.text === "Ελένη Π."), "title page: the author's name as the user wrote it");
const col = layoutFamily("coloring.full")!.place(base({ design: makeDesign("coloring-plain", "6-8"), age: "6-8", content: { art: { src: "https://x.test/line.png", width: 1184, height: 864 } } }));
const colArt = col.pages[0].objects.find((o) => o.slot === "art")!;
const czone = pageZones(interiorSpace("8.5x8.5", false), { safeMarginPt: COLORING_MARGIN_PT });
ok(col.pages[0].objects.length === 1 && col.pages[0].background?.color === "#ffffff" && col.pages[0].inColor === false && rectInside(objectRect(colArt), czone.safe), "coloring page: the outline picture alone, on white, inside 0.6 in margins, not in colour");
const colT = layoutFamily("coloring.titled")!.place(base({ design: makeDesign("coloring-plain", "6-8"), age: "6-8", content: { title: "Χρωμάτισε τον Πιπ!", art: square } }));
ok((colT.pages[0].objects.find((o) => o.slot === "title") as TextData).fill === "#000000", "coloring title: plain black letters");
const pa = placeArt(square, { left: 0, top: 0, right: 600, bottom: 300 }, "cover", "s1", { x: 0.5, y: 0.2 });
ok(pa.stamp.crop!.y === 0 && near(pa.stamp.crop!.width / pa.stamp.crop!.height, 2, 0.01), "a cover crop can keep the part around a chosen focus (top here)");

console.log("── applying layouts (overrides kept, nothing lost)");
const page = (over: Partial<BookPage> = {}): BookPage => ({ id: "p1", pageNumber: 1, space: interiorSpace("8.5x8.5", false), lines: [], objects: [], ...over });
const legacy = page({ objects: [
  { kind: "stamp", id: "art1", src: square.src, x: -10, y: -10, width: 632, height: 632, rotation: 0, scaleX: 1, scaleY: 1, label: "page 2", pastMargin: true },
  { kind: "stamp", id: "glow1", src: "data:image/png;base64,AAA", x: 50, y: 400, width: 500, height: 150, rotation: 0, scaleX: 1, scaleY: 1, label: "glow", pastMargin: true, locked: true },
  { kind: "text", id: "t1", text: words.text, fontFamily: '"Literata", Georgia, serif', fontSize: 30, align: "center", fill: "#222", isDragging: false, x: 60, y: 420, width: 490, height: 80, rotation: 0, scaleX: 1, scaleY: 1, role: "storyText" },
  { kind: "text", id: "num", text: "2", fontFamily: "Arial", fontSize: 10, align: "center", fill: "#222", isDragging: false, x: 300, y: 590, width: 12, height: 10, rotation: 0, scaleX: 1, scaleY: 1, role: "pageNumber", repeatId: "pn" },
  { kind: "shape", id: "star", shapeKind: "star", fill: "#fc0", stroke: "#000", strokeWidth: 1, x: 500, y: 40, width: 40, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
] });
const hv = contentFromPage(legacy);
ok(hv.content.text === words.text && hv.artSrcNeedingSize === square.src && hv.consumed.includes("art1") && hv.consumed.includes("t1") && hv.consumed.includes("glow1") && !hv.consumed.includes("num") && !hv.consumed.includes("star"), "a free page offers its story words and main picture; page numbers and the user's own objects are not taken");
hv.content.art = { ...hv.content.art!, width: 1024, height: 1024 };
const plan = planLayout(legacy, layoutFamily("pb.image-above")!, { space: legacy.space!, design: d35, age: "3-5", measure, newId: (k) => `${k}-${++n}` }, {}, hv, () => "new-page");
const p1 = plan.pages[0];
ok(p1.objects.some((o) => o.id === "num") && p1.objects.some((o) => o.id === "star") && !p1.objects.some((o) => o.id === "art1" || o.id === "t1" || o.id === "glow1"), "applying keeps the page number and the user's star, and replaces the old picture and words");
ok(p1.editorial?.layout === "pb.image-above" && p1.thumbnailDataUrl === undefined && (p1.objects.find((o) => o.slot === "text") as TextData).text === words.text, "the page records its layout; its words are carried over exactly");
ok(legacy.objects.length === 5 && legacy.editorial === undefined, "the original page object is not mutated (undo keeps it)");
// Manual override: the user moves the words; re-applying another layout keeps them where the user put them.
const moved: BookPage = { ...p1, objects: p1.objects.map((o) => (o.slot === "text" ? { ...o, y: o.y + 30, text: "Νέες λέξεις." } : o)) };
ok(manualOverrides(moved).length === 1, "a moved slot object is detected as a manual override");
const hv2 = contentFromPage(moved);
ok(hv2.content.text === "Νέες λέξεις." && !hv2.consumed.includes(moved.objects.find((o) => o.slot === "text")!.id), "re-reading the page: edited words win; the moved box is not taken over");
const plan2 = planLayout(moved, layoutFamily("pb.text-above")!, { space: legacy.space!, design: d35, age: "3-5", measure, newId: (k) => `${k}-${++n}` }, {}, hv2, () => "x");
const movedText = moved.objects.find((o) => o.slot === "text")!;
ok(plan2.report.keptOverrides.includes(movedText.id) && plan2.pages[0].objects.filter((o) => o.slot === "text").length === 1 && plan2.pages[0].objects.some((o) => o.id === movedText.id), "re-layout keeps the user's moved words (no duplicate, nothing silently overwritten)");
const plan3 = planLayout(moved, layoutFamily("pb.text-above")!, { space: legacy.space!, design: d35, age: "3-5", measure, newId: (k) => `${k}-${++n}` }, {}, contentFromPage(moved), () => "x", { reset: true });
ok(!plan3.pages[0].objects.some((o) => o.id === movedText.id) && plan3.pages[0].objects.some((o) => o.slot === "text" && o.kind === "text" && o.text === "Νέες λέξεις."), "reset (explicit) re-places the slot, still with the user's edited words");
const sp = planLayout(p1, layoutFamily("pb.art-text-spread")!, { space: legacy.space!, design: d35, age: "3-5", measure, newId: (k) => `${k}-${++n}` }, { artSide: "left" }, contentFromPage(p1), () => "p1b");
const book = commitPlans([page({ id: "p0" }), p1, page({ id: "p9", pageNumber: 3 })], [sp]);
ok(book.length === 4 && book.map((p) => p.id).join(",") === "p0,p1,p1b,p9" && book.every((p, i) => p.pageNumber === i + 1), "a two-page layout inserts the facing page and renumbers the book");
let threw = false;
try { planLayout(legacy, layoutFamily("pb.full-art")!, { space: legacy.space!, design: d35, age: "3-5", measure }, {}, contentFromPage(legacy), () => "x"); } catch { threw = true; }
ok(threw, "a picture whose size isn't known is never laid out by guesswork");
const bgPage = page({ background: { image: square.src } });
const hb = contentFromPage(bgPage);
ok(hb.fromBackground === true && hb.content.art?.src === square.src, "a page whose picture is its background offers it as the main picture");
hb.content.art = { ...hb.content.art!, width: 1024, height: 1024 };
const bgDone = applyLaidOut(bgPage, layoutFamily("pb.framed")!.place({ space: bgPage.space!, design: d35, age: "3-5", measure, content: hb.content }).pages[0], hb).page;
ok(!bgDone.background?.image && bgDone.objects.some((o) => o.slot === "art" && o.kind === "stamp" && o.src === square.src), "…and the layout moves it into the framed picture (not duplicated behind)");

console.log("── suggestions (the benchmark's layout problems)");
const fz = (code: string, result: Finding["result"], method: Finding["method"], evidence: Record<string, unknown> = {}): Finding => ({ code, category: "editorial", result, severity: "major", method, message: code, evidence });
const pageSq = { width: 612, height: 612 };
// N2 (text over Pip and the lantern): the review warned about the text zone (heuristic, 123% edge density).
const n2 = suggestLayouts({ art: square, page: pageSq, frame: { layout: "full", textPlace: "bottom" }, findings: [fz("edit.text_zone", "warning", "heuristic", { busy: 0.025, edgeRatio: 1.23 })], hasText: true });
ok(n2[0]?.layout === "pb.image-above" && n2[0].basis === "heuristic" && !n2[0].crops && n2.every((s) => s.requiresApproval), "N2: busy text zone → words below the picture (heuristic, no crop, needs approval)");
// N4 (a 16:9 picture planned as a spread, lantern on the fold): wide picture + gutter needs a person.
const n4 = suggestLayouts({ art: wide, page: pageSq, frame: { layout: "spread", textPlace: "left" }, findings: [fz("edit.gutter", "needs_human", "manual", { edgeRatio: 1.04 }), fz("edit.text_zone", "warning", "heuristic")], hasText: true });
ok(n4[0]?.layout === "pb.panorama" && n4[0].params.span === "page" && n4[0].basis === "automatic" && !n4[0].crops, "N4: a 16:9 picture → single-page panorama (exact shape, no fold, no crop)");
ok(n4.some((s) => s.layout === "pb.full-art" && s.crops), "N4: filling the page with it is offered only as an explicit crop");
// N5 (effects in the text zone) — the 1E heuristic passed it (calm, 26%): no measured basis → no layout change claimed.
const n5auto = suggestLayouts({ art: square, page: pageSq, frame: { layout: "full", textPlace: "top" }, findings: [fz("edit.text_zone", "passed", "heuristic", { edgeRatio: 0.26 })], hasText: true });
ok(n5auto.length === 0, "N5: the heuristic missed it, so nothing is suggested automatically (no invented reason)");
// N6 (detailed art in the text area) — the heuristic warned (89%).
const n6 = suggestLayouts({ art: square, page: pageSq, frame: { layout: "full", textPlace: "top" }, findings: [fz("edit.text_zone", "warning", "heuristic", { edgeRatio: 0.89 })], hasText: true });
ok(n6.some((s) => s.layout === "pb.art-text-spread"), "N6: busy text area → picture page + facing text page is offered");
const mock = suggestLayouts({ art: square, page: pageSq, findings: [{ ...fz("edit.mockup", "not_evaluated", "manual"), human: { answer: "wrong", at: "2026-12-19" } }], hasText: true });
ok(mock[0]?.layout === "pb.framed" && mock[0].basis === "manual", "a person's answer (mock-up) is reported as a manual basis");
ok(suggestLayouts({ art: null, page: pageSq, findings: null, hasText: true }).length === 0, "nothing to go on → no suggestion");

console.log("── layout checks (kept apart from image reviews)");
const sizes = { [square.src]: { width: 1024, height: 1024 }, [wide.src]: { width: 1344, height: 768 } };
const chk = (p: BookPage, age: "3-5" | "6-8" | "9+" = "3-5", extra: Partial<Parameters<typeof checkLayout>[0]> = {}) => checkLayout({ page: p, space: p.space!, age, measure, sizes, ...extra });
const good = chk(p1);
ok(!good.some((x) => x.result === "failed" || x.result === "warning") && good.some((x) => x.code.startsWith("layout.resolution") && x.result === "passed"), "a laid-out page passes its checks (the page number may sit in the margin; the framed 1K picture is ~220 ppi)", good.filter((x) => x.result !== "passed").map((x) => x.code));
const fullPage: BookPage = { ...page(), objects: a.pages[0].objects, editorial: a.pages[0].editorial };
ok(chk(fullPage).some((x) => x.code.startsWith("layout.resolution") && x.result === "warning" && (x.evidence as { ppi: number }).ppi === 120), "a 1K picture across a whole 8.5 in page: 120 ppi, a warning for digital PDF");
const tx = p1.objects.find((o) => o.slot === "text") as TextData;
const crammed: BookPage = { ...p1, objects: p1.objects.map((o) => (o.id === tx.id ? { ...tx, text: Array(10).fill(words.text).join(" ") } : o)) };
ok(chk(crammed).some((x) => x.code === `layout.text_overflow.${tx.id}` && x.result === "failed" && x.method === "automatic"), "overflowing words are a failed automatic finding (measured, not guessed)");
const clipped: BookPage = { ...p1, objects: p1.objects.map((o) => (o.id === tx.id ? { ...tx, x: 580 } : o)) };
ok(chk(clipped).some((x) => x.code === `layout.text_clipped.${tx.id}` && x.hard), "words past the page edge: clipped, a hard failure");
const tiny: BookPage = { ...p1, objects: p1.objects.map((o) => (o.id === tx.id ? { ...tx, fontSize: 12 } : o)) };
ok(chk(tiny).some((x) => x.code === `layout.min_size.${tx.id}`), "text below the age minimum (a user's choice) is reported");
const latin: BookPage = { ...p1, objects: p1.objects.map((o) => (o.id === tx.id ? { ...tx, fontFamily: '"Chewy", "Comic Sans MS", cursive' } : o)) };
ok(chk(latin).some((x) => x.code === `layout.missing_glyphs.${tx.id}` && x.result === "failed"), "Greek words in a Latin-only face: missing glyphs");
const pale: BookPage = { ...p1, objects: p1.objects.map((o) => (o.id === tx.id ? { ...tx, fill: "#e8e0d0" } : o)) };
ok(chk(pale).some((x) => x.code === `layout.contrast.${tx.id}` && x.result === "warning" && x.method === "automatic"), "pale words on the paper: a contrast warning (exact, WCAG)");
const onArt = a.pages[0].objects.map((o) => (o.slot === "panel" ? { ...o, fill: "rgba(255,255,255,0.2)" } : o));
const artPage: BookPage = { ...p1, objects: onArt, editorial: a.pages[0].editorial };
ok(chk(artPage).some((x) => x.code.startsWith("layout.contrast") && x.result === "not_evaluated"), "words over a picture with nothing sampled: contrast not evaluated (never assumed)");
ok(chk(artPage, "3-5", { sampleLuminance: () => 0.05 }).some((x) => x.code.startsWith("layout.contrast") && x.method === "heuristic" && x.result === "warning"), "…sampled dark under dark words: a heuristic warning");
const stretched: BookPage = { ...p1, objects: p1.objects.map((o) => (o.slot === "art" ? { ...o, width: o.width * 1.3 } : o)) };
ok(chk(stretched).some((x) => x.code.startsWith("layout.distortion") && x.hard), "a stretched picture is a hard failure");
const priv: BookPage = { ...p1, objects: p1.objects.map((o) => (o.slot === "art" && o.kind === "stamp" ? { ...o, src: `pw-private:book-private/11111111-2222-3333-4444-555555555555/${"a".repeat(64)}.png` } : o)) };
ok(chk(priv).some((x) => x.code.startsWith("layout.art_private") && x.result === "not_evaluated"), "a private picture is not inspected (only its owner sees it)");
const colPage: BookPage = { ...page(), objects: col.pages[0].objects, background: { color: "#ffffff" }, editorial: col.pages[0].editorial, inColor: false };
ok(!chk(colPage, "6-8", { sizes: { "https://x.test/line.png": { width: 1184, height: 864 } } }).some((x) => x.result === "failed"), "the coloring layout passes its own checks");
const colBad: BookPage = { ...colPage, background: { color: "#ffe4e1" }, objects: [...colPage.objects, { kind: "text", id: "red", text: "Hi", fontFamily: "Arial, Helvetica, sans-serif", fontSize: 20, align: "center", fill: "#cc0000", isDragging: false, x: 100, y: 60, width: 100, height: 30, rotation: 0, scaleX: 1, scaleY: 1 }] };
const cb = chk(colBad, "6-8", { sizes: { "https://x.test/line.png": { width: 1184, height: 864 } } });
ok(cb.some((x) => x.code === "layout.coloring_background") && cb.some((x) => x.code === "layout.coloring_text_colour.red"), "a coloring page that isn't black on white is flagged");
ok(summarise([good, chk(crammed)]).failed >= 1 && !("approved" in summarise([good])), "the book summary counts findings and never declares the book approved");
const e2 = layoutFamily("pb.art-text-spread")!.place(base({ space: interiorSpace("8.5x8.5", true), content: { ...words, art: square } }));
const right: BookPage = { ...page({ space: interiorSpace("8.5x8.5", true) }), objects: e2.pages[1].objects, background: e2.pages[1].background, editorial: e2.pages[1].editorial };
ok(!chk(right, "3-5", { side: "right" }).some((x) => x.code.startsWith("layout.text_gutter")), "the facing text page keeps its words out of the fold");

// Paragraph breaks are layout, not missing letters.
ok(uncoveredCharacters("Ένα ένα.\nΚι ο Πιπ\tχαμογέλασε.\r\n", FONT_OPTIONS.find((f) => f.label === "Literata")!.value).length === 0, "line breaks and tabs are never reported as missing glyphs");

// Placeholders in the reader's language (the editor passes its t()).
const cvEl = layoutFamily("cover.band")!.place({ ...base({ content: {} }), translate: (s: string) => ({ Title: "Τίτλος" })[s] ?? s });
ok(cvEl.pages[0].objects.some((o) => o.kind === "text" && o.text === "[Τίτλος]"), "a placeholder is shown in the reader's language when a translator is given");
const back = contentFromPage({ ...page(), objects: cvEl.pages[0].objects, editorial: cvEl.pages[0].editorial });
ok(!back.content.title, "a translated placeholder is still not read back as the title");

// ---- Phase 2.1 editorial themes: any story, any picture shape, every family.
{
  const stories = [
    { text: "A very small owl lived at the top of a very tall clock tower.", lang: "en" },
    { text: "Η μικρή χελώνα ΑΡΙΑΔΝΗ ήθελε να δει τη θάλασσα — μια μέρα, ξεκίνησε.\nΚαι δεν σταμάτησε.", lang: "el" },
  ];
  const shapes = [square, wide, { src: "https://x.test/tall.png", width: 768, height: 1344 }];
  const bad: string[] = [];
  for (const id of ["classic-storybook", "immersive", "modern-clean", "coloring-plain"]) {
    const design = makeDesign(id, "3-5");
    for (const fam of LAYOUT_FAMILIES) {
      for (const art of shapes) for (const st of stories) {
        const r = fam.place(base({ design, content: { ...st, title: "Ένας τίτλος", art } }));
        for (const pg of r.pages) {
          const pics = pg.objects.filter((o) => o.kind === "stamp" && o.slot === "art") as { width: number; height: number; crop?: { width: number; height: number }; x: number; y: number }[];
          for (const o of pics) {
            const shown = o.crop ? o.crop.width / o.crop.height : art.width / art.height;
            if (Math.abs(o.width / o.height - shown) > 0.01) bad.push(`${id}/${fam.id}: distorted`);
          }
          for (const t of pg.objects.filter((o) => o.kind === "text") as TextData[]) {
            const role = (t.textStyle ?? "body") as keyof typeof MIN_SIZE["3-5"];
            if (t.fontSize < Math.min(design.styles[role].fontSize, MIN_SIZE["3-5"][role])) bad.push(`${id}/${fam.id}: ${role} ${t.fontSize}pt below minimum`);
            const tr = objectRect(t);
            if (tr.left < -0.5 || tr.top < -0.5 || tr.right > 612.5 || tr.bottom > 612.5) bad.push(`${id}/${fam.id}: words off the page`);
          }
          // Ornaments never sit on a bare picture (only on the panel or fade that carries the words over it).
          const carried = pg.objects.some((x) => x.slot === "panel" || x.slot?.startsWith("scrim"));
          if (!carried) for (const o of pg.objects.filter((x) => x.slot?.startsWith("ornament"))) for (const pic of pics) if (rectsOverlapLocal(objectRect(o), objectRect(pic as never))) bad.push(`${id}/${fam.id}: ornament over the picture`);
        }
      }
    }
  }
  ok(bad.length === 0, "every theme × every family × three picture shapes × Greek and English: no distortion, nothing below the age minimum, no words off the page, no ornament on a bare picture", bad.slice(0, 6));
  const themes = ["classic-storybook", "immersive", "modern-clean"].map((id) => makeDesign(id, "3-5"));
  ok(new Set(themes.map((d) => `${d.colors.paper}|${layoutOf(d).cover}|${d.styles.title.fontFamily}|${layoutOf(d).margin}`)).size === 3, "the themes are visually distinct (paper, cover composition, title face, margins)");
  const imm = makeDesign("immersive", "3-5");
  const ia = layoutFamily("pb.image-above")!.place(base({ design: imm, content: { ...words, art: square } })).pages[0];
  const cl = layoutFamily("pb.image-above")!.place(base({ design: makeDesign("classic-storybook", "3-5"), content: { ...words, art: square } })).pages[0];
  const artH = (pg: typeof ia) => (pg.objects.find((o) => o.slot === "art") as { height: number }).height;
  ok(artH(ia) > artH(cl) && artH(cl) > 380, "the immersive theme gives the picture more of the page than the classic one (both well over half)", [artH(ia), artH(cl)]);
  const cov = layoutFamily("cover.full-art")!.place(base({ design: imm, content: { title: "Το φεγγάρι", art: square } })).pages[0];
  ok(cov.objects.some((o) => o.slot?.startsWith("scrim")) && !cov.objects.some((o) => o.slot === "panel"), "the immersive cover sets its title on a soft fade, not a box");
  const old = cleanDesign({ ...makeDesign("classic-storybook", "3-5"), layout: undefined });
  ok(old !== null && old.layout === undefined && layoutOf(old).margin === 36 && layoutOf(old).artShare === 0.66, "a design saved before themes keeps the phase 2 composition (no layout: the old defaults)");
  const back = cleanDesign(JSON.parse(JSON.stringify(imm)));
  ok(JSON.stringify(back?.layout) === JSON.stringify(imm.layout), "a theme's composition survives saving and loading");
  const junk = cleanDesign({ ...imm, layout: { margin: -50, artShare: 5, ornament: "<script>", cover: "x;drop", coverTitleScale: 99, scrim: "yes" } });
  ok(junk?.layout?.margin === 0 && junk.layout.artShare === 0.85 && junk.layout.ornament === "dots" && junk.layout.cover === "cover.full-art" && junk.layout.coverTitleScale === 1.8 && junk.layout.scrim === true, "a stored theme composition is clamped and validated");
  const ded = layoutFamily("matter.dedication")!.place(base({ design: makeDesign("classic-storybook", "3-5"), content: {} })).pages[0];
  ok(ded.objects.filter((o) => o.slot?.startsWith("ornament")).length === 2 && (ded.objects.find((o) => o.slot === "text") as TextData).text.startsWith("["), "the dedication is framed by the theme's ornaments, and still never filled in for you");
  // Re-theming a page whose words the user moved by hand: the place is theirs, the theme's face and colour follow the theme.
  const cls = makeDesign("classic-storybook", "3-5");
  const dLaid = layoutFamily("matter.dedication")!.place(base({ design: cls, content: { text: "Για τη Μαρία" } })).pages[0];
  const moved: BookPage = { ...page(), objects: dLaid.objects.map((o) => (o.slot === "text" ? { ...o, y: o.y + 48 } : o)), editorial: dLaid.editorial };
  const movedText = moved.objects.find((o) => o.slot === "text") as TextData;
  const reImm = layoutFamily("matter.dedication")!.place(base({ design: imm, content: { text: "Για τη Μαρία" } })).pages[0];
  const re = applyLaidOut(moved, reImm, contentFromPage(moved), { restyle: themeValues(imm) }).page;
  const kept = re.objects.find((o) => o.id === movedText.id) as TextData;
  ok(Boolean(kept) && kept.y === movedText.y && kept.fill === imm.styles.subtitle.color && kept.fontFamily === imm.styles.subtitle.fontFamily, "re-theming keeps a moved text box where the user put it, in the new theme's face and colour (readable on the new paper)", kept && [kept.y, movedText.y, kept.fill]);
  const own: BookPage = { ...moved, objects: moved.objects.map((o) => (o.id === movedText.id ? { ...o, fill: "#123456", fontFamily: "Comic Neue" } : o)) };
  const re2 = applyLaidOut(own, reImm, contentFromPage(own), { restyle: themeValues(imm) }).page.objects.find((o) => o.id === movedText.id) as TextData;
  ok(re2.fill === "#123456" && re2.fontFamily === "Comic Neue", "a colour and face the user chose by hand are left alone by a re-theme", [re2.fill, re2.fontFamily]);
  const plainRe = applyLaidOut(moved, reImm, contentFromPage(moved)).page.objects.find((o) => o.id === movedText.id) as TextData;
  ok(plainRe.fill === movedText.fill, "without a re-theme (a layout re-applied), a moved box is kept exactly as it is");
  // Marks follow the words' alignment: a left-set theme gets left-set ornaments.
  const mod = makeDesign("modern-clean", "3-5");
  const close = layoutFamily("matter.closing")!.place(base({ design: mod, content: { heading: "The End" } })).pages[0];
  const head = close.objects.find((o) => o.slot === "heading") as TextData;
  const marks = close.objects.filter((o) => o.slot?.startsWith("ornament"));
  ok(mod.styles.title.align === "left" && marks.length === 2 && marks.every((m) => Math.abs(m.x - head.x - (mod.styles.title.padding ?? 0)) < 1), "a left-set theme's closing ornaments line up with the left-set heading", marks.map((m) => m.x));
  const fade = layoutFamily("cover.full-art")!.place(base({ design: imm, content: { title: "Το φεγγάρι", art: square } })).pages[0].objects.filter((o) => o.slot?.startsWith("scrim"));
  ok(fade.length === 1 && (fade[0] as { gradient?: [number, string][] }).gradient!.length >= 4 && /,0\)$/.test((fade[0] as { gradient?: [number, string][] }).gradient!.at(-1)![1]), "the immersive fade is one smooth gradient that eases out to nothing (no bands)", fade.map((f) => f.slot));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
console.log("ALL PASSED");
