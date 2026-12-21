// Pagewright 2.0, phase 1B — the visual style library: the 12 presets and
// their schema, the classic styles kept as they were, snapshots frozen into a
// book, custom styles, search/filters/favorites, previews never faked, the
// coloring rules kept under any style, and the preview script's plan and cost
// (no network: nothing is drawn).
import { ALL_PRESETS, CLASSIC_PRESETS, cleanCustomStyle, cleanSnapshot, composeStylePrompt, customPreset, duplicateAsCustom, filterStyles, presetById, previewPrompt, recommendedFor, snapshotOf, STYLE_PRESETS, type StylePreset } from "../../src/lib/styleLibrary";
import { ART_STYLES, PALETTES } from "../../src/lib/pictureBookStyles";
import { buildSheetPrompt } from "../../src/services/pictureBook";
import { buildLineArtPrompt } from "../../src/services/aiGenerator";
import { estimatePreviewCost, planPreviews, previewFile } from "../../src/lib/stylePreviewPlan";
import { parseSession, serializeSession, type SessionState } from "../../src/utils/pictureBookSession";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- the 12 presets, complete
const WANTED = ["Magical Watercolor", "Cinematic 3D", "Gouache Storybook", "Colored Pencil", "Paper Craft", "Clay Illustration", "Cinematic Fantasy", "Vintage Encyclopedia", "Historical Illustration", "Bold & Easy Coloring", "Detailed Coloring", "Culinary Editorial"];
ok(STYLE_PRESETS.length === 13 && [...WANTED, "Premium Watercolor"].every((n) => STYLE_PRESETS.some((p) => p.name.en === n)), "the 12 requested presets and the composition-first Premium Watercolor are in the library", STYLE_PRESETS.map((p) => p.name.en).join(", "));
const ids = ALL_PRESETS.map((p) => p.id);
ok(new Set(ids).size === ids.length && ids.every((id) => /^[a-z0-9-]{2,64}$/.test(id)), "every style id is unique and URL-safe");
const missing = (p: StylePreset) =>
  [
    !p.name.en && "name.en", !p.name.el && "name.el", !p.description.en && "description.en", !p.description.el && "description.el",
    p.categories.length === 0 && "categories", p.audiences.length === 0 && "audiences", p.masterPrompt.length < 80 && "masterPrompt",
    p.negative.length === 0 && "negative", p.palettes.length === 0 && "palettes", !p.lighting && "lighting", !p.texture && "texture",
    !p.rendering && "rendering", p.composition.length === 0 && "composition", !p.textSafe && "textSafe", p.aspectRatios.length === 0 && "aspectRatios",
    !p.references && "references", p.version < 1 && "version", p.schema !== 1 && "schema",
    // color styles: real palettes in words and swatches; coloring styles: black ink on white, no color in the prompt
    p.palettes.some((x) => (p.output === "color" ? !x.prompt || x.colors.length < 3 : x.prompt !== "" || x.colors.join() !== "#111111,#ffffff") || x.colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) && "palette colors",
  ].filter(Boolean);
for (const p of STYLE_PRESETS) ok(missing(p).length === 0, `${p.id}: every field of the schema is filled`, missing(p).join(", "));
ok(STYLE_PRESETS.every((p) => p.preview.status === "placeholder" ? p.preview.src === null : Boolean(p.preview.src && p.preview.model)), "a preview is either a real recorded picture or an honest placeholder (never a fake src)");

// ---- original: no named artists, studios, books or characters
const NAMES = /\b(pixar|disney|dreamworks|ghibli|miyazaki|beatrix|potter|sendak|seuss|carle|quentin blake|rackham|mucha|moebius|norman rockwell|van gogh|monet|tolkien|marvel|harry|winnie|peppa|in the style of)\b/i;
const text = (p: StylePreset) => [p.masterPrompt, ...p.negative, p.lighting, p.texture, p.rendering, ...p.composition, p.description.en, p.references].join(" ");
const named = STYLE_PRESETS.filter((p) => NAMES.test(text(p).replace(/no imitation of any named artist, studio, film, book or existing character/gi, "")));
ok(named.length === 0, "no preset names or imitates an artist, studio, book or character", named.map((p) => p.id).join());
ok(STYLE_PRESETS.every((p) => p.negative.some((n) => /no imitation of any named artist/.test(n))), "every preset tells the model not to imitate anyone");

// ---- coloring presets keep the coloring rules
const coloring = STYLE_PRESETS.filter((p) => p.output === "lineart");
ok(coloring.map((p) => p.id).sort().join() === "bold-easy-coloring,detailed-coloring", "the two coloring presets draw line art", coloring.map((p) => p.id).join());
for (const p of coloring) {
  const note = composeStylePrompt(snapshotOf(p));
  const prompt = buildLineArtPrompt({ subject: "a cat", styleNote: note });
  const plain = buildLineArtPrompt({ subject: "a cat" });
  const rules = plain.split("\n").filter((l) => /black|white|color|shading|outline/i.test(l));
  ok(rules.length > 0 && rules.every((l) => prompt.includes(l)) && prompt.includes(note.split("\n")[0]), `${p.id}: added to the line-art rules, never replacing them`);
}

// ---- the classic styles: unchanged ids, unchanged prompts
ok(ART_STYLES.every((s) => presetById(s.id)?.family === "classic") && CLASSIC_PRESETS.length === ART_STYLES.length, "every original style id still resolves (old books, sessions and series)");
ok(CLASSIC_PRESETS.every((p) => p.palettes[0].id === PALETTES[0].id && p.palettes.length === PALETTES.length), "the classic styles keep the shared colors, 'As the style' first (the old default)");
let same = true;
for (const s of ART_STYLES)
  for (const pal of PALETTES) {
    const look = { style: s.id, palette: pal.id, age: "3-5" as const };
    const before = buildSheetPrompt({ name: "Λένα", look: "a girl" }, look, false);
    const frozen = buildSheetPrompt({ name: "Λένα", look: "a girl" }, { ...look, spec: snapshotOf(presetById(s.id)!, { paletteId: pal.id }) }, false);
    if (before !== frozen) { same = false; console.log(before, "\n---\n", frozen); }
  }
ok(same, "a classic style frozen into a snapshot gives exactly the prompt it gave before the library");

// ---- snapshots: frozen, bounded, overridable
const wc = presetById("magical-watercolor")!;
const snap = snapshotOf(wc, { paletteId: wc.palettes[1]?.id });
ok(snap.id === "magical-watercolor" && snap.version === wc.version && snap.paletteId === (wc.palettes[1]?.id ?? wc.palettes[0].id) && snap.source === "preset", "a snapshot records the style, its version and the palette chosen");
const before = composeStylePrompt(snap);
(wc as { masterPrompt: string }).masterPrompt = "CHANGED LATER";
ok(composeStylePrompt(snap) === before && !before.includes("CHANGED LATER"), "a later change to the preset doesn't change a book's frozen style");
const over = snapshotOf(presetById("paper-craft")!, { overrides: { lighting: "moonlight", negative: ["no cats"] } });
ok(over.lighting === "moonlight" && over.negative.join() === "no cats" && composeStylePrompt(over).includes("Lighting: moonlight"), "a book's own adjustments go into its snapshot only");
ok(presetById("paper-craft")!.lighting !== "moonlight", "…and never into the preset");
const hostile = cleanSnapshot({ id: "x<script>", masterPrompt: "a".repeat(5000), negative: Array(50).fill("n"), version: -3, source: "admin", output: "video" });
ok(hostile !== null && hostile.id === "xscript" && hostile.masterPrompt.length === 1200 && hostile.negative.length === 10 && hostile.version === 1 && hostile.source === "preset" && hostile.output === "color", "a snapshot from the browser is bounded and cleaned before any prompt is made of it");
ok(cleanSnapshot({ id: "x" }) === null && cleanSnapshot("nope") === null && cleanSnapshot(null) === null, "a snapshot without art direction is refused");

// ---- custom styles
const copy = duplicateAsCustom(presetById("gouache-storybook")!, "My gouache");
ok(/^custom-[a-z0-9]{4,40}$/.test(copy.id) && copy.basedOn === "gouache-storybook" && copy.version === 1 && copy.masterPrompt === presetById("gouache-storybook")!.masterPrompt, "duplicating a preset makes an independent style of one's own");
copy.negative.push("mine only");
ok(!presetById("gouache-storybook")!.negative.includes("mine only"), "editing the copy leaves the preset alone");
const cp = customPreset(copy);
ok(cp.family === "custom" && cp.preview.status === "placeholder" && snapshotOf(cp).source === "custom", "a custom style is used like a preset, its snapshot marked custom");
ok(cleanCustomStyle({ name: "", masterPrompt: "x" }) === null && cleanCustomStyle({ name: "x", masterPrompt: "" }) === null, "a custom style needs a name and art direction");
const cleaned = cleanCustomStyle({ id: "custom-abcd", name: "n".repeat(300), masterPrompt: "m", palette: { colors: ["#123456", "red", "#zzzzzz", "#abcdef"] }, version: 4, output: "lineart" })!;
ok(cleaned.name.length === 80 && cleaned.palette.colors.join() === "#123456,#abcdef" && cleaned.version === 4 && cleaned.output === "lineart", "a custom style is bounded: name length, real hex colors only, its version kept");

// ---- search, filters, favorites, recommended
ok(filterStyles(ALL_PRESETS, { query: "χαρτ" }).some((p) => p.id === "paper-craft"), "search finds a style by its Greek name");
ok(filterStyles(ALL_PRESETS, { query: "watercolor" }).some((p) => p.id === "magical-watercolor"), "…and its English one");
ok(filterStyles(ALL_PRESETS, { output: "lineart" }).every((p) => p.output === "lineart"), "a coloring flow sees only line-art styles");
ok(filterStyles(ALL_PRESETS, { category: "cookbook" }).every((p) => p.categories.includes("cookbook")) && filterStyles(ALL_PRESETS, { category: "cookbook" }).some((p) => p.id === "culinary-editorial"), "the book-type filter");
ok(filterStyles(ALL_PRESETS, { family: "fantasy-editorial" }).every((p) => p.family === "fantasy-editorial"), "the family filter");
ok(filterStyles(ALL_PRESETS, { family: "favorites", favorites: ["clay-illustration"] }).map((p) => p.id).join() === "clay-illustration" && filterStyles(ALL_PRESETS, { family: "favorites" }).length === 0, "favorites show just the starred styles");
ok(recommendedFor("picture-book", "color").length > 0 && recommendedFor("picture-book", "color").every((id) => presetById(id)!.output === "color") && recommendedFor("coloring-book", "lineart").length > 0, "each kind of book has recommended styles of the right output");

// ---- sessions carry the frozen style
const state = {
  v: 1, step: "story",
  setup: { source: "own", idea: "", taleId: null, storyLang: "el", age: "3-5", pageCount: 12, styleId: "magical-watercolor", paletteId: snap.paletteId, trimId: "8.5x8.5", storyFont: "Comfortaa", titleFont: "Baloo", emphasisColor: "#c2410c", author: "", lang2: "", heroOn: false, heroName: "", heroLook: "", seriesId: null, narrate: false, styleSnapshot: snap, styleOverrides: { texture: "linen" } },
  plan: null, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {},
} as unknown as SessionState;
const back = parseSession(JSON.parse(JSON.stringify(serializeSession(state))));
ok(back !== null && back.setup.styleSnapshot?.masterPrompt === snap.masterPrompt && back.setup.styleSnapshot.version === snap.version && back.setup.styleOverrides.texture === "linen", "a resumed session keeps the style it began with, and its adjustments");
const old = JSON.parse(JSON.stringify(serializeSession(state)));
delete old.setup.styleSnapshot; delete old.setup.styleOverrides;
const oldBack = parseSession(old);
ok(oldBack !== null && oldBack.setup.styleSnapshot === null && JSON.stringify(oldBack.setup.styleOverrides) === "{}", "a session saved before the library still opens");

// ---- previews: planned, costed, never drawn here
const plan = planPreviews(STYLE_PRESETS, {});
ok(plan.jobs.length === 13 && plan.jobs.every((j) => j.reason === "missing" && j.file === previewFile(j.id, j.version) && j.file.endsWith(`@v${j.version}.webp`)), "with no previews, all 13 are planned under stable versioned names");
const have = { "paper-craft": { src: "/style-previews/paper-craft@v1.webp", styleVersion: presetById("paper-craft")!.version, model: "m", width: 1, height: 1 } };
ok(planPreviews(STYLE_PRESETS, have).jobs.length === 12, "a current preview isn't drawn again");
ok(planPreviews(STYLE_PRESETS, { "paper-craft": { ...have["paper-craft"], styleVersion: 0 } }).jobs.find((j) => j.id === "paper-craft")?.reason === "outdated", "a preview of an older style version is redrawn");
const only = planPreviews(STYLE_PRESETS, have, { only: ["paper-craft", "nope"] });
ok(only.jobs.length === 0 && only.skipped.some((s) => s.id === "nope") && planPreviews(STYLE_PRESETS, have, { only: ["paper-craft"], force: true }).jobs[0]?.reason === "asked", "--only picks styles; a current one only with --force; unknown ids are reported");
ok(planPreviews(CLASSIC_PRESETS, {}).jobs.length === 0 && previewPrompt(CLASSIC_PRESETS[0]) === null, "classic styles have no benchmark preview");
const subjects = (fam: string) => STYLE_PRESETS.filter((p) => p.family === fam).every((p) => previewPrompt(p)!.includes(fam === "children" ? "woodland fox" : fam === "coloring" ? "Greek village café" : fam === "culinary" ? "Mediterranean dish" : "glowing"));
ok(["children", "fantasy-editorial", "coloring", "culinary"].every(subjects), "the benchmark subjects: fox, portal, Greek village café, Mediterranean dish");
const flash = estimatePreviewCost(12, "flash");
const pro4 = estimatePreviewCost(12, "pro-4k");
ok(flash.requests === 12 && flash.perPicture > 0.03 && flash.perPicture < 0.05 && flash.worstCase === Math.round(flash.expected * 2 * 10_000) / 10_000 && pro4.perPicture > 0.2 && pro4.perPicture < 0.3, "the cost estimate: ~$0.04 a Flash picture, ~$0.24 at 4K, worst case with one retry each", JSON.stringify({ flash, pro4 }));

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
