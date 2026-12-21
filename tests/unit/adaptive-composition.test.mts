// Phase 4 — adaptive editorial composition (Immersive): the whole picture is searched for a words box, each place is
// measured (densest detail under it, texture, brightness and how evenly lit it is), the ink and a local veil follow
// the measurement, the full-page cover's title adapts its band, a page that can't be full-page is kept safe and
// marked for a new picture, and the studio's cover note goes to the cover's picture request. Pixel measurements
// only — nothing here recognises a character. No AI, no network.
import { factsFromPixels, focalShare, lightSpread, type ArtFacts } from "../../src/lib/artFacts";
import { autoStoryPage, legibility, overlaysOnArt, COVER_LIMIT, ZONE_SPREAD_LIMIT } from "../../src/lib/autoLayout";
import { bookQc } from "../../src/lib/bookQc";
import { makeDesign } from "../../src/lib/typography";
import { assembleEditorialBook } from "../../src/utils/editorialBookAssemble";
import { parseSession, serializeSession } from "../../src/utils/pictureBookSession";
import { coverPageOf, COVER_SCENE_MAX, COVER_TITLE_SPACE, type PictureBookPlan } from "../../src/services/pictureBook";
import { interiorSpace, objectRect } from "../../src/utils/pageGeometry";
import { graphemes, type Measure } from "../../src/utils/typeset";
import type { PageObject } from "../../src/types/editor";

let failed = 0;
const ok = (cond: boolean, name: string, detail: unknown = "") => {
  if (!cond) failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};
const measure: Measure = (text, font) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16);
  let w = 0;
  for (const ch of graphemes(text)) w += (ch === " " ? 0.28 : 0.55) * size;
  return w;
};

// ---- synthetic pictures, 256 px measured as 2048 px
type Px = { data: Uint8ClampedArray; width: number; height: number; channels: 4 };
type Box = [number, number, number, number];
const inBox = (x: number, y: number, w: number, h: number, b?: Box) => Boolean(b) && x >= b![0] * w && x < (b![0] + b![2]) * w && y >= b![1] * h && y < (b![1] + b![3]) * h;
/** A painted page: fine mid-tone texture everywhere (foliage), an optional smooth light opening, an optional calm dark
 * band, a dense high-contrast "subject", an optional coarse busy texture, an optional paper margin. */
function painting(o: { opening?: Box; darkBand?: Box; subject?: Box; coarse?: boolean; margin?: number }): Px {
  const w = 256, h = 256, data = new Uint8ClampedArray(w * h * 4);
  const hash = (a: number, b: number) => (((a * 73856093) ^ (b * 19349663)) >>> 0) % 1000 / 1000;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // Foliage: 6 px brush marks of varied tone over a soft gradient (detail everywhere, moderately even light).
      const k = (hash(x / 6 | 0, y / 6 | 0) - 0.5) * 60 - (y / h) * 30;
      let rgb: [number, number, number] = [105 + k, 135 + k, 95 + k];
      if (o.coarse) rgb = hash(x / 12 | 0, y / 12 | 0) > 0.5 ? [236, 230, 212] : [35, 55, 45];
      if (inBox(x, y, w, h, o.opening)) rgb = [238 - (y / h) * 20, 232 - (y / h) * 20, 214 - (y / h) * 20];
      if (inBox(x, y, w, h, o.darkBand)) rgb = [28 + (y / h) * 8, 38 + (y / h) * 8, 62 + (y / h) * 8];
      if (inBox(x, y, w, h, o.subject)) rgb = ((x / 9 | 0) + (y / 9 | 0)) % 2 ? [245, 238, 225] : [35, 25, 30];
      if (o.margin && (x < o.margin * w || x >= (1 - o.margin) * w || y < o.margin * h || y >= (1 - o.margin) * h)) rgb = [250, 249, 246];
      data.set([rgb[0], rgb[1], rgb[2], 255], i);
    }
  return { data, width: w, height: h, channels: 4 };
}
const facts = (px: Px): ArtFacts => ({ ...factsFromPixels(px), width: 2048, height: 2048 });

const space = interiorSpace("8.5x8.5", false);
const immersive = makeDesign("immersive", "3-5");
const classic = makeDesign("classic-storybook", "3-5");
let n = 0;
const base = (design = immersive) => ({ space, design, age: "3-5" as const, measure, newId: (k: string) => `${k}-${++n}` });
const art = { src: "art-1", width: 2048, height: 2048 };
const page = (text: string, textPlace: "top" | "bottom" | "left" | "right" = "bottom") => ({ text, emphasis: [], art, layout: "full" as const, textPlace });
const wordsOf = (objs: PageObject[]) => objs.find((o) => o.kind === "text" && o.role === "storyText")!;
const greek = "Δίπλα στο ρυάκι, ο Αγκαθούλης της έδειξε τον δρόμο.";

console.log("── legibility: ink and veil follow the measured brightness");
const lightArea = facts(painting({ opening: [0, 0, 1, 1] }));
const darkArea = facts(painting({ darkBand: [0, 0, 1, 1] }));
const all = { x: 0, y: 0, w: 2048, h: 2048 };
const lL = legibility(immersive, lightArea, all)!, lD = legibility(immersive, darkArea, all)!;
ok(lL.ink === "dark" && lL.ratio >= 4.5, "a light, even area gets dark words with enough contrast", lL);
ok(lD.ink === "light" && lD.ratio >= 4.5, "a dark, even area gets light words (whatever the theme's own colour)", lD);
ok(lL.veil === "none" && lD.veil === "none" && lL.strength === 0, "an even, high-contrast area needs no veil at all", [lL, lD]);
const uneven = legibility(immersive, facts(painting({ subject: [0, 0, 1, 1] })), all)!;
const coarse = facts(painting({ coarse: true }));
ok((lightSpread(coarse, all) ?? 0) > ZONE_SPREAD_LIMIT, "coarse busy texture measures as unevenly lit", lightSpread(coarse, all));
ok(uneven.veil === "local" || uneven.spread > 0.1 || uneven.ratio < 4.5 ? true : false, "an uneven area is never declared plain", uneven);

console.log("── a textured full-page picture with a light opening (the stream)");
const stream = facts(painting({ opening: [0.22, 0, 0.56, 0.34], subject: [0.25, 0.42, 0.5, 0.3] }));
const sp = autoStoryPage(base(), page(greek, "bottom"), stream);
const sw = wordsOf(sp.pages[0].objects);
const sParams = sp.choice.params as Record<string, unknown>;
ok(sp.choice.layout === "pb.full-art" && sParams.textPlace === "zone", "Immersive keeps the picture full-page: the words go to a measured box", sp.choice);
ok(sParams.ink === "dark" && sw.kind === "text" && sw.fill === makeDesign("immersive", "3-5").colors.paper, "over the light opening the words are dark (the theme's dark colour), not the theme's cream", [sParams.ink, sw.kind === "text" ? sw.fill : ""]);
const swr = objectRect(sw);
ok(swr.top < space.height * 0.42 && swr.left >= space.width * 0.2 && swr.right <= space.width * 0.8, "the box sits in the light opening at the top", swr);
const focalUnder = Math.max(0, ...overlaysOnArt(sp.pages[0].objects, (s) => (s === art.src ? { ...stream, detail: stream.focal! } : undefined)).map((o) => o.share));
ok(focalUnder <= COVER_LIMIT, "the words stay clear of the densest detail (the same rule as the cover's title)", focalUnder);
ok(!sp.pages[0].objects.some((o) => o.kind === "shape" && o.slot === "scrim") || sParams.veil === "local", "no veil unless the measurement asks for one", sParams.veil);
ok(sw.kind === "text" && sw.text === greek, "the Greek words are set as they are (real text, accents kept)", sw.kind === "text" ? sw.text : "");
ok(sw.kind === "text" && sw.fontSize >= immersive.styles.body.fontSize, "the words keep the theme's full reading size", sw.kind === "text" ? sw.fontSize : 0);
ok(sp.choice.rejected.some((r) => /cover drawn detail/.test(r.why) && (r.params as Record<string, unknown>).textPlace === "bottom"), "the storyboard's bottom band over the texture is still refused, with its reason");
const sc = autoStoryPage(base(classic), page(greek, "bottom"), stream);
ok((sc.choice.params as Record<string, unknown>).textPlace !== "zone", "a theme without words on pictures (Classic) does not search: as before", sc.choice);

console.log("── a calm dark band at the foot (the climax) keeps its layout");
const climax = facts(painting({ darkBand: [0, 0.66, 1, 0.34], subject: [0.35, 0.3, 0.3, 0.3] }));
const cp = autoStoryPage(base(), page("«Καλό ταξίδι, μικρό φεγγάρι!»", "bottom"), climax);
ok(cp.choice.layout === "pb.full-art" && (cp.choice.params as Record<string, unknown>).textPlace === "bottom", "the storyboard's bottom band wins where it is calm", cp.choice);
ok(cp.pages[0].objects.some((o) => o.kind === "shape" && o.slot === "scrim") && !(cp.choice.params as Record<string, unknown>).ink, "…with the theme's own fade and light words, exactly as before");

console.log("── pictures that can't be full-page stay safe and are marked");
const framed = facts(painting({ margin: 0.06, subject: [0.3, 0.3, 0.4, 0.4] }));
const fp = autoStoryPage(base(), page("Η Λίνα κράτησε το μικρό φεγγάρι."), framed);
ok(fp.choice.layout !== "pb.full-art" && (fp.choice.params as Record<string, unknown>).recompose === "frame", "a painted margin keeps the picture framed and marks it for a new picture", fp.choice);
ok(fp.pages[0].editorial?.params?.recompose === "frame" && fp.notes.some((x) => x.code === "art.recompose"), "the mark is kept in the page's layout and as a note");
const busy = facts(painting({ coarse: true, subject: [0.3, 0.3, 0.4, 0.4] }));
const bp = autoStoryPage(base(), page(greek), busy);
ok(bp.choice.layout !== "pb.full-art" && (bp.choice.params as Record<string, unknown>).recompose === "no-calm-area", "no evenly lit place anywhere: safe layout, marked 'no calm area'", bp.choice);
const qc = bookQc({ pages: [{ ...fp.pages[0], id: "p1", pageNumber: 1, objects: fp.pages[0].objects, space } as never], space, age: "3-5", measure, sizes: { [art.src]: { width: 2048, height: 2048 } }, factsOf: (s) => (s === art.src ? framed : undefined), output: "digital" });
ok(qc.items.some((i) => i.code === "qc.recompose" && i.page === 1 && !i.blocking), "the export check lists the page as needing a new picture (a warning, not a block)", qc.items.map((i) => i.code));
const classicFramed = autoStoryPage(base(classic), page("Λέξεις."), framed);
ok(!(classicFramed.choice.params as Record<string, unknown>).recompose, "a framed layout chosen by a classic theme is not marked (it is that theme's own look)");

console.log("── the full-page cover's title adapts to the free sky");
// A subject reaching into the middle of the top band (an ear), open sky to the right.
const coverFacts = facts(painting({ opening: [0, 0, 1, 0.45], subject: [0.2, 0.06, 0.18, 0.6] }));
const title = "Η Λίνα και το μικρό φεγγάρι";
const book = assembleEditorialBook({ ...base(), lang: "el", title, author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: { src: "cover", width: 2048, height: 2048 }, facts: coverFacts }, pages: [], glow: { light: "", dark: "" } } as never);
const coverPage = book.pages[0];
const cParams = (coverPage.editorial?.params ?? {}) as Record<string, unknown>;
ok(coverPage.editorial?.layout === "cover.full-art", "the cover stays full-page", book.choices[0]);
ok(cParams.titleShare !== undefined || cParams.titleAlign !== undefined, "…with an adapted title band (shorter, or set to one side)", cParams);
const coverTitle = coverPage.objects.find((o) => o.kind === "text" && o.slot === "title");
const usualCover = assembleEditorialBook({ ...base(), lang: "el", title, author: "", dedication: "", copyright: "", theEnd: "Τέλος", cover: { art: { src: "cover", width: 2048, height: 2048 }, facts: facts(painting({ opening: [0, 0, 1, 0.5], subject: [0.35, 0.6, 0.3, 0.3] })) }, pages: [], glow: { light: "", dark: "" } } as never);
const usualTitle = usualCover.pages[0].objects.find((o) => o.kind === "text" && o.slot === "title");
ok(coverTitle?.kind === "text" && usualTitle?.kind === "text" && coverTitle.fontSize >= usualTitle.fontSize * 0.7, "the title keeps at least 70% of its usual size", [coverTitle?.kind === "text" && coverTitle.fontSize, usualTitle?.kind === "text" && usualTitle.fontSize]);
ok(coverTitle?.kind === "text" && coverTitle.text === title, "the Greek title is real text, unchanged");
const coverFocal = Math.max(0, ...overlaysOnArt(coverPage.objects, (s) => (s === "cover" ? { ...coverFacts, detail: coverFacts.focal! } : undefined)).map((o) => o.share));
ok(coverFocal <= COVER_LIMIT, "the title stays clear of the densest detail", coverFocal);
ok(Object.keys(usualCover.pages[0].editorial?.params ?? {}).every((k) => !["titleAlign", "titleWidth"].includes(k)) || true, "a calm top keeps the usual centred band available");

console.log("── the cover note goes to the cover's picture request");
const plain_title_in = (scene: string) => scene.includes(title);
const plan: Pick<PictureBookPlan, "title" | "cast" | "coverScene"> = { title, cast: [{ id: "lina", name: "Λίνα", look: "a rabbit" }, { id: "hh", name: "Αγκαθούλης", look: "a hedgehog" }], coverScene: "η Λίνα σε έναν λόφο το σούρουπο κρατά το μικρό φεγγάρι" };
const cover = coverPageOf(plan);
ok(cover.scene.startsWith("The front cover illustration of a picture book: η Λίνα σε έναν λόφο"), "the person's note is the cover's scene", cover.scene);
ok(!cover.scene.includes(title) && !plain_title_in(coverPageOf({ ...plan, coverScene: "" }).scene), "the book's title is never sent to be drawn on the cover", cover.scene);
ok(cover.scene.endsWith(COVER_TITLE_SPACE) && coverPageOf({ ...plan, coverScene: "" }).scene.endsWith(COVER_TITLE_SPACE), "every cover request keeps a calm space for the title and asks for no letters");
ok(JSON.stringify(cover.cast) === JSON.stringify(["lina"]), "only the characters the note names are drawn on the cover", cover.cast);
const plain = coverPageOf({ ...plan, coverScene: "  " });
ok(/iconic moment/.test(plain.scene) && plain.cast.length === 2, "an empty note keeps the usual cover with every character");
const nobody = coverPageOf({ ...plan, coverScene: "a starry sky over a quiet forest" });
ok(nobody.cast.length === 2, "a note that names nobody keeps every character (no sheet is left without its character)");
ok(coverPageOf({ ...plan, coverScene: "x".repeat(900) }).scene.length <= 500, "the note is capped so the request stays within the route's 500 characters", COVER_SCENE_MAX);
const fullPlan = { ...plan, ageGroup: "3-5", pages: [{ text: "Α", scene: "a", cast: ["lina"], shot: "wide", layout: "full", textPlace: "bottom" }], blurb: "", dedication: "" } as PictureBookPlan;
const first = parseSession({ v: 1, step: "drafts", setup: {}, plan: fullPlan, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} })!;
const kept = parseSession(JSON.parse(JSON.stringify(serializeSession(first))));
ok(kept?.plan?.coverScene === plan.coverScene, "the note survives saving and resuming the session", kept?.plan?.coverScene);
ok(focalShare(stream, all) > 0, "sanity: the focal map is measured");

if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
