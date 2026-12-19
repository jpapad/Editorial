// Phase 3 digital PDF: the pure parts — colours, the book's web-font files and CSS matching, the plan of a
// page (what is written as PDF, what is drawn as an image), picture sizing, and the writer itself (a real
// PDF with PDFKit's Node build). When this Mac's own PDF reader is present (swift + Apple PDFKit), the
// written file is reopened by it: page count, sizes, and the Greek words found by search.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { backgroundIsVector, neededPixels, objectMatrix, parseColor, pictureKey, planPage, shapeIsVector, stampIsVector, writeDigitalPdf, type DigitalPdfPage } from "../../src/utils/digitalPdf";
import { chooseFace, cssFamilies, fileFor, matchWeight, parseCanvasFont, parseFontFaces, parseUnicodeRange } from "../../src/utils/webFonts";
import type { BookPage, PageObject, ShapeData, StampData, TextData } from "../../src/types/editor";

let failed = 0;
let passed = 0;
const ok = (cond: boolean, name: string, detail: unknown = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};

console.log("── colours");
ok(JSON.stringify(parseColor("#b5523b")) === JSON.stringify({ rgb: [181, 82, 59], a: 1 }), "#rrggbb");
ok(JSON.stringify(parseColor("#fff")?.rgb) === "[255,255,255]" && parseColor("#00000080")!.a > 0.49 && parseColor("#00000080")!.a < 0.51, "#rgb and #rrggbbaa");
ok(JSON.stringify(parseColor("rgba(16, 24, 38, 0.78)")) === JSON.stringify({ rgb: [16, 24, 38], a: 0.78 }) && parseColor("rgb(1 2 3 / 50%)")!.a === 0.5, "rgb() and rgba(), comma and space forms");
ok(parseColor("transparent")!.a === 0 && parseColor("white")!.rgb[0] === 255, "named colours");
ok(parseColor("hsl(10, 50%, 50%)") === null && parseColor("url(#x)") === null, "what the export can't read is null (that part is drawn as an image)");

console.log("── the book's web fonts (Google Fonts stylesheet)");
const CSS = `
/* greek */
@font-face { font-family: 'Literata'; font-style: normal; font-weight: 500; font-display: swap; src: url(https://fonts.gstatic.com/s/literata/v1/lit-greek.woff2) format('woff2'); unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF; }
/* latin */
@font-face { font-family: 'Literata'; font-style: normal; font-weight: 500; font-display: swap; src: url(https://fonts.gstatic.com/s/literata/v1/lit-latin.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+2000-206F, U+20AC; }
@font-face { font-family: 'Literata'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/literata/v1/lit700-latin.woff2) format('woff2'); unicode-range: U+0000-00FF; }
@font-face { font-family: 'Alegreya'; font-style: normal; font-weight: 500; src: url(https://fonts.gstatic.com/s/alegreya/a500.woff2) format('woff2'); unicode-range: U+0000-00FF; }
@font-face { font-family: 'Alegreya'; font-style: normal; font-weight: 800; src: url(https://fonts.gstatic.com/s/alegreya/a800.woff2) format('woff2'); unicode-range: U+0000-00FF; }
@font-face { font-family: 'Geologica'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/geologica/var.woff2) format('woff2'); unicode-range: U+4??; }`;
const faces = parseFontFaces(CSS);
ok(faces.length === 6 && faces[0].family === "Literata" && faces[0].weight[0] === 500 && faces[0].url.endsWith("lit-greek.woff2"), "faces are read with family, weight, file", faces.length);
ok(JSON.stringify(parseUnicodeRange("U+0131, U+0152-0153, U+4??")) === JSON.stringify([[0x131, 0x131], [0x152, 0x153], [0x400, 0x4ff]]), "unicode-range: single, span and wildcard");
ok(JSON.stringify(cssFamilies('"Literata", Georgia, serif')) === JSON.stringify(["Literata", "Georgia", "serif"]), "font family lists are unquoted in order");
const cf = parseCanvasFont('italic 500 24px "Literata", Georgia, serif');
ok(cf !== null && cf.italic && cf.weight === 500 && cf.size === 24 && cf.families[0] === "Literata", "a canvas font string is taken apart", cf);
ok(parseCanvasFont("normal normal 800 31.5px Alegreya")?.size === 31.5 && parseCanvasFont("bold 12px Arial")?.weight === 700 && parseCanvasFont("18px Arial")?.weight === 400, "sizes with decimals, the bold keyword, defaults");
ok(JSON.stringify(matchWeight([[500, 500], [800, 800]], 800)) === "[800,800]" && JSON.stringify(matchWeight([[500, 500], [800, 800]], 600)) === "[800,800]" && JSON.stringify(matchWeight([[500, 500], [800, 800]], 400)) === "[500,500]" && JSON.stringify(matchWeight([[500, 500], [700, 700]], 300)) === "[500,500]", "CSS weight matching: exact; above 500 looks heavier; 400–500 up to 500 first; below 400 lighter first");
ok(JSON.stringify(matchWeight([[100, 900]], 650)) === "[100,900]", "a variable face covers its whole weight range");
const lit = chooseFace(faces, ["Literata", "Georgia"], 500, true)!;
ok(lit.files.length === 2 && lit.syntheticItalic && !lit.syntheticBold, "no italic file: the roman face, slanted as the browser does", lit);
ok(chooseFace(faces, ["Literata"], 900, false)!.files[0].weight[0] === 700 && !chooseFace(faces, ["Literata"], 900, false)!.syntheticBold, "900 on a 700 face: the 700 file, no fake bold (within 200)");
ok(chooseFace(faces, ["Alegreya"], 800, false)!.files[0].url.endsWith("a800.woff2"), "Alegreya 800 is its own file");
ok(chooseFace(faces, ["Arial", "Helvetica", "sans-serif"], 400, false) === null, "a system face is not in the stylesheet: no file (the words are drawn as an image)");
ok(fileFor(lit.files, "Φ".codePointAt(0)!)!.url.endsWith("lit-greek.woff2") && fileFor(lit.files, "a".codePointAt(0)!)!.url.endsWith("lit-latin.woff2") && fileFor(lit.files, "«".codePointAt(0)!)!.url.endsWith("lit-latin.woff2") && fileFor(lit.files, 0x4e00) === null, "each character comes from the file whose range holds it (Greek, Latin, guillemets); none for an uncovered one");

console.log("── the plan of a page");
const S = 612;
const base = { rotation: 0, scaleX: 1, scaleY: 1 };
const stamp = (id: string, src: string, extra: Partial<StampData> = {}): StampData => ({ kind: "stamp", id, src, x: 10, y: 10, width: 300, height: 200, ...base, ...extra });
const rect = (id: string, extra: Partial<ShapeData> = {}): ShapeData => ({ kind: "shape", id, shapeKind: "rectangle", fill: "#ffffff", stroke: "transparent", strokeWidth: 0, x: 0, y: 0, width: 100, height: 50, ...base, ...extra });
const text = (id: string): TextData => ({ kind: "text", id, text: "Γεια", fontFamily: '"Literata", serif', fontSize: 20, align: "left", fill: "#000", isDragging: false, x: 20, y: 400, width: 300, height: 60, ...base });
const page = (objects: PageObject[], extra: Partial<BookPage> = {}): BookPage => ({ id: "p", pageNumber: 1, lines: [], objects, ...extra });
const all = () => true;
const kinds = (steps: ReturnType<typeof planPage>) => steps.map((s) => (s.kind === "raster" ? `raster(${[s.parts.cover && "cover", s.parts.background && "bg", s.parts.pattern && "pattern", ...s.parts.objects, s.parts.lines && "lines", s.parts.paint && "paint"].filter(Boolean).join("+")})` : s.kind)).join(" ");
const URL = "https://example.test/storage/v1/object/public/book-images/u/abc.png";
const editorial = page([stamp("art", URL), rect("scrim", { gradient: [[0, "rgba(16,24,38,0.88)"], [1, "rgba(16,24,38,0)"]] }), rect("mat", { shapeKind: "circle", fill: "#f4ede1" }), text("words")], { background: { color: "#16202f" } });
ok(kinds(planPage(editorial, { width: S, height: S }, all)) === "background stamp shape shape text", "a laid-out page is all PDF: background, picture, fade, mount, words — nothing drawn as an image", kinds(planPage(editorial, { width: S, height: S }, all)));
const priv = page([stamp("bg", URL), stamp("private", "pw-private:0123456789abcdef0123456789abcdef"), text("words")]);
const pp = planPage(priv, { width: S, height: S }, all);
ok(kinds(pp) === "stamp raster(private) text" && pp[1].kind === "raster" && pp[1].box.left >= 7 && pp[1].box.right <= 313, "a private picture's stand-in is drawn by the canvas in its own place (never fetched, never linked)", kinds(pp));
ok(!stampIsVector(stamp("s", "data:image/svg+xml;utf8,<svg/>")) && !stampIsVector(stamp("f", URL, { filter: "lineArt" })) && stampIsVector(stamp("d", "data:image/png;base64,AAAA")) && stampIsVector(stamp("w", "data:image/webp;base64,AAAA")), "SVG art and line-art-filtered pictures are drawn by the canvas; PNG, JPEG, WebP are written as pictures");
ok(!shapeIsVector(rect("star", { shapeKind: "star" })) && shapeIsVector(rect("c", { shapeKind: "circle" })) && !shapeIsVector(rect("g", { shapeKind: "circle", gradient: [[0, "#000"], [1, "#fff"]] })), "stars and the like are drawn by the canvas; rectangles and ellipses are PDF");
const mixed = page([stamp("a", URL), stamp("svg1", "data:image/svg+xml;utf8,<svg/>"), stamp("svg2", "data:image/svg+xml;utf8,<svg/>", { x: 400 }), text("t1"), text("t2")], { backgroundPatternId: "dots", lines: [{ id: "l", tool: "pen", strokeWidth: 3, points: [0, 0, 10, 10] }] });
const mp = planPage(mixed, { width: S, height: S }, (id) => id !== "t2");
ok(kinds(mp) === "raster(pattern) stamp raster(svg1+svg2) text raster(t2+lines)", "neighbours drawn by the canvas share one image; the stacking order is kept (pattern under the picture, pen lines on top)", kinds(mp));
ok(kinds(planPage(page([stamp("a", URL), text("t")], { fillDataUrl: "data:image/png;base64,AA" }), { width: S, height: S }, all)) === "raster(a+t+paint)", "a page with paint (multiplied over the ink) is one image, as the editor shows it");
ok(kinds(planPage(page([text("t")], { lines: [{ id: "e", tool: "eraser", strokeWidth: 9, points: [0, 0, 5, 5] }] }), { width: S, height: S }, all)) === "raster(t+lines)", "an eraser stroke cuts into what's under it: the page is one image");
ok(kinds(planPage(page([{ ...text("h"), hidden: true }, text("t")]), { width: S, height: S }, all)) === "text", "hidden objects are not exported");
ok(!backgroundIsVector(page([], { background: { image: "pw-private:0123456789abcdef0123456789abcdef" } })) && kinds(planPage(page([], { isCover: true, background: { image: "pw-private:0123456789abcdef0123456789abcdef" } }), { width: S, height: S }, all)) === "coverFill raster(bg)", "a private background picture is drawn by the canvas (a stand-in for anyone else)");
{
  // Regression (legacy free-page books, Phase 3 review): every visible object of a page reaches the PDF exactly
  // once — as PDF content or inside a drawn part — and a page that holds nothing stays empty (nothing invented).
  const planned = (steps: ReturnType<typeof planPage>) => steps.flatMap((s) => (s.kind === "stamp" || s.kind === "shape" ? [s.obj.id] : s.kind === "text" ? [s.id] : s.kind === "raster" ? s.parts.objects : []));
  const legacy = [
    page([stamp("cover-art", URL, { x: 0, y: 0, width: S, height: S })]), // cover: the picture only
    page([]), // title page left empty in phase 1
    page([stamp("n2-art", URL, { x: 0, y: 0, width: S, height: S }), { ...text("n2-words"), fontFamily: "Arial, Helvetica, sans-serif" }]), // picture + system-font words
    page([{ ...text("interlude"), fontFamily: "Arial, Helvetica, sans-serif" }]),
    page([stamp("closing-art", URL, { x: 150, y: 150, width: 312, height: 312 })]),
  ];
  const arialIsRaster = (id: string) => !["n2-words", "interlude"].includes(id);
  const lost = legacy.flatMap((pg) => {
    const got = planned(planPage(pg, { width: S, height: S }, arialIsRaster));
    return pg.objects.filter((o) => got.filter((id) => id === o.id).length !== 1).map((o) => o.id);
  });
  ok(lost.length === 0, "legacy free pages: every object reaches the PDF exactly once (pictures, and system-font words as a drawn part)", lost);
  ok(planPage(legacy[1], { width: S, height: S }, all).length === 0, "an empty page in the book is an empty page in the PDF (no title or text is invented)");
}
ok(kinds(planPage(page([text("t")]), { width: S, height: S }, () => false)) === "raster(t)", "words the PDF can't set (a system face, a missing letter) are an image of the canvas — never hidden text");

console.log("── pictures: only the pixels the shown size needs");
ok(JSON.stringify(neededPixels({ width: 1024, height: 1024 }, { width: 612, height: 612 }, 200)) === "[1024,1024]", "a 1024 px picture across a whole 8.5 in page (120 ppi) is kept as it is — never enlarged");
ok(JSON.stringify(neededPixels({ width: 4096, height: 4096 }, { width: 300, height: 300 }, 200)) === "[833,833]", "a 4K picture shown 300 pt wide is reduced to 200 ppi (833 px)");
ok(JSON.stringify(neededPixels({ width: 1344, height: 768 }, { width: 612, height: 350 }, 400)) === "[1344,768]", "fidelity (400 ppi) keeps a 1344 px panorama whole");
ok(pictureKey(URL) === URL && pictureKey(URL, { x: 10.2, y: 0, width: 500, height: 400 }) === `${URL}#10,0,500,400`, "a cropped use of a picture is its own picture; the same picture uncropped is shared");
const m = objectMatrix({ x: 10, y: 20, rotation: 90, scaleX: -1, scaleY: 1 });
ok(Math.abs(m[0]) < 1e-9 && Math.abs(m[1] + 1) < 1e-9 && Math.abs(m[2] + 1) < 1e-9 && Math.abs(m[3]) < 1e-9 && m[4] === 10 && m[5] === 20, "an object's transform: Konva's order (move, rotate, scale)", m);

console.log("── the PDF written");
const jpeg = new Uint8Array(await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366aa" } }).jpeg().toBuffer());
const sysFont = ["/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial Unicode.ttf"].find((f) => fs.existsSync(f));
const runs = sysFont
  ? [
      { text: "Όμως το ", x: 40, y: 420, m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], font: "F", size: 22, color: parseColor("#2b2520")! },
      { text: "Φανάρι της Λάμψης", x: 130, y: 420, m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], font: "F", size: 22, color: parseColor("#b5523b")! },
      { text: "«Θα βρεις τον δρόμο» — ϊΐϋΰ;", x: 40, y: 450, m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], font: "F", size: 22, color: parseColor("#2b2520")!, syntheticItalic: true },
    ]
  : [];
const pages: DigitalPdfPage[] = [
  { width: 612, height: 612, ops: [{ kind: "rect", m: [1, 0, 0, 1, 0, 0], w: 612, h: 300, fill: { stops: [[0, parseColor("rgba(16,24,38,0.88)")!], [1, parseColor("rgba(16,24,38,0)")!]], from: [0, 0], to: [0, 300] } }, { kind: "image", m: [1, 0, 0, 1, 100, 60], w: 400, h: 300, image: URL }, ...(runs.length ? [{ kind: "text" as const, runs }] : [])] },
  { width: 612, height: 612, ops: [{ kind: "image", m: [1, 0, 0, 1, 0, 0], w: 200, h: 150, image: URL }] },
  { width: 612, height: 612, ops: [] },
];
const bytes = await writeDigitalPdf(PDFDocument as never, { pages, images: new Map([[URL, jpeg]]), fonts: sysFont ? new Map([["F", new Uint8Array(fs.readFileSync(sysFont))]]) : new Map(), meta: { title: "Το δάσος του Πιπ", author: "", lang: "el" } });
const raw = Buffer.from(bytes).toString("latin1");
ok(raw.startsWith("%PDF-") && (raw.match(/\/Type \/Page\b/g) ?? []).length === 3, "three pages — 3 is not a multiple of 4, and nothing is added", (raw.match(/\/Type \/Page\b/g) ?? []).length);
ok((raw.match(/\/MediaBox \[0 0 612 612\]/g) ?? []).length === 3, "each page is 612 × 612 pt (8.5 in)");
ok((raw.match(/\/Subtype \/Image/g) ?? []).length === 1, "a picture shown on two pages is stored once");
ok(!raw.includes("example.test") && !raw.includes("book-images") && !raw.includes("storage/v1"), "no picture link or storage path is written into the file");
ok(/\/Lang \(el\)/.test(raw) && !/\/Author/.test(raw), "the language is set; an empty author is left out (nothing invented)");
{
  // Production metadata: only what the user typed (title, author, language) plus PDFKit's producer and the
  // file's creation time — no subject, keywords or any id (book, user, picture, storage).
  const infoKeys = [...(/\/Producer[\s\S]*?>>/.exec(raw)?.[0] ?? "").matchAll(/\/(\w+) \d+ 0 R/g)].map((m) => m[1]).sort().join(",");
  ok(infoKeys === "CreationDate,Creator,Producer,Title" && !/\/Subject|\/Keywords/.test(raw) && !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(raw), "document info holds only the given title (plus producer and creation time): no subject, keywords or ids", infoKeys);
}
if (sysFont) ok(/\/FontFile2/.test(raw) && /\/BaseFont \/[A-Z]{6}\+/.test(raw) && /\/ToUnicode/.test(raw), "the font is embedded as a subset with a ToUnicode map (text can be copied and searched)");

console.log("── a web font as browsers receive it (WOFF2, transformed glyf, accented letters as compound glyphs)");
// tests/fixtures/commissioner-greek.woff2: the Greek subset of Commissioner (SIL Open Font License), the app's own UI font.
const woff2 = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/commissioner-greek.woff2")));
const W2_TEXT = "Καλημέρα άέήίόύώ ΆΈϊΐ";
const w2pdf = await writeDigitalPdf(PDFDocument as never, {
  pages: [{ width: 612, height: 612, ops: [{ kind: "text", runs: [{ text: W2_TEXT, x: 40, y: 300, m: [1, 0, 0, 1, 0, 0], font: "W", size: 30, color: parseColor("#2b2520")! }] }] }],
  images: new Map(),
  fonts: new Map([["W", woff2]]),
  meta: {},
}).catch((e: Error) => e);
ok(w2pdf instanceof Uint8Array, "a WOFF2 font with accented (compound) Greek letters is embedded without error", w2pdf instanceof Error ? w2pdf.message : "");
if (w2pdf instanceof Uint8Array) {
  const { createRequire } = await import("node:module");
  type KitGlyph = { id: number; path: { cbox: { minX: number; minY: number; maxX: number; maxY: number }; commands: unknown[] }; advanceWidth: number; _decode(): { numberOfContours: number } | null };
  const fontkit = createRequire(import.meta.url)("fontkit") as { create(b: Buffer): { layout(t: string): { glyphs: KitGlyph[] } } };
  const zlib = await import("node:zlib");
  const w2raw = Buffer.from(w2pdf).toString("latin1");
  const ref = /\/FontFile2 (\d+) 0 R/.exec(w2raw)?.[1];
  const obj = ref ? w2raw.indexOf(`\n${ref} 0 obj`) : -1;
  const start = obj >= 0 ? w2raw.indexOf("stream\n", obj) + 7 : -1;
  const len = obj >= 0 ? Number(/\/Length (\d+)/.exec(w2raw.slice(obj, start))?.[1]) : 0;
  const embedded = start > 6 ? fontkit.create(zlib.inflateSync(Buffer.from(w2pdf.subarray(start, start + len)))) : null;
  const source = fontkit.create(Buffer.from(woff2));
  const box = (b: { minX: number; minY: number; maxX: number; maxY: number }) => [b.minX, b.minY, b.maxX, b.maxY].map(Math.round).join(",");
  // The glyphs the font's own shaping picks, word by word as PDFKit and the browser shape them (this font's
  // calt drops the tonos inside an all-capitals word: ΆΈ → ΑΕ, as Greek typesetting does).
  const wanted = W2_TEXT.split(" ").flatMap((w) => source.layout(w).glyphs).filter((g) => g.path.commands.length);
  const compound = wanted.filter((g) => (g._decode()?.numberOfContours ?? 0) < 0).length;
  ok(compound >= 5, "the sample really holds compound glyphs (accented letters built from parts)", compound);
  // The subset's cmap maps nothing (PDF text uses glyph ids), so each wanted outline is looked for among its glyphs.
  const differ = embedded ? wanted.filter((want) => !embeddedGlyphs(embedded).some((g) => box(g.path.cbox) === box(want.path.cbox) && g.advanceWidth === want.advanceWidth)).map((g) => g.id) : ["(no FontFile2)"];
  ok(differ.length === 0, "each embedded glyph has the source font's outline (bounds and advance) — accented letters included", differ.join(" "));
}

console.log("── one weight of a variable font (Google serves one file for e.g. Alegreya 500 and 800)");
const varFont = "/System/Library/Fonts/Supplemental/Skia.ttf"; // this Mac's own variable font (wght axis), read in place
if (fs.existsSync(varFont)) {
  const { createRequire } = await import("node:module");
  const zlib = await import("node:zlib");
  type G = { path: { cbox: { minX: number; minY: number; maxX: number; maxY: number }; commands: unknown[] }; advanceWidth: number };
  type K = { variationAxes: Record<string, { min: number; max: number; default: number }>; getVariation(v: Record<string, number>): K; layout(t: string): { glyphs: G[] }; numGlyphs: number; getGlyph(i: number): G };
  const fontkit = createRequire(import.meta.url)("fontkit") as { create(b: Buffer): K };
  const vbytes = fs.readFileSync(varFont);
  const axis = fontkit.create(vbytes).variationAxes.wght;
  const heavy = Math.min(axis.max, axis.default + 0.6 * (axis.max - axis.default));
  const vpdf = await writeDigitalPdf(PDFDocument as never, {
    pages: [{ width: 612, height: 200, ops: [{ kind: "text", runs: [{ text: "Hamburg", x: 20, y: 100, m: [1, 0, 0, 1, 0, 0], font: "V", size: 40, color: parseColor("#000")! }] }] }],
    images: new Map(),
    fonts: new Map([["V", new Uint8Array(vbytes)]]),
    variations: new Map([["V", { wght: heavy }]]),
    meta: {},
  }).catch((e: Error) => e);
  ok(vpdf instanceof Uint8Array, "a variable font at a chosen weight is embedded without error", vpdf instanceof Error ? vpdf.message : "");
  if (vpdf instanceof Uint8Array) {
    const vraw = Buffer.from(vpdf).toString("latin1");
    const ref = /\/FontFile2 (\d+) 0 R/.exec(vraw)?.[1];
    const obj = ref ? vraw.indexOf(`\n${ref} 0 obj`) : -1;
    const start = obj >= 0 ? vraw.indexOf("stream\n", obj) + 7 : -1;
    const len = obj >= 0 ? Number(/\/Length (\d+)/.exec(vraw.slice(obj, start))?.[1]) : 0;
    const emb = fontkit.create(zlib.inflateSync(Buffer.from(vpdf.subarray(start, start + len))));
    const box = (g: G) => [g.path.cbox.minX, g.path.cbox.minY, g.path.cbox.maxX, g.path.cbox.maxY].map(Math.round).join(",") + "/" + Math.round(g.advanceWidth);
    const all = Array.from({ length: emb.numGlyphs }, (_, i) => box(emb.getGlyph(i)));
    const want = fontkit.create(vbytes).getVariation({ wght: heavy }).layout("Hamburg").glyphs.map(box);
    const plain = fontkit.create(vbytes).layout("Hamburg").glyphs.map(box);
    ok(want.every((b) => all.includes(b)) && plain.some((b) => !want.includes(b)), "its glyphs are the chosen weight's outlines, not the file's default weight", { want, plain, all });
    const { variableInstance } = await import("../../src/utils/fontkitFixes");
    const mine = (variableInstance(fontkit.create(vbytes), new Uint8Array(vbytes), { wght: heavy }) as K).layout("Hamburg").glyphs.map(box);
    ok(JSON.stringify(mine) === JSON.stringify(want), "the export's own variable instance equals fontkit's (where fontkit can make one: TrueType)", { mine, want });
  }
} else console.log("(skipped: no variable system font here)");

{
  // The browser's case: a variable WOFF2 (the Commissioner fixture: wght 100–900). fontkit applies variations
  // only to TrueType, so the export rebuilds the WOFF2 as TrueType and takes the weight from that.
  const { createRequire } = await import("node:module");
  const zlib = await import("node:zlib");
  const { woff2ToTtf } = await import("../../src/utils/fontkitFixes");
  type G = { advanceWidth: number; path: { commands: unknown[]; cbox: { minX: number; minY: number; maxX: number; maxY: number } } };
  type K = { numGlyphs: number; getGlyph(i: number): G; getVariation(v: Record<string, number>): K; layout(t: string): { glyphs: G[] } };
  const fontkit = createRequire(import.meta.url)("fontkit") as { create(b: Buffer): K };
  const source = fontkit.create(Buffer.from(woff2));
  const ttf = woff2ToTtf(source);
  const rebuilt = ttf ? fontkit.create(Buffer.from(ttf)) : null;
  const lost = rebuilt ? Array.from({ length: source.numGlyphs }, (_, i) => i).filter((i) => JSON.stringify(rebuilt.getGlyph(i).path.commands) !== JSON.stringify(source.getGlyph(i).path.commands) || rebuilt.getGlyph(i).advanceWidth !== source.getGlyph(i).advanceWidth) : ["(not rebuilt)"];
  ok(rebuilt?.numGlyphs === source.numGlyphs && lost.length === 0, "a WOFF2 rebuilt as TrueType keeps every glyph's outline and advance", lost.slice(0, 5));
  const TEXT = "Καλημέρα άέ";
  const embedAt = async (wght: number) => {
    const pdf = await writeDigitalPdf(PDFDocument as never, {
      pages: [{ width: 612, height: 200, ops: [{ kind: "text", runs: [{ text: TEXT, x: 20, y: 100, m: [1, 0, 0, 1, 0, 0], font: "C", size: 40, color: parseColor("#000")! }] }] }],
      images: new Map(),
      fonts: new Map([["C", woff2]]),
      variations: new Map([["C", { wght }]]),
      meta: {},
    });
    const raw = Buffer.from(pdf).toString("latin1");
    const ref = /\/FontFile2 (\d+) 0 R/.exec(raw)![1];
    const obj = raw.indexOf(`\n${ref} 0 obj`);
    const start = raw.indexOf("stream\n", obj) + 7;
    const len = Number(/\/Length (\d+)/.exec(raw.slice(obj, start))![1]);
    const f = fontkit.create(zlib.inflateSync(Buffer.from(pdf.subarray(start, start + len))));
    return Array.from({ length: f.numGlyphs }, (_, i) => f.getGlyph(i));
  };
  const key = (g: G) => [g.path.cbox.minX, g.path.cbox.minY, g.path.cbox.maxX, g.path.cbox.maxY, g.advanceWidth].map(Math.round).join(",");
  const heavy = await embedAt(800).catch((e: Error) => e);
  // fontkit's own variation of the TrueType file, word by word as PDFKit shapes: the reference
  const want = rebuilt ? TEXT.split(" ").flatMap((w) => rebuilt.getVariation({ wght: 800 }).layout(w).glyphs) : [];
  const plain = rebuilt ? TEXT.split(" ").flatMap((w) => rebuilt.layout(w).glyphs).map(key) : [];
  // outlines exactly; the advance to a unit (the PDF font's widths table holds whole units)
  const same = (a: G, b: G) => key(a).split(",").slice(0, 4).join() === key(b).split(",").slice(0, 4).join() && Math.abs(a.advanceWidth - b.advanceWidth) <= 1;
  const got = Array.isArray(heavy) ? heavy : [];
  ok(want.length > 0 && want.every((g) => got.some((e) => same(e, g))) && want.some((g) => !plain.includes(key(g))), "a variable WOFF2 at weight 800 is embedded with that weight's outlines (not the file's default)", heavy instanceof Error ? heavy.message : { got: got.map(key) });

  // Two weights of the one file in one book (Alegreya 500 body, 800 titles): each its own embedded font.
  const twoPdf = await writeDigitalPdf(PDFDocument as never, {
    pages: [{ width: 612, height: 200, ops: [{ kind: "text", runs: [
      { text: "Καλημέρα", x: 20, y: 60, m: [1, 0, 0, 1, 0, 0], font: "C-w300", size: 30, color: parseColor("#000")! },
      { text: "Καλημέρα", x: 20, y: 140, m: [1, 0, 0, 1, 0, 0], font: "C-w800", size: 30, color: parseColor("#000")! },
      { text: "άέ", x: 300, y: 60, m: [1, 0, 0, 1, 0, 0], font: "C-w300", size: 30, color: parseColor("#000")! },
    ] }] }],
    images: new Map(),
    fonts: new Map([["C-w300", woff2], ["C-w800", woff2]]),
    variations: new Map([["C-w300", { wght: 300 }], ["C-w800", { wght: 800 }]]),
    meta: {},
  }).catch((e: Error) => e);
  const twoRaw = twoPdf instanceof Uint8Array ? Buffer.from(twoPdf).toString("latin1") : "";
  ok(twoPdf instanceof Uint8Array && (twoRaw.match(/\/FontFile2 /g) ?? []).length === 2, "two weights of one variable file make two embedded fonts (none shared, no unused default one)", twoPdf instanceof Error ? twoPdf.message : (twoRaw.match(/\/FontFile2 /g) ?? []).length);
}

function embeddedGlyphs(font: unknown) {
  const f = font as { numGlyphs: number; getGlyph(i: number): { path: { cbox: { minX: number; minY: number; maxX: number; maxY: number } }; advanceWidth: number } };
  return Array.from({ length: f.numGlyphs }, (_, i) => f.getGlyph(i));
}

const swift = spawnSync("swift", ["--version"], { encoding: "utf8" });
if (sysFont && swift.status === 0 && !process.env.PW_SKIP_SWIFT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-pdf-"));
  fs.writeFileSync(path.join(dir, "t.pdf"), bytes);
  const r = spawnSync("swift", [path.join(process.cwd(), "tests/tools/pdf-verify.swift"), path.join(dir, "t.pdf"), "-", "72", "Φανάρι της Λάμψης", "δρόμο", "ϊΐϋΰ"], { encoding: "utf8", timeout: 180_000 });
  const j = JSON.parse(r.stdout || "{}");
  ok(j.pageCount === 3 && j.pages?.every((p: { width: number; height: number }) => p.width === 612 && p.height === 612), "macOS reopens the PDF: 3 pages of 612 × 612 pt", r.stderr?.slice(0, 300));
  ok(j.found?.["Φανάρι της Λάμψης"] === 1 && j.found?.["δρόμο"] === 1 && j.found?.["ϊΐϋΰ"] === 1, "Greek words, tonos and dialytika are found by the reader's search", j.found);
  ok(String(j.pages?.[0]?.text ?? "").includes("«Θα βρεις τον δρόμο» — ϊΐϋΰ;"), "the extracted text keeps Greek punctuation (« » — ;) and every accent", j.pages?.[0]?.text);
  ok(j.meta?.Title === "Το δάσος του Πιπ", "the title the user gave is the document title", j.meta);
  fs.rmSync(dir, { recursive: true, force: true });
} else console.log("(skipped: reopening with macOS PDFKit — swift or a system font isn't here)");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
console.log("ALL PASSED");
