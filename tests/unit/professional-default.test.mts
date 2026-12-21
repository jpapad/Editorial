// The professional default for picture books: pictures measured (bars, borders,
// where the drawn detail is), story pages laid out automatically with the
// editorial layout families (words never on drawn detail, no crop through it),
// the whole digital book assembled in a theme (cover, front matter, story,
// closing page — no blank pages), the three-group quality check, and the
// non-destructive digital edition of an existing print book.
// Pure functions, synthetic pixels and a deterministic text measurer. No network, no AI.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "unit-test-anon-key";
import { factsFromPixels, framedArt, subjectShare, usableCrop, type ArtFacts } from "../../src/lib/artFacts";
import { autoStoryPage, candidates, cropLoss, isArt, overlaysOnArt, ruleBreaks, scoreLayout, COVER_LIMIT } from "../../src/lib/autoLayout";
import { bookQc, MANUAL_CHECKS } from "../../src/lib/bookQc";
import { checkLayout } from "../../src/lib/layoutQuality";
import { layoutFamily, placeArt } from "../../src/lib/editorialLayouts";
import { layoutOf, makeDesign } from "../../src/lib/typography";
import { assembleEditorialBook, designWithChoices, dialogueAsText } from "../../src/utils/editorialBookAssemble";
import { digitalEdition } from "../../src/utils/digitalEdition";
import { assemblePictureBook } from "../../src/utils/pictureBookAssemble";
import { interiorSpace, objectRect, rectsOverlap } from "../../src/utils/pageGeometry";
import { graphemes, type Measure } from "../../src/utils/typeset";
import type { BookPage, PageObject, StampData } from "../../src/types/editor";

let failed = 0;
let passed = 0;
const ok = (cond: boolean, name: string, detail: unknown = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};
const measure: Measure = (text, font) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16);
  let w = 0;
  for (const ch of graphemes(text)) w += (ch === " " ? 0.28 : 0.55) * size;
  return w;
};

// ---- synthetic pictures (RGBA): calm sky, a detailed "character" blob, optional bars or a frame
type Px = { data: Uint8ClampedArray; width: number; height: number; channels: 4 };
function picture(w: number, h: number, o: { blob?: [number, number, number, number]; bars?: number; frame?: number; frameColor?: [number, number, number]; busyAll?: boolean } = {}): Px {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // A soft vertical gradient (watercolor sky to meadow).
      // Watercolor wash: a vertical gradient with soft texture (never perfectly flat rows or columns).
      const tex = ((x * 7 + y * 13) % 11) - 5;
      let r = 205 - (y / h) * 70 + tex, g = 228 - (y / h) * 40 + tex, b = 248 - (y / h) * 110 + tex;
      const [bx, by, bw, bh] = o.blob ?? [0, 0, 0, 0];
      const inBlob = o.busyAll || (x >= bx * w && x < (bx + bw) * w && y >= by * h && y < (by + bh) * h);
      if (inBlob && ((x >> 3) + (y >> 3)) % 2 === 0) [r, g, b] = [60, 120, 40];
      else if (inBlob) [r, g, b] = [230, 190, 90];
      if (o.bars && (y < o.bars * h || y >= (1 - o.bars) * h)) [r, g, b] = [0, 0, 0];
      if (o.frame && (x < o.frame * w || x >= (1 - o.frame) * w || y < o.frame * h || y >= (1 - o.frame) * h)) [r, g, b] = o.frameColor ?? [250, 250, 248];
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return { data, width: w, height: h, channels: 4 };
}
// Measured at 256 px, sized as a 2048 px picture (the facts are proportional).
const factsOf2k = (px: Px): ArtFacts => ({ ...factsFromPixels(px), width: 2048, height: 2048 });

console.log("── pictures measured");
const lowSubject = factsOf2k(picture(256, 256, { blob: [0.25, 0.55, 0.5, 0.4] }));
ok(subjectShare(lowSubject, { x: 0, y: 0, w: 2048, h: 0.3 * 2048 }) < 0.05, "a calm sky measures as calm (no drawn detail)", subjectShare(lowSubject, { x: 0, y: 0, w: 2048, h: 600 }));
ok(subjectShare(lowSubject, { x: 0.3 * 2048, y: 0.6 * 2048, w: 0.4 * 2048, h: 0.3 * 2048 }) > 0.8, "the drawn character measures as detail");
const barred = factsOf2k(picture(256, 256, { blob: [0.4, 0.4, 0.3, 0.3], bars: 0.15 }));
const crop = usableCrop(barred);
ok(Boolean(crop) && crop!.y >= 0.15 * 2048 && crop!.y + crop!.height <= 0.85 * 2048 + 1 && crop!.width === 2048, "letterbox bars are trimmed off (top and bottom), the width kept", crop);
const mock = factsOf2k(picture(256, 256, { blob: [0.3, 0.3, 0.4, 0.4], frame: 0.08, frameColor: [70, 60, 55] }));
ok(framedArt(mock).framed && framedArt(mock).dark && usableCrop(mock) === null, "a dark band on all four sides reads as a frame or mock-up — flagged, never trimmed into 'art'");
const paperMargin = factsOf2k(picture(256, 256, { blob: [0.3, 0.3, 0.4, 0.4], frame: 0.06 }));
ok(framedArt(paperMargin).framed && !framedArt(paperMargin).dark, "a light paper margin all round reads as a border (light)");

console.log("── story pages laid out automatically");
const space = interiorSpace("8.5x8.5", false);
const design = makeDesign("classic-storybook", "3-5");
let n = 0;
const base = { space, design, age: "3-5" as const, measure, newId: (k: string) => `${k}-${++n}` };
const art = (src: string) => ({ src, width: 2048, height: 2048 });
const words = "Η μικρή Χελώνα περπατάει ήσυχα στο πράσινο λιβάδι κάτω από τον ζεστό ήλιο.";

// Calm sky on top, the character at the bottom; the storyboard wished the words at the bottom (over the character).
const a1 = autoStoryPage(base, { text: words, emphasis: [], art: art("a1"), layout: "full", textPlace: "bottom" }, lowSubject);
ok(a1.choice.layout === "pb.full-art" && a1.choice.params.textPlace === "top", "words move to the calm top when the bottom holds the character", a1.choice);
ok(a1.choice.rejected.some((r) => r.layout === "pb.full-art" && r.params.textPlace === "bottom" && /cover drawn detail/.test(r.why)), "…and the rejected bottom placement says why", a1.choice.rejected);
ok(overlaysOnArt(a1.pages[0].objects, () => lowSubject).every((o) => o.share <= COVER_LIMIT), "no word or panel on the page covers drawn detail");

// Detail everywhere: the words get their own place, the picture is shown whole.
const busy = factsOf2k(picture(256, 256, { busyAll: true }));
const a2 = autoStoryPage(base, { text: words, emphasis: [], art: art("a2"), layout: "full", textPlace: "top" }, busy);
const stamp2 = a2.pages[0].objects.find(isArt) as StampData;
ok(a2.choice.layout === "pb.image-above" && !stamp2.crop, "a picture busy everywhere: image above, text below, nothing over it and no crop", a2.choice);
ok(a2.pages[0].objects.filter((o) => o.kind === "text").every((t) => !rectsOverlap(objectRect(t), objectRect(stamp2))), "the words don't touch the picture");

// Letterbox bars: trimmed non-destructively; the picture never shows them.
const a3 = autoStoryPage(base, { text: words, emphasis: [], art: art("a3"), layout: "full", textPlace: "top" }, barred);
const stamp3 = a3.pages[0].objects.find(isArt) as StampData;
ok(Boolean(stamp3.crop) && stamp3.crop!.y >= crop!.y - 1 && stamp3.crop!.y + stamp3.crop!.height <= crop!.y + crop!.height + 1 && stamp3.src === "a3", "the bars stay out of the page (a crop of the same picture; the original untouched)", stamp3.crop);
ok(a3.notes.some((x) => x.code === "art.trimmed"), "…with a note saying so");

// A picture with a border: never edge to edge.
const a4 = autoStoryPage(base, { text: words, emphasis: [], art: art("a4"), layout: "full", textPlace: "top" }, paperMargin);
ok(a4.choice.layout !== "pb.full-art", "a picture with a margin round it isn't placed edge to edge (it would show as a border)", a4.choice.layout);

// Unmeasured picture: words never on it.
ok(!candidates({ text: words, emphasis: [], art: art("x"), layout: "full", textPlace: "top" }, undefined).some((c) => c.layout === "pb.full-art"), "a picture that couldn't be measured never gets words on it");
ok(candidates({ text: words, emphasis: [], art: art("x"), layout: "spot", textPlace: "top" }, lowSubject)[0].layout === "pb.vignette", "the storyboard's small-picture page becomes a vignette");
ok(candidates({ text: words, emphasis: [], art: { src: "w", width: 2048, height: 1152 }, layout: "spread", textPlace: "top" }, lowSubject)[0].layout === "pb.panorama", "a double page becomes a full-width panorama (no fold, no crop)");

// The crop rule: a full-page crop that cuts through the drawn part is refused.
const wideSubject = factsOf2k(picture(256, 144, { blob: [0.02, 0.3, 0.96, 0.5] }));
const wideArt = { src: "wide", width: 2048, height: 1152 };
const cropped = placeArt(wideArt, { left: 0, top: 0, right: 612, bottom: 612 }, "cover", "s");
ok(cropLoss(cropped.stamp, { ...wideSubject, width: 2048, height: 1152 }) > 0.08, "filling a square page with a wide picture would cut its drawn part away (measured)");
const fullWide = layoutFamily("pb.full-art")!.place({ ...base, content: { text: "", art: wideArt }, params: { artFit: "cover" } });
ok(ruleBreaks(fullWide.pages, fullWide.notes, () => ({ ...wideSubject, width: 2048, height: 1152 })).some((w) => /crop/.test(w)), "…and the rules refuse it");

console.log("── the whole digital book");
const pagesIn = [
  { text: "Η μικρή *Χελώνα* περπατάει ήσυχα.", layout: "full" as const, textPlace: "bottom" as const, art: art("p1"), facts: lowSubject, bubble: "Γεια σου, ήλιε!" },
  { text: "Ο Λαγός τρέχει.", layout: "full" as const, textPlace: "top" as const, art: art("p2"), facts: busy },
  { text: "Βήμα, βήμα.", layout: "spot" as const, textPlace: "top" as const, art: art("p3"), facts: lowSubject },
  { text: "Η Λένα γελάει.", layout: "framed" as const, textPlace: "bottom" as const, art: art("p4"), facts: barred },
];
const book = assembleEditorialBook({
  ...base,
  lang: "el",
  title: "Βήμα, Βήμα, Μικρή Χελώνα",
  author: "Μαρία Π.",
  dedication: "Για όλα τα μικρά βήματα.",
  copyright: "© 2026 Μαρία Π.\nΜε την επιφύλαξη παντός δικαιώματος.",
  theEnd: "Τέλος",
  heroName: "Λένα",
  cover: { art: art("cover"), facts: lowSubject },
  pages: pagesIn,
  glow: { light: "data:image/png;base64,", dark: "data:image/png;base64," },
});
const layouts = book.pages.map((p) => p.editorial?.layout);
ok(book.pages.length === 9 && JSON.stringify(layouts.slice(0, 4)) === JSON.stringify(["cover.framed", "matter.title", "matter.copyright", "matter.dedication"]) && layouts[8] === "matter.closing", "cover, title, copyright, dedication, 4 story pages, closing — exactly 9 pages", layouts);
ok(book.pages.every((p, i) => p.pageNumber === i + 1 && p.space?.bleed === 0 && !p.isBlankBack && p.objects.length > 0), "numbered in order, no bleed, no blank pages");
ok(book.pages[0].isCover === true && book.pages[0].objects.some((o) => o.kind === "text" && o.slot === "title" && o.text === "Βήμα, Βήμα, Μικρή Χελώνα") && book.pages[0].objects.some(isArt), "the cover: its illustration and the real title");
const story1 = book.pages[4];
const said1 = story1.objects.find((o) => o.kind === "text" && o.slot === "text");
ok(!story1.objects.some((o) => o.kind === "stamp" && o.label === "speech bubble") && said1?.kind === "text" && said1.text.endsWith("\n«Γεια σου, ήλιε!»"), "a classic theme sets the spoken line as words in the story text, in Greek quotation marks (no bubble)", said1?.kind === "text" ? said1.text : said1);
ok(dialogueAsText("Είπε «Γεια!»", "Γεια!", "el") === "Είπε «Γεια!»" && dialogueAsText("He waved.", "Hi!", "en") === "He waved.\n“Hi!”", "…never twice, and in the language's own marks");
const bubbly = assembleEditorialBook({ ...base, design: makeDesign("playful-rounded", "3-5"), lang: "el", title: "Τ", author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: art("cover"), facts: lowSubject }, pages: [pagesIn[0]], glow: { light: "", dark: "" } });
const bStory = bubbly.pages.find((p) => p.editorial?.layout?.startsWith("pb."))!;
const bubble = bStory.objects.find((o) => o.kind === "stamp" && o.label === "speech bubble")!;
ok(Boolean(bubble) && bStory.objects.some((o) => o.kind === "text" && o.text === "Γεια σου, ήλιε!" && o.groupId === bubble.groupId), "a playful theme keeps the speech bubble, grouped with its words");
ok(!bStory.objects.filter((o) => o.kind === "text" && o.slot === "text").some((t) => rectsOverlap(objectRect(t), objectRect(bubble))), "…and it doesn't sit on the story words");
const t1 = story1.objects.find((o) => o.kind === "text" && o.slot === "text");
ok(t1?.kind === "text" && t1.emphasis?.[0] === "Χελώνα" && t1.emphasisColor === design.colors.accent[0], "stars become coloured words in the theme's accent");
const t4 = book.pages[7].objects.find((o) => o.kind === "text" && o.slot === "text");
ok(t4?.kind === "text" && t4.template === "Η {name} γελάει.", "a personalised book keeps the {name} template");
ok(book.choices.length === 5 && book.choices.every((c) => c.reason.length > 10), "every story page and the cover say which layout and why");
ok(book.pages.every((p) => p.objects.filter((o) => o.kind === "text").every((t) => t.kind === "text" && /Literata|Alegreya/.test(t.fontFamily))), "every word in the theme's fonts");
const chosenDesign = designWithChoices("classic-storybook", "3-5", { storyFont: "Comfortaa", titleFont: "T0", emphasisColor: "#123456" }, { storyFont: "S0", titleFont: "T0", emphasisColor: "#c2410c" });
ok(chosenDesign.styles.body.fontFamily === "Comfortaa" && chosenDesign.styles.title.fontFamily === design.styles.title.fontFamily && chosenDesign.colors.accent[0] === "#123456", "the person's own font and colour choices are kept; untouched defaults leave the theme's");

const imm = makeDesign("immersive", "3-5");
const nightBubbles = { ...imm, layout: { ...layoutOf(imm), dialogue: "bubble" as const } };
const night = assembleEditorialBook({ ...base, design: nightBubbles, lang: "el", title: "Τ", author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: art("cover"), facts: lowSubject }, pages: [pagesIn[0]], glow: { light: "", dark: "" } });
const nightBubbleWords = night.pages.flatMap((p) => p.objects).find((o) => o.kind === "text" && o.text === "Γεια σου, ήλιε!");
ok(nightBubbleWords?.kind === "text" && nightBubbleWords.fill === "#2b2118", "on a dark theme the speech bubble's words stay dark (the bubble is white)", nightBubbleWords);
ok(night.pages[1]?.editorial?.layout === "matter.title" && !night.pages.some((p) => p.editorial?.layout === "matter.dedication" || p.editorial?.layout === "matter.copyright"), "no dedication or copyright written: no empty pages for them", night.pages.map((p) => p.editorial?.layout));

console.log("── editorial polish");
// Layout choice by score: every candidate that keeps the rules is weighed, the picture as large as the words allow at full size.
const shortWords = "Ο Λαγός τρέχει.";
const big = autoStoryPage(base, { text: shortWords, emphasis: [], art: art("b1"), layout: "full", textPlace: "bottom" }, busy);
const usualAbove = layoutFamily("pb.image-above")!.place({ ...base, content: { text: shortWords, art: art("b1") }, params: { artFit: "contain" } });
const artArea = (objs: PageObject[]) => objs.filter(isArt).reduce((a, o) => a + o.width * o.height, 0);
ok(big.choice.score !== undefined && artArea(big.pages[0].objects) > artArea(usualAbove.pages[0].objects) * 1.15, "illustration first: with short words the picture is larger than the theme's usual share", { layout: big.choice.layout, params: big.choice.params, score: big.choice.score });
const bigWords = big.pages[0].objects.find((o) => o.kind === "text" && o.role === "storyText");
ok(bigWords?.kind === "text" && bigWords.fontSize === design.styles.body.fontSize, "…and the words keep the theme's full size", bigWords?.kind === "text" ? bigWords.fontSize : null);
ok(big.choice.rejected.some((r) => /scored lower/.test(r.why)), "the other safe layouts are recorded as weighed (scored lower), not just skipped");
const longWords = Array(9).fill(words).join(" ");
const long = autoStoryPage(base, { text: longWords, emphasis: [], art: art("b2"), layout: "full", textPlace: "bottom" }, busy);
const longText = long.pages[0].objects.find((o) => o.kind === "text" && o.role === "storyText");
ok(longText?.kind === "text" && (longText.fontSize === design.styles.body.fontSize || long.choice.score === undefined), "long words: a larger picture is never bought by shrinking the words", { size: longText?.kind === "text" ? longText.fontSize : null, params: long.choice.params });
const sA = scoreLayout(usualAbove.pages, space, design.styles.body.fontSize, { wish: false, place: true, repeat: null, cropLoss: 0, cover: 0 });
const sB = scoreLayout(usualAbove.pages, space, design.styles.body.fontSize, { wish: false, place: true, repeat: "same", cropLoss: 0, cover: 0 });
ok(sB.total < sA.total && sA.text === 1, "rhythm: the same layout as the page before scores lower");
const spotPick = autoStoryPage(base, { text: shortWords, emphasis: [], art: art("b3"), layout: "spot", textPlace: "top" }, lowSubject);
ok(spotPick.choice.layout === "pb.vignette", "the storyboard's small-picture beat is kept (a vignette)", spotPick.choice.layout);
// Dark theme: the small picture gets the same quiet plate as every other picture.
const vig = layoutFamily("pb.vignette")!.place({ ...base, design: imm, content: { text: shortWords, art: art("v") } });
ok(vig.pages[0].objects.some((o) => o.kind === "shape" && o.slot === "mat" && o.fill === layoutOf(imm).plate), "dark theme: a vignette sits on the theme's plate (no bare white square on the dark page)");
// Cover: a short title gives the framed picture more room, at the same title size.
const covUsual = layoutFamily("cover.framed")!.place({ ...base, content: { title: "Ο Πιπ", author: "Μαρία Π.", art: art("cover") } });
const covBig = assembleEditorialBook({ ...base, lang: "el", title: "Ο Πιπ", author: "Μαρία Π.", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: art("cover"), facts: lowSubject }, pages: [pagesIn[1]], glow: { light: "", dark: "" } }).pages[0];
ok(covBig.editorial?.params?.titleShare !== undefined && artArea(covBig.objects) > artArea(covUsual.pages[0].objects), "Classic cover: a smaller title band, a larger cover picture", covBig.editorial?.params);
const tUsual = layoutFamily("cover.framed")!.place({ ...base, content: { title: "Βήμα, Βήμα, Μικρή Χελώνα", author: "Μαρία Π.", art: art("cover") } }).pages[0].objects.find((o) => o.kind === "text" && o.slot === "title");
const tBig = book.pages[0].objects.find((o) => o.kind === "text" && o.slot === "title");
ok(tUsual?.kind === "text" && tBig?.kind === "text" && tBig.fontSize >= tUsual.fontSize * 0.88 && tBig.fontSize >= 2 * design.styles.body.fontSize, "…and the title stays the display line (at least 88% of its usual size)", { usual: tUsual?.kind === "text" ? tUsual.fontSize : 0, now: tBig?.kind === "text" ? tBig.fontSize : 0 });
const nightCover = assembleEditorialBook({ ...base, design: imm, lang: "el", title: "Τ", author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: art("cover"), facts: lowSubject }, pages: [pagesIn[1]], glow: { light: "", dark: "" } });
const scrimShape = nightCover.pages[0].objects.find((o) => o.kind === "shape" && o.slot === "scrim");
ok(nightCover.pages[0].editorial?.layout === "cover.full-art" && scrimShape?.kind === "shape" && (scrimShape.gradient?.length ?? 0) >= 3, "Immersive cover: the picture edge to edge with a real gradient under the title", nightCover.pages[0].editorial?.layout);
const nightFramed = assembleEditorialBook({ ...base, design: imm, lang: "el", title: "Τ", author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: art("cover"), facts: paperMargin }, pages: [pagesIn[1]], glow: { light: "", dark: "" } });
ok(nightFramed.pages[0].editorial?.layout === "cover.framed", "…but a cover picture with white edges keeps the safe framed cover");
// Compact front matter: the person's own words only.
const compactIn = { ...base, lang: "el", title: "Τ", author: "Μαρία Π.", dedication: "Για τη Λένα.", copyright: "© 2026 Μαρία Π.", theEnd: "Τέλος", cover: { art: art("cover"), facts: lowSubject }, pages: [pagesIn[1]], glow: { light: "", dark: "" } };
const compact = assembleEditorialBook({ ...compactIn, frontMatter: "compact" });
const compactL = compact.pages.map((p) => p.editorial?.layout);
ok(JSON.stringify(compactL.slice(0, 3)) === JSON.stringify(["cover.framed", "matter.title", "matter.dedication-copyright"]) && compact.pages.length === 5, "compact: title page, then dedication and copyright on one page", compactL);
const dc = compact.pages[2].objects.filter((o) => o.kind === "text").map((o) => (o.kind === "text" ? o.text : ""));
ok(dc.includes("Για τη Λένα.") && dc.includes("© 2026 Μαρία Π.") && dc.length === 2, "…holding exactly the dedication and copyright the person wrote", dc);
const tight = assembleEditorialBook({ ...compactIn, frontMatter: "compact-no-title" });
ok(tight.pages.map((p) => p.editorial?.layout).join() === "cover.framed,matter.dedication-copyright," + tight.pages[2].editorial?.layout + ",matter.closing", "most compact: no separate title page", tight.pages.map((p) => p.editorial?.layout));
const none = assembleEditorialBook({ ...compactIn, author: "", dedication: "", copyright: "", frontMatter: "compact" });
ok(!none.pages.some((p) => p.editorial?.layout === "matter.dedication-copyright") && !none.pages.some((p) => p.objects.some((o) => o.kind === "text" && /©/.test(o.text))), "nothing written: no page, and no author or copyright made up");
// Closing: a picture already in the book, small, above the closing words.
const closed = assembleEditorialBook({ ...compactIn, closingArt: art("cover") });
const last = closed.pages[closed.pages.length - 1];
const lastArt = last.objects.find(isArt);
ok(last.editorial?.layout === "matter.closing" && last.editorial.params?.artSize === "small" && lastArt?.kind === "stamp" && lastArt.src === "cover" && lastArt.width < space.width * 0.5, "closing page: the cover picture small, above the closing words", lastArt ? { w: lastArt.width } : null);

console.log("── composition first: the words in the corner the picture was painted for");
const rightSubject = factsOf2k(picture(256, 256, { blob: [0.55, 0.45, 0.4, 0.5] }));
const corner = autoStoryPage({ ...base, design: imm }, { text: shortWords, emphasis: [], art: art("c1"), layout: "full", textPlace: "left" }, rightSubject);
const cWords = corner.pages[0].objects.find((o) => o.kind === "text" && o.role === "storyText");
ok(corner.choice.layout === "pb.full-art" && corner.choice.params.textPlace === "left", "a picture with a quiet upper left: full page, the words in that corner", corner.choice);
ok(cWords?.kind === "text" && cWords.x + cWords.width <= space.width * 0.48 + 1 && cWords.y + cWords.height <= space.height * 0.42 + 1 && cWords.align === "left", "…inside the upper-left 48% × 42% the prompt asked to keep quiet", cWords?.kind === "text" ? { x: cWords.x, w: cWords.width, y: cWords.y, h: cWords.height } : null);
const fullStamp = corner.pages[0].objects.find(isArt)!;
ok(space.bleed === 0 && fullStamp.x === 0 && fullStamp.y === 0 && Math.round(fullStamp.width) === Math.round(space.width) && Math.round(fullStamp.height) === Math.round(space.height), "edge to edge on the digital page — no print bleed involved");
const missed = autoStoryPage({ ...base, design: imm }, { text: shortWords, emphasis: [], art: art("c2"), layout: "full", textPlace: "left" }, busy);
ok(!(missed.choice.layout === "pb.full-art" && missed.choice.params.textPlace === "left") && missed.choice.rejected.length > 0, "a picture that didn't keep its corner quiet falls back to a safe layout", missed.choice.layout);

console.log("── words on a light or a dark part of the picture");
const grid = lowSubject.detail;
const withLight = (l: number) => ({ ...lowSubject, light: { w: grid.w, h: grid.h, v: grid.v.map(() => l) } });
const onLight = autoStoryPage({ ...base, design: imm }, { text: shortWords, emphasis: [], art: art("L1"), layout: "full", textPlace: "top" }, withLight(0.85));
const onDark = autoStoryPage({ ...base, design: imm }, { text: shortWords, emphasis: [], art: art("D1"), layout: "full", textPlace: "top" }, withLight(0.15));
const wordsOf = (r: typeof onLight) => r.pages[0].objects.find((o) => o.kind === "text" && o.role === "storyText");
const veilOf = (r: typeof onLight) => r.pages[0].objects.find((o) => o.kind === "shape" && o.slot === "scrim");
const lw = wordsOf(onLight), dw = wordsOf(onDark), lv = veilOf(onLight), dv = veilOf(onDark);
ok(onLight.choice.layout === "pb.full-art" && lw?.kind === "text" && lw.fill === imm.colors.paper && lv?.kind === "shape" && /255,251,242/.test(lv.gradient?.[0]?.[1] ?? ""), "a light area: dark words and only a soft light veil (no dark gradient)", { fill: lw?.kind === "text" ? lw.fill : null, veil: lv?.kind === "shape" ? lv.gradient?.[0] : null });
ok(onDark.choice.layout === "pb.full-art" && dw?.kind === "text" && dw.fill === imm.styles.body.color && dv?.kind === "shape" && !/255,251,242/.test(dv.gradient?.[0]?.[1] ?? ""), "a dark area: light words on the theme's dark gradient", dw?.kind === "text" ? dw.fill : null);

console.log("── quality control");
const qcOk = bookQc({ pages: book.pages, space, age: "3-5", measure, sizes: { cover: { width: 2048, height: 2048 }, p1: { width: 2048, height: 2048 }, p2: { width: 2048, height: 2048 }, p3: { width: 2048, height: 2048 }, p4: { width: 2048, height: 2048 } }, factsOf: (src) => ({ cover: lowSubject, p1: lowSubject, p2: busy, p3: lowSubject, p4: barred })[src] });
ok(qcOk.blocking === 0, "the assembled book has no objective errors", qcOk.items.filter((i) => i.blocking));
ok(!qcOk.items.some((i) => /qc\.(covers|crop_cuts|bars)/.test(i.code)), "…nor words over drawn detail, crops through it or visible bars", qcOk.items.filter((i) => i.group === "heuristic"));
ok(MANUAL_CHECKS.every((m) => qcOk.items.some((i) => i.code === m.code && i.group === "manual" && !i.blocking)), "the checks by eye are listed every time (never ticked automatically)");
const blank: BookPage = { id: "blank", pageNumber: 10, space, lines: [], objects: [] };
const overStamp = book.pages[5].objects.find(isArt) as StampData;
const badPage: BookPage = { ...book.pages[5], id: "bad", objects: [...book.pages[5].objects, { kind: "text", id: "t-over", text: "Πάνω στον λαγό", fontFamily: "Literata", fontSize: 24, fill: "#000000", x: overStamp.x + 20, y: overStamp.y + 20, width: 200, height: 60, rotation: 0, scaleX: 1, scaleY: 1, isDragging: false } as PageObject] };
const qcBad = bookQc({ pages: [badPage, blank], space, age: "3-5", measure, sizes: { p2: { width: 2048, height: 2048 } }, factsOf: (src) => (src === "p2" ? busy : undefined) });
ok(qcBad.items.some((i) => i.code === "qc.empty_page" && i.blocking && i.group === "objective" && i.page === 10), "an empty page is an objective error (blocks the export)");
ok(qcBad.items.some((i) => i.code === "qc.covers_words" && i.group === "heuristic" && !i.blocking && i.params?.n !== undefined), "words over drawn detail: a heuristic warning, with the measure");
const nearEdge: BookPage = { id: "edge", pageNumber: 1, space, lines: [], objects: [{ kind: "text", id: "t-edge", text: "Λέξεις", fontFamily: "Literata", fontSize: 24, fill: "#000000", x: 24, y: 300, width: 200, height: 40, rotation: 0, scaleX: 1, scaleY: 1, isDragging: false, verticalAlign: "top" } as PageObject] };
const edgeDigital = checkLayout({ page: nearEdge, space, age: "3-5", measure, output: "digital" });
const edgePrint = checkLayout({ page: nearEdge, space, age: "3-5", measure, output: "print" });
ok(!edgeDigital.some((x) => x.code.startsWith("layout.text_unsafe")) && edgePrint.some((x) => x.code.startsWith("layout.text_unsafe")), "words 24 pt from the edge: fine on a digital page (never trimmed), too close for print");
const qcMock = bookQc({ pages: [{ ...book.pages[5], id: "m" }], space, age: "3-5", measure, sizes: { p2: { width: 2048, height: 2048 } }, factsOf: () => mock });
ok(qcMock.items.some((i) => i.code === "qc.mockup" && i.group === "heuristic"), "a possible mock-up or frame is flagged for redrawing");

console.log("── digital edition of an existing print book (non-destructive)");
const typo = { font: "Comfortaa", titleFont: "Comfortaa", ink: "#2b2118", emphasisColor: "#c2410c", baseSize: 30, lang: "el", measure, glow: { light: "data:image/png;base64,", dark: "data:image/png;base64," } };
const calm = { x: 0.06, y: 0.04, w: 0.88, h: 0.3, busy: 0.01, light: 0.8 };
const printBook = assemblePictureBook({
  trimSizeId: "8.5x8.5",
  front: { title: "Βήμα, Βήμα, Μικρή Χελώνα", author: "Μαρία Π.", dedication: "Για όλα τα μικρά βήματα.", copyright: "© 2026 Μαρία Π.", theEnd: "Τέλος", titleArt: art("cover") },
  pages: [
    { text: "Η μικρή *Χελώνα* περπατάει.", layout: "full", art: art("p1"), area: calm, bubble: "Γεια!" },
    { text: "Πετάνε!", layout: "spread", art: { src: "wide", width: 2048, height: 1152 }, area: calm },
    { text: "Βήμα, βήμα.", layout: "spot", art: art("p3"), area: calm },
  ],
  cover: { art: art("cover"), area: calm, paper: "#ffffff", blurb: "" },
  typo,
});
const withBlanks: BookPage[] = [...printBook.pages, { id: "b1", pageNumber: 0, space: printBook.pages[0].space, lines: [], objects: [], isBlankBack: true }, { id: "b2", pageNumber: 0, space: printBook.pages[0].space, lines: [], objects: [] }].map((p, i) => ({ ...p, pageNumber: i + 1 }));
const before = JSON.stringify(withBlanks);
const sizes = { cover: { width: 2048, height: 2048 }, p1: { width: 2048, height: 2048 }, wide: { width: 2048, height: 1152 }, p3: { width: 2048, height: 2048 } };
const ed = await digitalEdition(
  { pages: withBlanks, coverPage: printBook.cover.page, title: "Βήμα, Βήμα, Μικρή Χελώνα", design, age: "3-5", space, measure, newId: (k) => `${k}-${++n}`, sizes, factsOf: (src) => (src === "wide" ? wideSubject && { ...wideSubject, width: 2048, height: 1152 } : lowSubject), glow: typo.glow },
  async (pages, to) => pages.map((p) => ({ ...p, space: to }))
);
const edLayouts = ed.pages.map((p) => p.editorial?.layout ?? "kept");
ok(JSON.stringify(withBlanks) === before, "the print book's pages are not changed");
ok(ed.dropped.length === 2 && ed.pages.every((p) => p.space?.bleed === 0 && !p.isBlankBack), "blank pages are left out; every page without bleed", { dropped: ed.dropped });
ok(edLayouts[0] === "cover.framed" && edLayouts[1] === "matter.title" && edLayouts[2] === "matter.copyright" && edLayouts[3] === "matter.dedication" && edLayouts[edLayouts.length - 1] === "matter.closing", "cover, front matter and the closing page recognised", edLayouts);
ok(edLayouts.filter((l) => l?.startsWith("pb.")).length === 3 && edLayouts.includes("pb.vignette") && edLayouts.includes("pb.panorama"), "three story pages: the double page read as one (a panorama), the small picture as a vignette", edLayouts);
ok(ed.pages.some((p) => p.objects.some((o) => o.kind === "text" && o.slot === "text" && o.text.includes("«Γεια!»"))) && !ed.pages.some((p) => p.objects.some((o) => o.kind === "stamp" && o.label === "speech bubble")), "the speech bubble's words come along — as story words in a classic theme");
ok(ed.pages.find((p) => p.editorial?.layout?.startsWith("pb."))?.objects.find((o) => o.kind === "text" && o.slot === "text")?.kind === "text", "story words are real, editable text in the new layout");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
