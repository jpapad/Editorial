// Pagewright 2.0, phase 1D — the Art Director engine: the storyboard model
// (cleaning, fingerprint, snapshots), the deterministic scene-direction
// engine (story beats, shot types, sequence variety, age and coloring
// rules), page geometry, continuity checks, the extended prompt hierarchy
// (sections 6 and 7 only with an approved direction — 1C unchanged without),
// the Edit-with-Words guard, the AI suggestion's safety net and the session.
// No network.
import {
  alignStoryboard,
  approveClean,
  blocking,
  cleanScene,
  cleanStoryboard,
  cleanStoryboardSnapshot,
  cleanStoryboardState,
  COLORING_KINDS,
  compositionGeometry,
  continuityReport,
  DIRECTION_PROMPT_VERSION,
  freezeStoryboard,
  instructionConflicts,
  kindFitsShot,
  placeWords,
  proposeScene,
  proposeStoryboard,
  purposeOf,
  readyToApprove,
  sequenceAdvice,
  storyboardFingerprint,
  type DirectedPage,
  type Storyboard,
} from "../../src/lib/artDirection";
import { cleanBibleContent, freezeBible } from "../../src/lib/visualBible";
import { COLORING_LINE, composeBibleArt, editKeepLines, PRECEDENCE_LINE, type BibleArtRequest } from "../../src/services/bibleArt";
import { NO_TEXT } from "../../src/services/pictureBook";
import { buildEditPrompt } from "../../src/services/aiGenerator";
import { buildDirectionPrompt, parseDirectionSuggestion } from "../../src/services/artDirector";
import { parseSession, serializeSession, type SessionState } from "../../src/utils/pictureBookSession";
import { parseImageMeta } from "../../src/lib/imageAsset";
import { foxBible, REFS, STORY_1D } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const BIBLE_ID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
const SESSION = "6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b";
const bible = cleanBibleContent(foxBible());
const snap = freezeBible(BIBLE_ID, 1, bible);
const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
const opts = { category: "picture-book" as const, trim: "8.5x8.5", bible: { id: BIBLE_ID, version: 1, fingerprint: snap.fingerprint } };
const sb = proposeStoryboard(pages, bible, opts);
const castIds = ["pip", "moss", "wren"];

// ---------------------------------------------------------------- 1D.1 the model
{
  const messy = cleanStoryboard({ category: "x", trim: "", bible: { id: "nope" }, scenes: [{ kind: "drone", camera: "upside-down", purpose: 7, characters: [{ id: "Pip!" }, { id: "pip", pose: "x".repeat(900) }, { id: "pip" }], location: "../etc", props: ["lantern", "lantern", "BAD"], time: "teatime", status: "published", frame: { shot: "extreme", layout: "poster", textPlace: "middle" } }] });
  const s0 = messy.scenes[0];
  ok(messy.category === "picture-book" && messy.trim === "8.5x8.5" && messy.bible === null, "a storyboard is cleaned: unknown category, missing trim and a malformed Bible link fall back");
  ok(s0.kind === "medium" && s0.camera === "eye-level" && s0.purpose === "rising" && s0.time === "" && s0.status === "draft", "unknown enums are clamped to safe defaults");
  ok(s0.characters.length === 1 && s0.characters[0].id === "pip" && s0.characters[0].pose.length === 200, "malformed and repeated character ids are dropped, text is bounded");
  ok(s0.location === null && s0.props.join() === "lantern", "malformed place and object ids are dropped, duplicates removed");
  ok(s0.frame.shot === "medium" && s0.frame.layout === "full" && s0.frame.textPlace === "top", "the frame is clamped to real page fields");
  ok(cleanStoryboard({ scenes: Array.from({ length: 50 }, () => ({})) }).scenes.length === 32, "at most 32 scenes (the longest picture book)");
  ok(cleanStoryboard({ scenes: [{}, {}, {}] }).scenes.map((s) => s.page).join() === "1,2,3", "scenes are numbered by position, never as sent");

  const fp = storyboardFingerprint(sb);
  const shuffled = JSON.parse(JSON.stringify({ scenes: sb.scenes.map((s) => Object.fromEntries(Object.entries(s).reverse())), bible: sb.bible, trim: sb.trim, category: sb.category, schema: 1 }));
  ok(/^[0-9a-f]{16}$/.test(fp) && storyboardFingerprint(shuffled) === fp, "the fingerprint is canonical: key order doesn't change it");
  ok(storyboardFingerprint({ ...sb, scenes: sb.scenes.map((s, i) => (i === 2 ? { ...s, tone: "different" } : s)) }) !== fp, "any change to a scene changes the fingerprint");
  const frozen = freezeStoryboard(SESSION, 3, sb);
  ok(frozen.version === 3 && frozen.fingerprint === fp && frozen.sessionId === SESSION, "a storyboard is frozen with its version and fingerprint");
  ok(cleanStoryboardSnapshot({ ...frozen, fingerprint: "0000000000000000" })?.fingerprint === fp, "a snapshot's fingerprint is recomputed, never trusted as sent");
  ok(cleanStoryboardSnapshot({ ...frozen, sessionId: "local-123" }) === null && cleanStoryboardSnapshot({ ...frozen, version: 0 }) === null, "a snapshot needs a real session id and a version ≥ 1");
  const st = cleanStoryboardState({ draft: sb, approved: frozen });
  ok(st.draft !== null && st.approved?.version === 3 && cleanStoryboardState(null).draft === null, "the session's storyboard state is cleaned (none in an older session)");
}

// ---------------------------------------------------------------- 1D.2 the engine
{
  ok([0, 1, 2, 3, 4, 5].map((i) => purposeOf(i, 6)).join() === "opening,setup,problem,turning,climax,closing", "a six-page story's beats: opening, setup, problem, turning point, climax, closing");
  const twelve = Array.from({ length: 12 }, (_, i) => purposeOf(i, 12));
  ok(twelve[0] === "opening" && twelve[11] === "closing" && twelve.filter((p) => p === "climax").length === 1 && twelve.indexOf("climax") === 8 && twelve[9] === "resolution", "a longer story has one climax about three quarters through, then the resolution");
  ok(sb.scenes.map((s) => s.kind).join() === "establishing,portrait,interaction,action,climax,closing", "the fox story is directed as establishing, emotional close-up, interaction, adventure, climax, quiet closing", sb.scenes.map((s) => s.kind).join());
  ok(sb.scenes.map((s) => s.location ?? "-").join() === "cottage,-,cottage,creek,meadow,cottage", "places come from the Visual Bible by stable id", sb.scenes.map((s) => s.location ?? "-").join());
  ok([1, 3, 4, 5].every((i) => sb.scenes[i].props.includes("lantern")) && !sb.scenes[0].props.length, "the recurring lantern is picked up on the pages that name it, by id");
  ok(sb.scenes[3].variations.includes("lantern-lit") && sb.scenes[2].variations.includes("muddy") && !sb.scenes.some((s) => s.variations.includes("no-scarf")), "approved variations in force are listed per page; an unapproved one never is");
  ok(sb.scenes[0].time === "morning" && sb.scenes[4].time === "dusk" && sb.scenes[5].time === "night", "time of day comes from the scene", sb.scenes.map((s) => s.time).join());
  ok(/sunset/.test(sb.scenes[4].lighting) && /moonlight/.test(sb.scenes[5].lighting), "lighting follows the time of day");
  ok(sb.scenes[1].characters[0].expression.startsWith("tearful") && sb.scenes[1].focal === "Pip's face", "the emotional close-up focuses on the hero's face and feeling");
  ok(sb.scenes[2].focal.startsWith("Moss and Pip") && sb.scenes[2].characters.length === 2, "an interaction focuses on the characters together");
  ok(sb.scenes.every((s, i) => s.frame.layout === pages[i].layout && s.frame.textPlace === pages[i].textPlace && kindFitsShot(s.kind, s.frame.shot)), "every frame keeps the page's layout and words place, and a shot that fits its kind");
  ok(sb.scenes.every((s) => s.status === "draft") && sb.bible?.fingerprint === snap.fingerprint, "a proposal is all drafts, tied to the Bible version it was planned against");
  ok(JSON.stringify(proposeStoryboard(pages, bible, opts)) === JSON.stringify(sb), "the proposal is deterministic");
  ok(sb.scenes.every((s) => !JSON.stringify(s).includes("teal")), "no canonical look is copied into a scene (it stays in the Bible)");

  const young = proposeStoryboard(pages, bible, { ...opts, age: "3-5" });
  ok(young.scenes.every((s) => s.camera === "eye-level" || s.camera === "high"), "for ages 3–5: no dramatic low or bird's-eye camera");
  const coloring = proposeStoryboard(pages, bible, { ...opts, category: "coloring" });
  ok(coloring.scenes.every((s) => COLORING_KINDS.includes(s.kind) && s.lighting === "" && s.depth === "medium" && (s.camera === "eye-level" || s.camera === "high")), "a coloring book gets no cinematic shots, lighting or depth of field");

  const same: DirectedPage[] = Array.from({ length: 6 }, () => ({ scene: "Pip walks along the path", cast: ["pip"], shot: "medium", layout: "full", textPlace: "top" }));
  const varied = proposeStoryboard(same, bible, opts);
  ok(!sequenceAdvice(varied).some((a) => a.note === "repeated-kind"), "no three pages in a row get the same kind of picture", varied.scenes.map((s) => s.kind).join());
  const plain = cleanStoryboard({ scenes: same.map((p, i) => ({ kind: "medium", status: "draft", repeatOk: i === 3, frame: p })) });
  const advice = sequenceAdvice(plain);
  ok(advice.filter((a) => a.note === "repeated-kind").map((a) => a.page).join() === "3,5,6", "repeated kinds are pointed out — except a repetition marked deliberate", JSON.stringify(advice));
  ok(advice.some((a) => a.note === "no-establishing") && advice.some((a) => a.note === "closing-not-quiet") && sequenceAdvice(sb).length === 0, "a book with no establishing view or a busy last page is pointed out; the fox storyboard is fine");

  const wideCry = proposeScene({ scene: "Pip cries", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" }, 1, 6, bible, opts);
  ok(wideCry.kind === "portrait" && wideCry.frame.shot === "close", "a close-up kind brings a close shot with it (written through to the page)");

  const approvedAll = cleanStoryboard({ ...sb, scenes: sb.scenes.map((s) => ({ ...s, status: "approved", characters: s.characters.map((c) => ({ ...c, pose: "kept" })) })) });
  const moved = pages.map((p, i) => (i === 2 ? { ...p, cast: ["pip", "moss", "wren"] } : p));
  const aligned = alignStoryboard(approvedAll, moved, bible, opts);
  ok(aligned.scenes[2].status === "draft" && aligned.scenes[2].characters.map((c) => c.id).join() === "pip,moss,wren" && aligned.scenes[2].characters[0].pose === "kept", "a page's cast changed: its scene follows (poses kept) and goes back to draft");
  ok(aligned.scenes[0].status === "approved", "unchanged pages keep their approval");
  ok(alignStoryboard(sb, [...pages, pages[0]], bible, opts).scenes.length === 7 && alignStoryboard(sb, pages.slice(0, 4), bible, opts).scenes.length === 4, "the storyboard keeps one scene per page");
}

// ---------------------------------------------------------------- geometry
{
  const top = compositionGeometry("8.5x8.5", "full", "top");
  ok(top.ratio === "1:1" && top.orientation === "square" && top.textZone?.h === 0.333 && top.focal.y > 0.34, "words at the top: the top third stays calm, the focal point below it");
  const left = compositionGeometry("8.5x8.5", "full", "left");
  ok(left.textZone?.w === 0.333 && left.focal.x > 0.34, "words on the left: the subject goes right");
  const spread = compositionGeometry("8.5x8.5", "spread", "left", "centered");
  ok(spread.orientation === "landscape" && spread.fold !== null && !(spread.focal.x > spread.fold.x && spread.focal.x < spread.fold.x + spread.fold.w), "a spread marks the fold, and the focal point is never on it", JSON.stringify(spread));
  ok(compositionGeometry("8.5x8.5", "framed", "top").textZone === null && compositionGeometry("8.5x8.5", "spot", "top").textZone === null, "pictures with the words outside them have no text zone");
  ok(Math.abs(top.safe.x - 27 / 612) < 0.001 && compositionGeometry("8.5x11", "full", "top").orientation === "portrait" && compositionGeometry("8.25x6", "full", "top").orientation === "landscape", "the safe area is bleed plus a quarter inch; orientation follows the trim");
  ok(placeWords({ x: 0.7, y: 0.7 }) === "the lower right" && placeWords({ x: 0.5, y: 0.5 }) === "the centre", "a place on the picture in words");
}

// ---------------------------------------------------------------- continuity
{
  const report = continuityReport({ storyboard: sb, bible, pages, cast: castIds, sheets: new Set(["pip", "moss"]) });
  ok(blocking(report).length === 0, "the fox storyboard has nothing blocking", JSON.stringify(blocking(report)));
  ok(report.some((i) => i.code === "missing-reference" && i.entityId === "wren" && i.page === 6) && report.some((i) => i.code === "missing-reference" && i.entityId === "creek"), "an entity with no approved picture is reported (drawn from words, never given another's picture)");
  ok(report.filter((i) => i.code === "location-change").map((i) => i.page).join() === "4,5,6", "every change of place is listed explicitly", report.filter((i) => i.code === "location-change").map((i) => i.page).join());

  const withScene = (k: number, patch: Record<string, unknown>, pagePatch: Partial<DirectedPage> = {}) => {
    const s2: Storyboard = cleanStoryboard({ ...sb, scenes: sb.scenes.map((s, i) => (i === k ? { ...s, ...patch } : s)) });
    const p2 = pages.map((p, i) => (i === k ? { ...p, ...pagePatch } : p));
    return continuityReport({ storyboard: s2, bible, pages: p2, cast: castIds });
  };
  const codes = (r: ReturnType<typeof continuityReport>, page: number) => r.filter((i) => i.page === page && i.severity === "block").map((i) => i.code);
  ok(codes(withScene(0, { characters: [{ id: "dragon" }] }), 1).includes("unknown-entity"), "a character neither in the Bible nor in the cast blocks approval");
  ok(codes(withScene(0, { location: "castle" }), 1).includes("unknown-entity") && codes(withScene(0, { props: ["sword"] }), 1).includes("unknown-entity"), "an unknown place or object blocks approval");
  ok(codes(withScene(4, { variations: ["no-scarf"] }), 5).includes("unapproved-variation") && codes(withScene(4, { variations: ["made-up"] }), 5).includes("unknown-entity"), "a variation must exist and be approved in the Bible");
  ok(codes(withScene(1, { summary: "Pip in a blue scarf cries" }), 2).includes("conflicting-description"), "\"blue scarf\" contradicts Pip's approved teal scarf");
  ok(codes(withScene(1, { summary: "Pip in the teal knitted scarf cries" }), 2).length === 0, "the canonical color is fine");
  ok(codes(withScene(4, {}, { scene: "Pip takes off the scarf and waves it" }), 5).includes("unapproved-change"), "taking off the scarf without an approved state or exception blocks");
  ok(codes(withScene(2, { summary: "Pip loses the scarf in the mud" }), 3).includes("unapproved-change"), "an approved exception about something else (muddy paws) doesn't allow a scarf change");
  const withNote = cleanBibleContent({ ...foxBible(), continuity: { ...(foxBible().continuity as object), exceptions: [{ id: "scarf-off", pages: [5], entityId: "pip", note: "Pip has taken off the scarf to wave it", approved: true }] } });
  const r5 = continuityReport({ storyboard: sb, bible: withNote, pages: pages.map((p, i) => (i === 4 ? { ...p, scene: "Pip takes off the scarf and waves it" } : p)), cast: castIds });
  ok(!r5.some((i) => i.code === "unapproved-change"), "an approved exception naming the scarf on that page allows it");
  ok(codes(withScene(0, { time: "midday" }, { scene: "Pip under the moon" }), 1).includes("time-conflict") && !codes(withScene(4, { time: "dusk" }, { scene: "In the evening Pip lifts the lantern" }), 5).includes("time-conflict"), "a contradicting time of day blocks; a neighbouring one (evening at dusk) doesn't");
  ok(codes(withScene(1, {}, { shot: "wide" }), 2).includes("composition-conflict"), "an emotional portrait can't be a wide shot");
  ok(codes(withScene(1, { kind: "interaction" }), 2).includes("composition-conflict"), "an interaction needs two characters");
  ok(codes(withScene(3, { composition: "centered" }), 4).includes("composition-conflict"), "a spread with a centred subject puts it on the fold");
  ok(codes(withScene(0, {}, { layout: "spot" }), 1).includes("composition-conflict"), "a small vignette can't hold an establishing view");
  const colorSb = cleanStoryboard({ ...sb, category: "coloring" });
  ok(continuityReport({ storyboard: colorSb, bible, pages, cast: castIds }).some((i) => i.code === "composition-conflict"), "a coloring storyboard with lighting or blur is refused");
  ok(withScene(2, { location: null }).some((i) => i.code === "implicit-location" && i.page === 3), "a page that names a Bible place without choosing it is pointed out");

  const approved = cleanStoryboard({ ...sb, scenes: sb.scenes.map((s) => ({ ...s, status: "approved" })) });
  const stale = continuityReport({ storyboard: approved, bible, pages: pages.map((p, i) => (i === 3 ? { ...p, textPlace: "right" } : p)), cast: castIds, approved });
  ok(stale.some((i) => i.code === "stale-scene" && i.page === 4) && !stale.some((i) => i.code === "stale-scene" && i.page !== 4), "a page changed since approval is reported (only that page)");
  ok(!readyToApprove(sb, report) && readyToApprove(approved, continuityReport({ storyboard: approved, bible, pages, cast: castIds })), "the storyboard can be approved only when every scene is approved and nothing blocks");
  const half = approveClean(cleanStoryboard({ ...sb, scenes: sb.scenes.map((s, i) => (i === 0 ? { ...s, characters: [{ id: "dragon" }] } : i === 1 ? { ...s, status: "rejected" } : s)) }), withScene(0, { characters: [{ id: "dragon" }] }));
  ok(half.scenes[0].status === "draft" && half.scenes[1].status === "rejected" && half.scenes.slice(2).every((s) => s.status === "approved"), "\"approve all clean scenes\" skips blocked and rejected ones");
  ok(instructionConflicts("give Pip a blue scarf", bible, ["pip"])[0]?.found === "blue scarf" && instructionConflicts("Pip takes off the scarf", bible, ["pip"]).length === 1 && instructionConflicts("add a butterfly", bible, ["pip"]).length === 0, "a change in words that alters a canonical item is noticed before it is sent");
}

// ---------------------------------------------------------------- 1D.4 the prompt
{
  const geometryOf = (i: number) => compositionGeometry(sb.trim, sb.scenes[i].frame.layout, sb.scenes[i].frame.textPlace, sb.scenes[i].composition);
  const req = (i: number, extra: Partial<BibleArtRequest> = {}): BibleArtRequest => ({
    kind: "page",
    snapshot: snap,
    bible,
    look: { style: "watercolor", palette: "warm" },
    category: "picture-book",
    quality: "draft",
    sheets: { pip: REFS.pipSheet },
    page: { scene: pages[i].scene, shot: sb.scenes[i].frame.shot, layout: pages[i].layout, textPlace: pages[i].textPlace, cast: pages[i].cast.map((id) => ({ id, name: id, look: "" })), pageNumber: i + 1 },
    direction: { snapshot: { id: SESSION, version: 1, fingerprint: storyboardFingerprint(sb) }, scene: sb.scenes[i], geometry: geometryOf(i) },
    ...extra,
  });
  const p4 = composeBibleArt(req(3));
  const order = ["1. Mandatory", "2. Style (approved)", "3. Visual Bible", "4. In this picture", "5. Approved variations", "6. Art direction and page composition", "7. This picture", "References"].map((h) => p4.prompt.indexOf(h));
  ok(order.every((x, k) => x >= 0 && (k === 0 || x > order[k - 1])), "with an approved direction: safety, style, Bible, entities, variations, art direction, the page — in that order", JSON.stringify(order));
  ok(p4.prompt.includes(PRECEDENCE_LINE) && p4.prompt.trim().endsWith(NO_TEXT), "earlier sections win, and no-text comes last");
  ok(/Action shot/.test(p4.prompt) && /fold/.test(p4.prompt) && /Story beat: the turning point/.test(p4.prompt) && /at least \d+% in from each side/.test(p4.prompt), "section 6 stages the page: shot type, beat, fold, safe area");
  ok((p4.prompt.match(/Keep the left third calm/g) ?? []).length === 1 && !/Room for the title/.test(p4.prompt), "the words' place is asked once, and no typography is ever requested");
  ok(p4.manifest.direction?.version === 1 && p4.manifest.direction.kind === "action" && p4.manifest.direction.promptVersion === DIRECTION_PROMPT_VERSION && p4.manifest.direction.geometry.fold !== null, "the manifest records the direction version, its kind and the geometry");
  ok(JSON.stringify(composeBibleArt(req(3))) === JSON.stringify(p4), "the directed prompt is deterministic");
  ok(p4.manifest.location === "creek" && p4.manifest.props.join() === "lantern" && p4.manifest.states.includes("lantern-lit"), "the entities are the direction's own ids, with the approved variation in force");

  // Explicit only: a direction without a place draws no place, even if the scene names one.
  const noPlace = composeBibleArt(req(2, { direction: { ...req(2).direction!, scene: { ...sb.scenes[2], location: null, props: [] } } }));
  ok(noPlace.manifest.location === null && !/Place —/.test(noPlace.prompt), "an approved direction chooses the place: nothing is matched from the words behind its back");
  const legacy = composeBibleArt(req(3, { direction: undefined }));
  ok(!/Art direction/.test(legacy.prompt) && /6\. This picture/.test(legacy.prompt) && !/7\. This picture/.test(legacy.prompt) && legacy.manifest.direction === undefined, "without a direction the prompt is the 1C prompt (section 6 is the page)");
  const color = composeBibleArt(req(4, { category: "coloring" }));
  ok(!/Lighting:/.test(color.prompt) && !/Low camera/.test(color.prompt) && /no dramatic camera angles/.test(color.prompt) && color.prompt.trim().endsWith(NO_TEXT) && color.prompt.split(COLORING_LINE).length === 3, "coloring keeps the outline rules (twice) and drops lighting and camera drama");
  const final = composeBibleArt(req(3, { kind: "final", quality: "print" }));
  ok(/Repaint the approved draft/.test(final.prompt) && !/7\. This picture/.test(final.prompt) && final.manifest.direction?.version === 1, "a final repaints its draft as in 1C; the direction is in its provenance");
  const sheet = composeBibleArt({ ...req(0), kind: "sheet", member: { id: "pip", name: "Pip", look: "" }, page: undefined });
  ok(!/Art direction/.test(sheet.prompt) && sheet.manifest.direction === undefined, "a model sheet is never art-directed");
}

// ---------------------------------------------------------------- Edit with Words
{
  const before = (instruction: string, style: "lineart" | "color") =>
    [
      style === "color" ? "This is a full-color illustration from a children's book." : "This is a black-and-white coloring book page.",
      `Change it like this: ${instruction.trim().slice(0, 500)}.`,
      "Keep everything else exactly as it is — the same drawing, characters, composition, size and position, and the same style and line thickness.",
      style === "color"
        ? "It must stay a bright, friendly children's illustration on the same background. No text or watermark unless the change asks for it."
        : "It must stay a coloring page: bold black outlines on pure white, closed shapes, no shading, no gray, no color. No text or watermark unless the change asks for it.",
    ].join(" ");
  ok(buildEditPrompt("put a hat on the cat", "color") === before("put a hat on the cat", "color") && buildEditPrompt("x", "lineart") === before("x", "lineart") && buildEditPrompt("x", "color", []) === before("x", "color"), "an edit without a guard is byte-identical to before 1D");
  const keep = editKeepLines(bible, { pageNumber: 4, scene: pages[3].scene, cast: ["pip"] });
  ok(keep.length === 2 && /\[pip\] Pip/.test(keep[0]) && /teal knitted scarf/.test(keep[0]) && /lit, glowing warm amber/.test(keep[0]) && /calm empty area for the words/.test(keep[1]), "the guard spells out the approved identities, the page's variations and the composition");
  const guarded = buildEditPrompt("add a butterfly", "color", keep);
  ok(guarded.startsWith(before("add a butterfly", "color").split(" It must stay")[0]) && guarded.includes(keep[0]) && /It must stay a bright/.test(guarded), "the guard is added inside the existing edit prompt");
  ok(editKeepLines(bible, { pageNumber: 1, scene: "an empty sky", cast: [] }).length === 0, "nothing from the Bible in the picture: no guard at all");
}

// ---------------------------------------------------------------- AI suggestion: made safe
{
  const req = { bible, pages, targets: [2, 3], category: "picture-book" as const, names: { pip: "Pip", moss: "Moss", wren: "Wren" } };
  const prompt = buildDirectionPrompt(req);
  ok(/"pip"/.test(prompt) && /"cottage"/.test(prompt) && !/teal/.test(prompt) && !/round spectacles/.test(prompt) && /Never invent/.test(prompt), "the planner gets ids and names only — never the canonical looks to rewrite");
  const raw = {
    scenes: [
      { page: 2, kind: "portrait", purpose: "setup", camera: "drone", characters: [{ id: "pip", pose: "hugging the lantern", expression: "tearful" }, { id: "dragon", pose: "", expression: "" }], location: "castle", props: ["lantern", "sword"], time: "teatime", lighting: "soft" },
      { page: 3, kind: "interaction", characters: [{ id: "moss", pose: "holding out matches", expression: "kind" }], location: "cottage", props: [] },
      { page: 5, kind: "climax" },
      { page: 2, kind: "medium" },
    ],
  };
  const out = parseDirectionSuggestion(raw, req);
  ok(out.scenes.map((s) => s.page).join() === "2,3", "only the pages asked for, each once");
  ok(out.scenes[0].characters.map((c) => c.id).join() === "pip" && out.scenes[0].location === null && out.scenes[0].props.join() === "lantern", "invented characters, places and objects are dropped");
  ok(["dragon", "castle", "sword", "page 5", "page 2"].every((w) => out.rejected.some((r) => r.includes(w))), "everything dropped is reported", JSON.stringify(out.rejected));
  ok(out.scenes[0].camera === "eye-level" && out.scenes[0].time === "" && out.scenes.every((s) => s.status === "draft"), "enums are clamped and every suggestion is a draft to review");
  ok(out.scenes[1].characters.map((c) => c.id).join() === "moss,pip" && out.scenes[1].frame.shot === pages[2].shot, "the page decides who is in it and its frame — the suggestion only stages it");
  const col = parseDirectionSuggestion(raw, { ...req, category: "coloring" });
  ok(col.scenes.every((s) => s.lighting === "" && s.depth === "medium" && COLORING_KINDS.includes(s.kind)), "a coloring suggestion is clamped to coloring rules");
  ok(parseDirectionSuggestion("not json", req).scenes.length === 0 && parseDirectionSuggestion(null, req).scenes.length === 0, "garbage gives nothing (and the route then keeps the deterministic plan)");
}

// ---------------------------------------------------------------- session and provenance
{
  const plan = { title: "Pip", ageGroup: "3-5", blurb: "", dedication: "", cast: [{ id: "pip", name: "Pip", look: "a fox" }, { id: "moss", name: "Moss", look: "a hedgehog" }, { id: "wren", name: "Wren", look: "a bird" }], pages: pages.map((p) => ({ ...p, text: p.text ?? "x", bubble: "", bubbleBy: "" })) };
  const base = parseSession({ v: 1, step: "story", setup: {}, plan, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} })!;
  ok(base.storyboard?.draft === null && base.storyboard.approved === null, "an older session (no storyboard) resumes with none: everything as before");
  const frozen = freezeStoryboard(SESSION, 2, cleanStoryboard({ ...sb, scenes: sb.scenes.map((s) => ({ ...s, status: "approved" })) }));
  const state: SessionState = { ...base, storyboard: { draft: sb, approved: frozen } };
  const back = parseSession(JSON.parse(JSON.stringify(serializeSession(state))))!;
  ok(JSON.stringify(back.storyboard?.draft) === JSON.stringify(sb) && back.storyboard?.approved?.version === 2 && back.storyboard.approved.fingerprint === frozen.fingerprint, "the draft and the approved version survive closing and resuming");
  ok(!("storyboard" in serializeSession(base)), "a session without a storyboard is stored exactly as before");
  const meta = { provider: "google", model: "m", width: 1024, height: 1024, requestedQuality: "draft", deliveredSize: "1K", costUsd: 0.04, promptVersion: DIRECTION_PROMPT_VERSION, referenceIds: [], createdAt: "2026-12-18T00:00:00Z" };
  ok(parseImageMeta({ ...meta, bible: { id: BIBLE_ID, version: 1, fingerprint: snap.fingerprint }, direction: { id: SESSION, version: 2, fingerprint: frozen.fingerprint } })?.direction?.version === 2, "a picture records the storyboard version it was drawn with");
  ok(parseImageMeta({ ...meta, direction: { id: SESSION, version: 2, fingerprint: frozen.fingerprint } })?.direction === undefined, "a direction without a Bible isn't provenance (they always go together)");
  ok(cleanScene({ page: 99 }, 4).page === 4, "a scene's page is its position, never as sent");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
