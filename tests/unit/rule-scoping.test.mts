// Phase 1D.1: character identity isolation. Regression test for the live
// benchmark defect, where Pip's scarf rule appeared in Moss's model-sheet
// prompt, plus rule ownership, identity instructions and the compatibility
// path for Bibles approved before 1D.1. Pure, no network.
//
// Before the fix this file held only the first two checks of "the defect",
// run against the fixture as it was then. Both failed; the output is kept in
// docs/pagewright-2/benchmark/phase-1d1/regression-before-fix.txt.
import fs from "node:fs";
import path from "node:path";
import { bibleFingerprint, bibleIssues, cleanBibleContent, freezeBible, ownedRulesFor, unownedMentions, type BibleContent } from "../../src/lib/visualBible";
import { composeBibleArt, type BibleArtRequest } from "../../src/services/bibleArt";
import { foxBible, legacyFoxBible, REFS } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const BIBLE_ID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
const look = { style: "watercolor", palette: "warm" };
const NAMES: Record<string, string> = { pip: "Pip", moss: "Moss", wren: "Wren" };
const sheetOf = (b: BibleContent, id: string, category: "picture-book" | "coloring" = "picture-book") =>
  composeBibleArt({ kind: "sheet", snapshot: freezeBible(BIBLE_ID, 1, b), bible: b, look, category, quality: "draft", member: { id, name: NAMES[id], look: "" } } as BibleArtRequest);
const pageOf = (b: BibleContent, cast: string[], scene: string, extra: Partial<NonNullable<BibleArtRequest["page"]>> = {}) =>
  composeBibleArt({ kind: "page", snapshot: freezeBible(BIBLE_ID, 1, b), bible: b, look, category: "picture-book", quality: "draft", sheets: {}, page: { scene, shot: "medium", layout: "full", textPlace: "top", pageNumber: 2, cast: cast.map((id) => ({ id, name: NAMES[id], look: "" })), ...extra } });
const lines = (prompt: string, needle: string) => prompt.split("\n").filter((l) => l.includes(needle));

const bible = cleanBibleContent(foxBible());
const legacy = cleanBibleContent(legacyFoxBible());
// The test's own extra owned rules: one for Moss alone, one for the lantern, one for Pip + lantern, one whose owner is gone.
const extended = cleanBibleContent({
  ...foxBible(),
  continuity: {
    ...(foxBible().continuity as object),
    owned: [
      ...((foxBible().continuity as { owned: unknown[] }).owned),
      { id: "moss-glasses", about: ["moss"], kind: "rule", text: "Moss's spectacles are round and gold-rimmed" },
      { id: "lantern-glow", about: ["lantern"], kind: "color", text: "the lantern glass glows amber, never white" },
      { id: "pip-lantern", about: ["pip", "lantern"], kind: "rule", text: "Pip holds the lantern by its curled handle" },
      { id: "ghost-rule", about: ["badger"], kind: "rule", text: "the badger always wears a bow tie" },
    ],
  },
});

const PIP_SCARF = "Pip's scarf is always teal with three cream stripes";
const PIP_SMALLER = "Pip is always smaller than Moss";

// ---------------------------------------------------------------- the defect (reproduced before the fix)
{
  const before = sheetOf(legacy, "moss").prompt;
  ok(before.includes(PIP_SCARF), "reproduction: with the pre-1D.1 Bible (rules with no owner), Moss's sheet still receives Pip's scarf rule: kept for compatibility, see below");
  const moss = sheetOf(bible, "moss").prompt;
  ok(!moss.includes(PIP_SCARF), "fixed: with the rule owned by [pip], Moss's model sheet carries no Pip-specific scarf rule", lines(moss, "Pip's scarf").join(" | "));
  ok(!moss.includes(PIP_SMALLER), "fixed: Moss's model sheet carries no rule that needs Pip in the picture", lines(moss, "smaller").join(" | "));
}

// ---------------------------------------------------------------- 1. ownership by stable id
{
  const pip = sheetOf(extended, "pip").prompt;
  const moss = sheetOf(extended, "moss").prompt;
  const wren = sheetOf(extended, "wren").prompt;
  ok(pip.includes(`Rule for [pip] Pip: ${PIP_SCARF}`), "Pip's own rule appears in Pip's sheet, attributed to [pip]");
  ok(!pip.includes("spectacles are round and gold") && !pip.includes(PIP_SMALLER), "Moss-specific rules (and Pip+Moss rules) don't appear in Pip's sheet");
  ok(moss.includes("Rule for [moss] Moss: Moss's spectacles are round and gold-rimmed") && !moss.includes(PIP_SCARF), "Moss's own rule appears in Moss's sheet; Pip's does not");
  ok(!/Rule for \[(pip|moss)\]/.test(wren) && !wren.includes("[pip] Pip (") && !wren.includes("[moss] Moss ("), "Wren's sheet gets no other character's rules or identity");
  ok(!pip.includes("lantern") && !pip.includes("Lantern"), "an object rule doesn't reach a sheet that doesn't show the object, nor a Pip+lantern rule without the lantern");
  ok(!/badger/.test(pip + moss + wren), "a rule whose owner isn't in the Bible is never sent");
  const sheets = { pip, moss, wren };
  for (const [id, p] of Object.entries(sheets)) ok(p.includes("night scenes stay blue-violet, never black") && p.includes("Composition: clear silhouettes; one focal point") && p.includes("Never: sharp teeth; scary shadows"), `global artistic rules remain in ${NAMES[id]}'s sheet`);
}

// ---------------------------------------------------------------- 2. multi-character scenes and objects
{
  const all = pageOf(extended, ["pip", "moss", "wren"], "At night Pip and Moss and Wren share soup by the Glow Lantern").prompt;
  ok(all.includes(`Rule for [pip] Pip: ${PIP_SCARF}`) && all.includes(`Rule for [pip] Pip and [moss] Moss: ${PIP_SMALLER}`) && all.includes("Rule for [moss] Moss: Moss's spectacles"), "a scene with all three: each rule present once, labelled with its owners");
  ok(all.includes("Rule for [lantern] Glow Lantern: the lantern glass glows amber") && all.includes("Rule for [pip] Pip and [lantern] Glow Lantern: Pip holds the lantern"), "object rules (and character+object rules) apply when the object is in the picture");
  ok(all.includes("never give one character's clothing, accessory or marking to another"), "several characters: each keeps only their own clothing and accessories");
  const mossAlone = pageOf(extended, ["moss"], "Moss reads a book by the cottage door").prompt;
  ok(!mossAlone.includes(PIP_SCARF) && !mossAlone.includes(PIP_SMALLER) && mossAlone.includes("Moss's spectacles"), "a scene with Moss alone: no Pip rule, Moss's rule kept");
  const pipNoLantern = pageOf(extended, ["pip"], "Pip waves at the cottage door").prompt;
  ok(pipNoLantern.includes(PIP_SCARF) && !pipNoLantern.includes("curled handle"), "Pip without the lantern: Pip's rule, not the Pip+lantern rule");
  const ids = ownedRulesFor(extended, new Set(["pip", "moss", "lantern"])).map((r) => r.id).join();
  ok(ids === "pip-scarf,pip-smaller,moss-glasses,lantern-glow,pip-lantern", "applicable rules are chosen by id and kept in Bible order (deterministic)", ids);
  ok(ownedRulesFor(extended, new Set(["pip", "lantern"]), "coloring").every((r) => r.kind !== "color"), "colour rules stay out of coloring pages");
  const colorSheet = sheetOf(extended, "pip", "coloring").prompt;
  ok(!colorSheet.includes(PIP_SCARF) && /black/i.test(colorSheet), "coloring: Pip's colour rule is left out; black-outline rules stay");
}

// ---------------------------------------------------------------- 3. identity instructions and the sheet layout
{
  const pip = sheetOf(bible, "pip").prompt;
  const moss = sheetOf(bible, "moss").prompt;
  const wren = sheetOf(bible, "wren").prompt;
  ok(pip.includes("character's OWN left and right: in a front view, the character's left side appears on the viewer's right"), "Pip (canon says 'left ear'): left/right are the character's own, stated without ambiguity");
  ok(pip.includes("Numbers in these descriptions are exact: 'three stripes' means exactly three"), "Pip (canon says 'three cream stripes'): counts are exact");
  ok(pip.includes("never invented where that part is turned away"), "a fixed detail shows where the angle allows it, and is never required from an impossible angle");
  ok(pip.includes("[pip] Pip wears and carries only what is listed for [pip] (a teal knitted scarf with three cream stripes)"), "Pip's sheet lists exactly Pip's own clothing");
  ok(moss.includes("[moss] Moss wears and carries only what is listed for [moss] (a yellow raincoat; a tiny satchel): nothing that belongs to any other character") && moss.includes("A 'never changes' detail is shown in every view"), "Moss: only the raincoat and satchel; the spectacles (never changes) in every view where the face shows");
  ok(!wren.includes("OWN left and right") && !wren.includes("Numbers in these descriptions") && !wren.includes("'never changes' detail"), "Wren (minimal canon): only the identity rules that apply; nothing added to its canon");
  ok(wren.includes("[wren] Wren wears and carries only what is listed for [wren] — no clothing or accessories"), "Wren: no clothing invented");
  for (const [n, p] of Object.entries({ pip, moss, wren })) {
    ok(p.includes("a front view, a side view showing the character's own left side, and a back view") && p.includes("exactly the same scale and height") && p.includes("neutral standing pose") && p.includes("no text, labels, arrows or numbers"), `${n}: sheet asks for separated front/left-side/back views at one scale, neutral pose, clean background, no labels`);
    ok(p.includes(`only this one character, three times`), `${n}: one character only`);
  }
  ok(pip.includes("Poses and expressions may change"), "permitted changes (pose, expression) and prohibited ones (identity) are stated");
}

// ---------------------------------------------------------------- 4. ambiguous and missing ownership: reported, never inferred or dropped
{
  const m = sheetOf(legacy, "moss").manifest;
  const scarf = m.ambiguousRules.find((r) => r.text === PIP_SCARF);
  ok(Boolean(scarf) && scarf!.mentions.join() === "pip" && scarf!.elsewhere.join() === "pip", "pre-1D.1 Bible: the scarf rule in Moss's sheet is reported as naming [pip], who isn't in the picture", JSON.stringify(m.ambiguousRules));
  ok(m.ambiguousRules.some((r) => r.text === PIP_SMALLER && r.elsewhere.join() === "pip"), "…and so is 'Pip is always smaller than Moss'");
  const issues = bibleIssues(legacy);
  ok(issues.filter((i) => i.problem === "rule-owner-unclear").length === 2 && issues.some((i) => i.problem === "rule-owner-unclear" && i.where === "pip" && i.detail === PIP_SCARF), "the editor reports both rules with no owner (before approval)");
  ok(unownedMentions(legacy).every((u) => u.source === "colorRules" || u.source === "rules") && !unownedMentions(legacy).some((u) => u.text.startsWith("night scenes")), "a truly global rule (night scenes) is not reported");
  ok(bibleIssues(bible).every((i) => !i.problem.startsWith("rule-owner")), "the scoped fox Bible has no ownership issue");
  const ghost = bibleIssues(extended).find((i) => i.problem === "rule-owner-missing");
  ok(ghost?.where === "badger" && ghost.detail === "the badger always wears a bow tie" && (extended.continuity.owned ?? []).some((r) => r.id === "ghost-rule"), "a rule whose owner is missing is kept and reported, not silently dropped");
  ok(sheetOf(bible, "moss").manifest.ambiguousRules.length === 0 && sheetOf(extended, "moss").manifest.ownedRules.join() === "moss-glasses", "manifests record which owned rules applied, and that nothing is ambiguous");
}

// ---------------------------------------------------------------- 5. compatibility, freezing, references, determinism
{
  ok(!("owned" in legacy.continuity), "a Bible without owned rules is cleaned exactly as before (no new key)");
  const c1 = JSON.parse(fs.readFileSync(path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1c", "manifests.json"), "utf8")) as { bible: { fingerprint: string } };
  ok(bibleFingerprint(legacy) === c1.bible.fingerprint, "version freezing: the 1C fox Bible keeps its recorded fingerprint, so approved snapshots stay valid", `${bibleFingerprint(legacy)} vs ${c1.bible.fingerprint}`);
  ok(bibleFingerprint(cleanBibleContent(JSON.parse(JSON.stringify(bible)))) === bibleFingerprint(bible), "owned rules survive a save and reload unchanged (stable fingerprint)");
  ok(JSON.stringify(sheetOf(bible, "moss")) === JSON.stringify(sheetOf(bible, "moss")) && JSON.stringify(pageOf(extended, ["pip", "moss"], "x")) === JSON.stringify(pageOf(extended, ["pip", "moss"], "x")), "composition is deterministic (same request → byte-identical prompt and manifest)");
  // References: the same selection as before for every 1C scene (rule ownership touches only text).
  const c1m = JSON.parse(fs.readFileSync(path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1c", "manifests.json"), "utf8")) as { manifests: { scene: { scene: string; cast: string[]; pageNumber: number }; draft: { references: { entityId: string; label: string }[] } }[] };
  const sameRefs = c1m.manifests.every((m, i) => {
    const plan = composeBibleArt({ kind: "page", snapshot: freezeBible(BIBLE_ID, 1, bible), bible, look: { style: "magical-watercolor", palette: "", age: "3-5" }, category: "picture-book", quality: "draft", sheets: { pip: REFS.pipSheet }, page: { scene: m.scene.scene, shot: "medium", layout: "full", textPlace: i % 2 ? "bottom" : "top", pageNumber: m.scene.pageNumber, cast: m.scene.cast.map((id) => ({ id, name: NAMES[id], look: "" })) } });
    return JSON.stringify(plan.manifest.references.map((r) => [r.entityId, r.label])) === JSON.stringify(m.draft.references.map((r) => [r.entityId, r.label]));
  });
  ok(sameRefs, "reference selection is unchanged for all six 1C scenes");
  const priv = cleanBibleContent({ ...foxBible(), props: [{ id: "lantern", name: "Glow Lantern", kind: "magical", description: "a small brass lantern", tags: ["lantern"], references: [{ asset: `book-private/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}/${"a".repeat(64)}.png`, label: "private", approved: true }] }] });
  const pp = pageOf(priv, ["pip"], "Pip lifts the Glow Lantern");
  ok(pp.manifest.references.some((r) => r.asset.startsWith("book-private/")), "a private reference is still selected (the route keeps such a result private)");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
