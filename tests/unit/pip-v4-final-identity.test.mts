// Final benchmark identity (Bible v4): the owner's artistic revision of Pip's
// scarf (two cream bands on the hanging end, no fringe) on top of v3. Pure,
// no network. Checks that v4 changes nothing but Pip's scarf, that v3 stays
// as it was (its three-band rule is kept as history), that Pip's rules still
// reach only pictures of Pip, and that both benchmark arms describe the same
// approved design.
import { bibleFingerprint, bibleIssues, freezeBible } from "../../src/lib/visualBible";
import { composeBibleArt, type BibleArtRequest } from "../../src/services/bibleArt";
import { LOOKS, LOOKS_V4, liveBibleV3, liveBibleV4, PIP_V3, PIP_V4 } from "../staging/live-benchmark-fixture";
import { STORY_1D } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const ID = "46bbcd3e-f02e-455a-b71b-36a516a90b91";
const v3 = liveBibleV3();
const v4 = liveBibleV4();
const pip3 = v3.characters.find((c) => c.id === "pip")!;
const pip4 = v4.characters.find((c) => c.id === "pip")!;
const others = (b: typeof v3) => JSON.stringify({ ...b, characters: b.characters.filter((c) => c.id !== "pip"), continuity: { ...b.continuity, owned: (b.continuity.owned ?? []).filter((r) => r.id !== "pip-scarf") } });

// ---- 1. what v4 changes
ok(others(v3) === others(v4), "everything but Pip and Pip's scarf rule is byte-identical in v3 and v4");
const changed = Object.keys(pip4).filter((k) => JSON.stringify((pip4 as unknown as Record<string, unknown>)[k]) !== JSON.stringify((pip3 as unknown as Record<string, unknown>)[k]));
ok(JSON.stringify(changed.sort()) === JSON.stringify(["clothing", "fixed"]), "in Pip, only clothing and fixed change (face, proportions, fur, tail kept)", changed.join());
ok(pip4.face === PIP_V3.face && pip4.fixed[0] === PIP_V3.fixed[0], "the anatomical-left-ear notch is kept, word for word");
ok(/exactly two cream bands and no fringe/.test(pip4.clothing) && /solid teal neck wrap with no stripes/.test(pip4.clothing), "clothing: solid neck wrap, exactly two bands, no fringe");
const rule = v4.continuity.owned?.find((r) => r.id === "pip-scarf");
ok(rule?.text === PIP_V4.scarfRule && JSON.stringify(rule?.about) === '["pip"]', "the scarf rule is still owned by [pip] alone");
ok(!/three cream bands/.test(JSON.stringify(v4)), "no three-band wording is left anywhere in v4");
ok(/exactly three cream bands/.test(JSON.stringify(v3)) && bibleFingerprint(v3) === "44b86d81574d574b", "v3 is kept unchanged (the three-band specification R1c was measured against stays on record)");
ok(bibleFingerprint(v4) !== bibleFingerprint(v3), "v4 is a new fingerprint (a new approved version)");
ok(bibleIssues(v4).filter((i) => i.problem === "rule-owner-unclear" || i.problem === "rule-owner-missing").length === 0, "v4 has no ownership issue");

// ---- 2. isolation in every scene of the benchmark story
const look = { style: "magical-watercolor", palette: "" };
for (const [k, p] of STORY_1D.entries()) {
  const prompt = composeBibleArt({ kind: "page", snapshot: freezeBible(ID, 4, v4), bible: v4, look, category: "picture-book", quality: "draft", sheets: {}, page: { scene: p.scene, shot: p.shot, layout: p.layout, textPlace: p.textPlace, pageNumber: k + 1, cast: p.cast.map((id) => ({ id, name: LOOKS_V4[id].name, look: "" })) } } as BibleArtRequest).prompt;
  const hasPip = p.cast.includes("pip");
  ok(hasPip === prompt.includes(PIP_V4.scarfRule) && hasPip === prompt.includes("V-shaped notch"), `scene ${k + 1} (${p.cast.join("+")}): Pip's scarf rule and notch present exactly when Pip is in the picture`);
}
for (const id of ["moss", "wren"]) {
  const sheet = (b: typeof v3) => composeBibleArt({ kind: "sheet", snapshot: freezeBible(ID, 4, b), bible: b, look, category: "picture-book", quality: "draft", member: { id, ...LOOKS_V4[id] } } as BibleArtRequest).prompt;
  ok(sheet(v3) === sheet(v4), `${id}'s prompt is byte-identical under v3 and v4`);
}

// ---- 3. both arms describe the same approved design
ok(/V-shaped notch at the tip of its own left ear/.test(LOOKS_V4.pip.look) && /exactly two cream bands and no fringe/.test(LOOKS_V4.pip.look) && /solid teal around the neck/.test(LOOKS_V4.pip.look), "the legacy arm's words for Pip follow v4");
ok(LOOKS_V4.pip.look.length <= 500, "the legacy words fit the route's 500 characters");
ok(LOOKS_V4.moss === LOOKS.moss && LOOKS_V4.wren === LOOKS.wren, "Moss's and Wren's legacy words are unchanged");
ok(/three cream stripes/.test(LOOKS.pip.look), "the original legacy words are kept as they were used");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
