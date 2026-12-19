// Picture books: the story plan (cast, shots, layouts), the writing helper,
// the picture prompts (model sheets, pages drawn from them, finals), words
// in color, where the words go on a picture, the page kinds, front matter
// and the cover — and the picture fallbacks (no network: OpenAI is a stub).
import { buildFinalPrompt, buildPagePrompt, buildPictureBookPrompt, buildRewritePrompt, buildSheetPrompt, parsePictureBookPlan, parseRewrite, PICTURE_BOOK_SCHEMA, WORDS_PER_PAGE } from "../../src/services/pictureBook";
import { ART_STYLES, artStyle, palette, PALETTES } from "../../src/lib/pictureBookStyles";
import { takeStars, wordKey, wrapRichText } from "../../src/utils/richText";
import { bubbleSvg, BUSY_LIMIT, SECOND_SCALE, endPage, findCalmArea, fitFont, frontPages, pictureBookCover, storyPages, type Typography } from "../../src/utils/pictureBookLayout";
import { interiorSpace } from "../../src/utils/pageGeometry";
import { coverLayout } from "../../src/utils/coverGeometry";
import { getTrimSize } from "../../src/utils/trimSizes";
import { FONT_OPTIONS, STORY_FONTS, TITLE_FONTS } from "../../src/components/editor/kidFonts";
import { pictureBookArtWithFallback } from "../../src/services/aiGenerator";
import { RATE_LIMIT_WAITS_MS } from "../../src/services/googleImage";
import type { StampData, TextData } from "../../src/types/editor";
import { artRatio, assemblePictureBook, pageWords } from "../../src/utils/pictureBookAssemble";
import { frameSeconds, SILENT_SECONDS, videoFrames, zoomAt } from "../../src/utils/bookVideo";
import { listenPath, manifestPath, narrationPages, parseManifest, validListenIds } from "../../src/utils/narration";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- writing the book
const prompt = buildPictureBookPrompt({ idea: "a hare and a tortoise race", lang: "el", pages: 16, age: "3-5" });
ok(prompt.includes("exactly 16 story pages") && prompt.includes("in Greek") && prompt.includes(WORDS_PER_PAGE["3-5"]) && prompt.includes('"3-5"'), "the plan asks for the page count, language and words per page for the age");
ok(/refrain/.test(prompt) && /page turn|turn the page/.test(prompt) && /never the first or last page/.test(prompt), "it asks for read-aloud craft, page turns, and spreads only in the middle");
ok(!/personalised/.test(prompt), "no personalisation unless asked");
const hero = buildPictureBookPrompt({ idea: "x", lang: "el", pages: 12, hero: { name: "Μαρία", look: "curly brown hair, green glasses" } });
ok(/personalised book/.test(hero) && hero.includes('"Μαρία"') && hero.includes("green glasses"), "a personalised book makes the child the hero, as they look");
ok(buildPictureBookPrompt({ idea: "x", lang: "en", pages: 99 }).includes("exactly 32 story pages") && buildPictureBookPrompt({ idea: "x", lang: "en", pages: 2 }).includes("exactly 8 story pages"), "page count kept between 8 and 32");
ok(JSON.stringify(PICTURE_BOOK_SCHEMA).includes('"spread"') && PICTURE_BOOK_SCHEMA.required.includes("cast"), "the schema has the layouts and the cast");

const plan = parsePictureBookPlan({
  title: "Ο λαγός και η χελώνα",
  ageGroup: "3-5",
  cast: [{ id: "Hare!", name: "Γρηγόρης", look: "a tall brown hare with a red scarf" }, { id: "hare", name: "dup", look: "x" }, { id: "tortoise", name: "Τασούλα", look: "a small olive tortoise" }, { name: "", look: "nameless" }],
  pages: [
    { text: "Μια φορά…", scene: "a meadow", cast: ["hare", "ghost", "tortoise", "hare"], shot: "wide", layout: "spread", textPlace: "top" },
    { text: "*Μπαμ!*", scene: "a race", cast: ["tortoise"], shot: "zoom", layout: "weird", textPlace: "middle" },
    { text: "", scene: "skipped" },
    { text: "Τέλος", scene: "finish", cast: [], shot: "close", layout: "spread", textPlace: "bottom" },
  ],
  blurb: "Ένας αγώνας…",
  dedication: "Για τη Μαρία",
});
ok(plan.cast.length === 2 && plan.cast[0].id === "hare" && plan.cast[1].id === "tortoise", "cast: ids cleaned, duplicates and nameless dropped", JSON.stringify(plan.cast));
ok(plan.pages.length === 3 && JSON.stringify(plan.pages[0].cast) === '["hare","tortoise"]', "pages keep only known cast ids, once each; empty pages dropped");
ok(plan.pages[0].layout === "full" && plan.pages[2].layout === "full", "a spread can't open or close the book");
ok(plan.pages[1].shot === "medium" && plan.pages[1].layout === "full" && plan.pages[1].textPlace === "top", "unknown shot/layout/place fall back to safe values");
ok(plan.blurb === "Ένας αγώνας…" && plan.dedication === "Για τη Μαρία" && plan.ageGroup === "3-5", "blurb, dedication and age kept");
let threw = false;
try { parsePictureBookPlan({ pages: [] }); } catch { threw = true; }
ok(threw, "a plan with no pages is refused");

// ---- the writing helper
ok(/rhyming/.test(buildRewritePrompt({ text: "x", action: "rhyme", lang: "el" })) && /Greek/.test(buildRewritePrompt({ text: "x", action: "simpler", lang: "el", age: "3-5" })), "rewrites say how and keep the language");
ok(/Correct spelling/.test(buildRewritePrompt({ text: "x", action: "fix", lang: "el" })) && /"Ξανά και ξανά"/.test(buildRewritePrompt({ text: "x", action: "refrain", lang: "el", refrain: "Ξανά και ξανά" })), "fix only corrects; the refrain is passed in");
ok(parseRewrite({ text: "  νέο  κείμενο " }) === "νέο κείμενο", "the rewrite is cleaned");

// ---- picture prompts
const look = { style: "watercolor", palette: "warm", age: "3-5" as const };
const sheet = buildSheetPrompt({ name: "Γρηγόρης", look: "a tall brown hare with a red scarf" }, look, false);
ok(sheet.includes("model sheet") && sheet.includes("red scarf") && sheet.includes(artStyle("watercolor").prompt) && sheet.includes(palette("warm").prompt) && /no text/i.test(sheet), "a model sheet: the look, the style, the palette, no labels");
ok(/real child/.test(buildSheetPrompt({ name: "x", look: "y" }, look, true)) && !/real child/.test(sheet), "from a photo: a recognisable storybook version of the child");
const cast = [{ name: "Γρηγόρης", look: "a hare" }, { name: "Τασούλα", look: "a tortoise" }];
const page = buildPagePrompt({ scene: "the race starts", shot: "wide", layout: "full", textPlace: "top", cast }, look);
ok(/image 1 — Γρηγόρης; image 2 — Τασούλα/.test(page) && /EXACTLY as on their sheet/.test(page) && /Do not copy the sheets/.test(page), "pages name each attached sheet and keep every character as drawn");
ok(/top third calm/.test(page) && /Full-bleed/.test(page) && /Wide shot/.test(page), "the words' place stays calm; full pages run to the edges");
const spread = buildPagePrompt({ scene: "x", shot: "medium", layout: "spread", textPlace: "left", cast: [] }, look);
ok(/fold/.test(spread) && /left third calm/.test(spread) && !/model sheet/.test(spread), "a spread keeps faces off the fold");
ok(/vignette/.test(buildPagePrompt({ scene: "x", shot: "close", layout: "spot", textPlace: "top", cast: [] }, look)) && !/calm and simple/.test(buildPagePrompt({ scene: "x", shot: "close", layout: "spot", textPlace: "top", cast: [] }, look)), "a spot picture is a vignette with no text band");
ok(/earlier attempt went wrong/.test(buildPagePrompt({ scene: "x", shot: "wide", layout: "full", textPlace: "top", cast: [], avoid: ["a fox tail on the hare"] }, look)), "a redraw is told what went wrong");
const final = buildFinalPrompt({ scene: "x", shot: "wide", layout: "full", textPlace: "top", cast }, look);
ok(/approved draft/.test(final) && /EXACTLY the same composition/.test(final) && /image 2 — Γρηγόρης; image 3 — Τασούλα/.test(final), "the final keeps the draft's composition and checks the sheets (numbered after the draft)");
ok(ART_STYLES.length >= 8 && PALETTES[0].prompt === "" && artStyle("nope").id === "watercolor" && ART_STYLES.every((s) => !/style of|disney|pixar|ghibli/i.test(s.prompt)), "styles are described in words, never 'in the style of' someone");

// ---- words in color
ok(wordKey("Μπαμ!") === "μπαμ" && wordKey("ΈΝΑΣ") === "ενας", "words match without accents, case or punctuation");
const starred = takeStars("Και τότε… *Μπαμ!* έπεσε το *μεγάλο δέντρο*.");
ok(starred.text === "Και τότε… Μπαμ! έπεσε το μεγάλο δέντρο." && JSON.stringify(starred.emphasis) === '["Μπαμ","μεγάλο","δέντρο"]', "*stars* become plain text plus the words to color", JSON.stringify(starred));
const measure = (s: string) => s.length * 10;
const lines = wrapRichText("ένα δύο τρία τέσσερα\nπέντε", ["τρία"], 100, measure);
ok(lines.length === 4 && lines[0].words.map((w) => w.text).join(" ") === "ένα δύο" && lines[1].words[0].em && !lines[2].words[0].em && lines[3].words[0].text === "πέντε" && lines.every((l) => l.width <= 100), "wraps by word at the width, keeps line breaks, marks the colored words", JSON.stringify(lines.map((l) => l.words.map((w) => w.text))));

// ---- where the words go
const W = 48, H = 48;
const busyBottom = new Float32Array(W * H).map((_, i) => (Math.floor(i / W) > H / 2 ? ((i * 7919) % 13) / 13 : 0.9));
const top = findCalmArea(busyBottom, W, H, "top");
ok(top.y < 0.2 && top.busy < 0.01 && top.light > 0.8, "a plain sky at the top is found calm and light", JSON.stringify(top));
const bottom = findCalmArea(busyBottom, W, H, "bottom");
ok(bottom.busy > BUSY_LIMIT, "a busy bottom is seen as busy", JSON.stringify(bottom));
const leftCalm = new Float32Array(W * H).map((_, i) => (i % W < W / 2 ? 0.2 : ((i * 31) % 17) / 17));
const left = findCalmArea(leftCalm, W, H, "left");
ok(left.x < 0.1 && left.light < 0.3, "a dark calm left side is found", JSON.stringify(left));

// ---- page kinds
const typo: Typography = { font: '"Comfortaa", sans-serif', titleFont: '"Geologica", sans-serif', ink: "#2b2118", emphasisColor: "#c2410c", baseSize: 30, lang: "el", measure: (s: string, font: string) => s.length * parseFloat(font) * 0.55, glow: { light: "data:light", dark: "data:dark" } };
const fit = fitFont("πολλές πολλές λέξεις ".repeat(6), [], { width: 300, height: 120 }, typo.font, 30, typo.measure);
ok(fit.size < 30 && fit.height <= 120, "long words shrink to fit their box", JSON.stringify(fit));
const space = interiorSpace("8.5x8.5", true);
ok(getTrimSize("8.5x8.5").widthPt === 612 && space.width === 630 && space.height === 630 && getTrimSize("8.25x6").widthPt > getTrimSize("8.25x6").heightPt, "square and landscape picture-book trims, with bleed");
const artSq = { src: "data:art", width: 1024, height: 1024 };
const calm = { x: 0.06, y: 0.04, w: 0.88, h: 0.3, busy: 0.01, light: 0.9 };
const pages = storyPages(
  [
    { text: "Μια φορά", emphasis: [], layout: "full", art: artSq, area: calm, label: "p1" },
    { text: "Ο αγώνας!", emphasis: ["αγώνας"], layout: "spread", art: { src: "data:wide", width: 1792, height: 1024 }, area: { ...calm, x: 0.6, w: 0.35, busy: 0.08, light: 0.2 } },
    { text: "Ήσυχα", emphasis: [], layout: "spot", art: artSq, area: calm },
    { text: "Πάλι διπλή", emphasis: [], layout: "spread", art: artSq, area: calm },
    { text: "Κάτω", emphasis: [], layout: "framed", art: artSq, area: calm },
  ],
  space,
  typo,
  5
);
ok(pages.length === 6, "a spread on an even page becomes two pages; on an odd page, one", String(pages.length));
const [p1, sl, sr] = pages;
const spot = pages[3];
const s1 = p1.objects[0] as StampData;
ok(s1.x <= 0 && s1.y <= 0 && s1.x + s1.width >= space.width && s1.y + s1.height >= space.height && s1.label === "p1", "a full page: the picture covers the page to the bleed");
const t1 = p1.objects[1] as TextData;
const safeTop = space.bleed + 36;
ok(t1.kind === "text" && t1.role === "storyText" && t1.y >= safeTop - 0.5 && t1.y < space.height * 0.4 && t1.fill === typo.ink && t1.lang === "el" && p1.objects.length === 2, "words in the calm top area, inside the safe area, dark ink, no glow on a calm sky");
const ls = sl.objects[0] as StampData, rs = sr.objects[0] as StampData;
ok(Math.abs(ls.x - rs.x - (space.width - 2 * space.bleed)) < 0.01 && ls.width === rs.width && ls.width > 2 * (space.width - 2 * space.bleed), "a spread: one picture across both pages, shifted by a page width");
const rightWords = sr.objects.find((o) => o.kind === "text") as TextData;
ok(sl.objects.length === 1 && Boolean(rightWords) && rightWords.fill === "#ffffff" && JSON.stringify(rightWords.emphasis) === '["αγώνας"]' && rightWords.emphasisColor === "#c2410c", "the words go on the side of their calm area, white on a dark picture, key word colored");
ok(s1.pastMargin === true && (sr.objects.find((o) => o.kind === "stamp" && (o as StampData).label === "glow") as StampData)?.pastMargin === true && !(spot.objects[1] as StampData).pastMargin, "full-bleed pictures and glows may pass the safe margin; a vignette may not");
ok((sr.objects.find((o) => o.kind === "stamp" && (o as StampData).label === "glow") as StampData)?.src === "data:dark", "a busy area gets a glow behind the words (dark glow for white words)");
ok(spot.objects[0].kind === "text" && spot.objects[1].kind === "stamp" && spot.objects[1].y > spot.objects[0].y, "a spot page: words first, a small picture under them");
const framed = pages[5];
ok(framed.objects[0].kind === "stamp" && framed.objects[1].y >= framed.objects[0].y + (framed.objects[0] as StampData).height, "a framed page: the picture above, the words below");
ok(pages[4].objects[0].kind === "stamp" && (pages[4].objects[0] as StampData).width < 2 * space.width && pages.every((p) => p.inColor && p.space === space), "a spread on an odd page is laid out as a full page; story pages are color pages");

// ---- speech bubbles and bilingual books
const withBubble = parsePictureBookPlan({ title: "x", cast: [{ id: "hare", name: "Λαγός", look: "a hare" }], pages: [{ text: "a", scene: "s", cast: ["hare"], bubble: "Είμαι ο *πιο* γρήγορος!", bubbleBy: "ghost" }, { text: "b", scene: "s", cast: [], bubble: "", bubbleBy: "" }] });
ok(withBubble.pages[0].bubble?.text === "Είμαι ο πιο γρήγορος!" && withBubble.pages[0].bubble.who === "hare" && withBubble.pages[1].bubble === undefined, "a bubble line is kept (no stars), said by a character in the picture; empty means none");
ok(JSON.stringify(PICTURE_BOOK_SCHEMA).includes('"bubbleBy"') && /speech bubble/.test(prompt), "the plan may suggest speech-bubble lines");
const svg = Buffer.from(bubbleSvg(200, 90, "left").split(",")[1], "base64").toString();
ok(svg.startsWith("<svg") && svg.includes('width="200"') && svg.includes('fill="#ffffff"'), "a bubble is a white outlined SVG shape");
const bi = storyPages([{ text: "Η Λένα κοιτάζει το φεγγάρι.", emphasis: ["φεγγάρι"], layout: "full", art: artSq, area: calm, second: { text: "Lena looks at the moon.", lang: "en" }, bubble: "Γεια σου, φεγγάρι!" }], space, typo, 4)[0];
const biTexts = bi.objects.filter((o): o is TextData => o.kind === "text");
const [mainT, secondT, bubbleT] = biTexts;
ok(biTexts.length === 3 && mainT.role === "storyText" && mainT.lang === "el" && secondT.text === "Lena looks at the moon." && secondT.lang === "en" && !secondT.role && secondT.y >= mainT.y + mainT.height, "bilingual: the second language goes under the story words, not read as the story", JSON.stringify(biTexts.map((x) => [x.text, x.y, x.height])));
ok(secondT.fontSize <= Math.round(mainT.fontSize * SECOND_SCALE) && secondT.fill !== mainT.fill, "…smaller, in a softer color");
const bubbleShape = bi.objects.find((o) => o.kind === "stamp" && (o as StampData).label === "speech bubble") as StampData;
ok(Boolean(bubbleShape && bubbleShape.groupId) && bubbleT.text === "Γεια σου, φεγγάρι!" && bubbleShape.groupId === bubbleT.groupId && bubbleT.x > bubbleShape.x && bubbleT.y > bubbleShape.y && bubbleT.x + bubbleT.width < bubbleShape.x + bubbleShape.width, "the bubble and its words are grouped, the words inside it");
const safeR = { left: space.bleed + 36, top: space.bleed + 36, right: space.width - space.bleed - 36, bottom: space.height - space.bleed - 36 };
ok(bubbleShape.x >= safeR.left - 0.5 && bubbleShape.x + bubbleShape.width <= safeR.right + 0.5 && bubbleShape.y >= safeR.top - 0.5 && bubbleShape.y + bubbleShape.height <= safeR.bottom + 0.5 && bubbleShape.y > mainT.y, "the bubble stays in the safe area, under the words at the top", JSON.stringify([bubbleShape.x, bubbleShape.y, bubbleShape.width]));
const framedBubble = storyPages([{ text: "a", emphasis: [], layout: "framed", art: artSq, area: calm, bubble: "Ωχ!" }], space, typo, 4)[0];
ok(framedBubble.objects.some((o) => o.kind === "stamp" && (o as StampData).label === "speech bubble"), "framed pages get the bubble on the picture");

// ---- front matter, end and cover
const fm = { title: "Ο λαγός και η χελώνα", author: "Μαρία Π.", dedication: "Για τη Λένα", copyright: "© 2026 Μαρία Π.", theEnd: "Τέλος", titleArt: artSq, endArt: artSq };
const [title, copy, ded] = frontPages(fm, space, typo);
ok((title.objects[0] as TextData).text === fm.title && (title.objects[0] as TextData).fontFamily === typo.titleFont && title.objects.length === 3, "title page: the title in the title font, a picture, the author");
ok((copy.objects[0] as TextData).text === fm.copyright && (ded.objects[0] as TextData).text === "Για τη Λένα" && !(ded.objects[0] as TextData).role, "copyright and dedication pages (not read aloud as story)");
ok((frontPages({ ...fm, dedication: " " }, space, typo)[2]).objects.length === 0, "no dedication: an empty page");
ok((endPage(fm, space, typo).objects[0] as TextData).text === "Τέλος", "the end page");
const layout = coverLayout("8.5x8.5", 32, "white");
const cov = pictureBookCover(layout, { title: fm.title, author: fm.author, blurb: "Ένας αγώνας…", art: artSq, area: calm, backArt: artSq, paper: "#fdf6e3" }, typo);
const covArt = cov.page.objects[0] as StampData;
ok(covArt.x <= layout.front.left && covArt.x + covArt.width >= layout.space.width && covArt.label === "cover", "the cover picture fills the front panel to the bleed");
const texts = cov.page.objects.filter((o): o is TextData => o.kind === "text");
ok(texts.map((t) => t.text).join("|") === `${fm.title}|${fm.author}|Ένας αγώνας…` && texts[0].x >= layout.front.left && texts[2].x + texts[2].width <= layout.back.right && texts[2].y + texts[2].height <= layout.barcode.top, "title and author on the front, the blurb on the back clear of the barcode");
ok(cov.page.isCover === true && cov.page.coverBackgroundColor === "#fdf6e3" && cov.spineWidth === layout.spine, "the cover page, on the back's paper color");

// ---- putting the book together
ok(artRatio("8.5x8.5", "full") === "1:1" && artRatio("8.5x8.5", "spread") === "16:9" && artRatio("8.25x6", "spread") === "21:9" && artRatio("8.5x11", "full") === "3:4", "each page kind asks for the picture shape it's printed in", [artRatio("8.5x8.5", "spread"), artRatio("8.25x6", "spread"), artRatio("8.5x11", "full")].join(" "));
const words = pageWords("Η *Λένα* είδε τη Λένα.", "Λένα");
ok(words.text === "Η Λένα είδε τη Λένα." && words.template === "Η {name} είδε τη {name}." && words.emphasis[0] === "Λένα", "a personalised page keeps the name as {name}");
ok(pageWords("Καμία αναφορά", "Λένα").template === undefined && pageWords("x", undefined).template === undefined, "no name, no template");
const assembleInput = { trimSizeId: "8.5x8.5", front: fm, pages: [{ text: "Ένα", layout: "full" as const, art: artSq, area: calm }, { text: "Δύο", layout: "spread" as const, art: artSq, area: calm }, { text: "Τρία", layout: "framed" as const, art: artSq, area: calm }], cover: { art: artSq, area: calm, paper: "#fff8ee", blurb: "Μια ιστορία." }, typo };
const plain = assemblePictureBook(assembleInput);
ok(plain.pages.length === 3 + 3 + 1 && plain.pages.every((pg, i) => pg.pageNumber === i + 1) && plain.pages.every((pg) => pg.space!.bleed > 0), "3 front pages, the story from page 4 (a spread landing on odd page 5 is laid out full), The End — numbered, with bleed", String(plain.pages.length));
const listened = assemblePictureBook({ ...assembleInput, listen: { qr: "data:image/svg+xml;base64,AA", heading: "Άκου την ιστορία!", hint: "Σκάναρε" } });
const last = listened.pages.at(-1)!;
ok(listened.pages.length === plain.pages.length + 1 && last.objects.some((o) => o.kind === "stamp" && (o as StampData).label === "qr") && (last.objects[0] as TextData).text === "Άκου την ιστορία!", "narration adds a last page with the QR code");
ok(listened.cover.spineWidth >= plain.cover.spineWidth, "the cover is laid out for the final page count");

// ---- narration
const owner = "0b5c3b7e-1111-4222-8333-944455556666", bookId = "a1b2c3d4-aaaa-4bbb-8ccc-ddddeeeeffff";
const narr = narrationPages(listened.pages, "el");
ok(narr.length === 3 && narr[0].text === "Ένα" && narr[0].page === 4 && narr.every((n) => n.lang === "el"), "narration reads the story words page by page, not the title or copyright", JSON.stringify(narr));
ok(manifestPath(owner, bookId) === `${owner}/${bookId}.json` && listenPath(owner, bookId) === `/listen/${owner}/${bookId}`, "where a book's narration lives and the link its QR opens");
ok(validListenIds(owner, bookId) && !validListenIds("../x", bookId) && !validListenIds(owner, "a/b"), "only real ids make a listen link");
const base = "https://abc.supabase.co";
const good = { v: 1, title: "Τ", lang: "el", pages: [{ page: 4, text: "Ένα", audio: `${base}/storage/v1/object/public/book-audio/${owner}/x.mp3` }, { page: 5, text: "evil", audio: "https://evil.example/x.mp3" }, { page: 6, text: "up", audio: `${base}/storage/v1/object/public/book-audio/../book-images/x.mp3` }] };
const parsed = parseManifest(good, base);
ok(parsed?.pages.length === 1 && parsed.pages[0].text === "Ένα", "a page list read back keeps only our own audio links");
ok(parseManifest({ v: 2, title: "x", pages: [] }, base) === null && parseManifest("nope", base) === null && parseManifest({ v: 1, title: "x", pages: [good.pages[1]] }, base) === null, "anything else is refused");

// ---- video
const spreadBook = assemblePictureBook({ ...assembleInput, pages: [{ text: "Ένα", layout: "spread" as const, art: artSq, area: calm }, { text: "Δύο", layout: "full" as const, art: artSq, area: calm }], listen: { qr: "data:image/svg+xml;base64,AA", heading: "Άκου", hint: "x" } });
const vf = videoFrames(spreadBook.pages, "el");
ok(vf.length === 4 && vf[0].pages[0] === 0 && vf[0].speech?.text === fm.title && JSON.stringify(vf[1].pages) === "[3,4]" && vf[1].speech?.text === "Ένα" && vf[2].speech?.text === "Δύο" && vf[3].speech?.text === "Τέλος", "video: the title, a double page as one scene, each page read, The End — no copyright, dedication or QR page", JSON.stringify(vf));
ok(videoFrames([], "el").length === 0, "a book with no story words makes no video");
ok(frameSeconds(0) === SILENT_SECONDS && frameSeconds(4) > 4 && zoomAt(0, 0) === 1 && zoomAt(0, 1) > 1.05 && zoomAt(1, 1) === 1, "each scene lasts its reading plus a pause, with a slow zoom in or out");

// ---- fonts
ok(STORY_FONTS.length >= 5 && STORY_FONTS.every((f) => f.greek && f.google) && TITLE_FONTS.length > STORY_FONTS.length, "picture-book fonts all have Greek");
ok(FONT_OPTIONS[0].label === "Fredoka" && FONT_OPTIONS[3].label === "Luckiest Guy", "the editor's existing font slots are unchanged");

// ---- pictures: fallbacks
ok(RATE_LIMIT_WAITS_MS.length === 2, "Google's 429 is retried twice before giving up");
for (const k of ["GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64", "FAL_KEY", "OPENAI_API_KEY"]) delete process.env[k];
process.env.FAL_KEY = "fal-real";
const noFal = await pictureBookArtWithFallback("x", [], { googleReady: false, ratio: "1:1", quality: "draft" }).then(() => "", (e: Error) => e.message);
ok(/No image provider/.test(noFal), "picture-book art never goes to Fal (it can't take the model sheets)", noFal);
process.env.OPENAI_API_KEY = "sk-test";
const sent: { url: string; body: unknown }[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  sent.push({ url: String(url), body: init?.body });
  // A PNG header that says 1536×1024 (the picture's size is measured from its bytes).
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(1536, 16);
  head.writeUInt32BE(1024, 20);
  return new Response(JSON.stringify({ data: [{ b64_json: head.toString("base64") }] }), { status: 200 });
}) as typeof fetch;
const png = { data: Buffer.from("iVBORw0KGgo=", "base64"), mimeType: "image/png" };
const withSheets = await pictureBookArtWithFallback("draw", [png, png], { googleReady: true, ratio: "16:9", quality: "draft" });
ok(withSheets.provider === "openai" && withSheets.width > withSheets.height && /edits/.test(sent[0].url) && (sent[0].body as FormData).getAll("image[]").length === 2, "with sheets, OpenAI's edit endpoint takes them all (landscape for a spread)");
const noSheets = await pictureBookArtWithFallback("draw", [], { googleReady: false, ratio: "1:1", quality: "draft" });
ok(noSheets.provider === "openai" && noSheets.dataUri.startsWith("data:image/png") && /generations/.test(sent[1].url), "without sheets, a plain picture");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
