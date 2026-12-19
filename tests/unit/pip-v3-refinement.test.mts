// Phase 1D.2: the benchmark Bible's v3 refines Pip only (left-ear notch,
// scarf with a solid neck wrap and three bands on the hanging end), and the
// one targeted Pro edit of Pip's R1b sheet. Pure, no network: checks that the
// refinement touches nothing but Pip, that its rules reach only pictures of
// Pip, and that the edit prompt is exactly what the dry run records.
import { bibleIssues, freezeBible } from "../../src/lib/visualBible";
import { composeBibleArt, editKeepLines, type BibleArtRequest } from "../../src/services/bibleArt";
import { buildEditPrompt } from "../../src/services/aiGenerator";
import { LOOKS, liveBible, liveBibleV3, PIP_EDIT_INSTRUCTION, PIP_V3 } from "../staging/live-benchmark-fixture";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const ID = "46bbcd3e-f02e-455a-b71b-36a516a90b91";
const v2 = liveBible();
const v3 = liveBibleV3();
const strip = (b: typeof v2) => JSON.stringify({ ...b, characters: b.characters.filter((c) => c.id !== "pip"), continuity: { ...b.continuity, owned: (b.continuity.owned ?? []).filter((r) => r.id !== "pip-scarf") } });
const pip2 = v2.characters.find((c) => c.id === "pip")!;
const pip3 = v3.characters.find((c) => c.id === "pip")!;

// ---- 1. the refinement is Pip's alone
ok(strip(v2) === strip(v3), "everything but Pip and Pip's scarf rule is byte-identical in v2 and v3 (Moss, Wren, places, objects, identity, other rules)");
const changed = Object.keys(pip3).filter((k) => JSON.stringify((pip3 as unknown as Record<string, unknown>)[k]) !== JSON.stringify((pip2 as unknown as Record<string, unknown>)[k]));
ok(JSON.stringify(changed.sort()) === JSON.stringify(["clothing", "face", "fixed"]), "in Pip, only face, clothing and fixed change", changed.join());
ok(pip3.face === PIP_V3.face && /V-shaped notch at the tip of the left ear/.test(pip3.face) && /own left/.test(pip3.face), "face: a V-shaped notch at the tip of the character's own left ear");
ok(/solid teal neck wrap with no stripes/.test(pip3.clothing) && /exactly three cream bands/.test(pip3.clothing), "clothing: solid neck wrap, exactly three bands on the hanging end");
const rule = v3.continuity.owned?.find((r) => r.id === "pip-scarf");
ok(rule?.text === PIP_V3.scarfRule && JSON.stringify(rule?.about) === '["pip"]', "the scarf rule is still owned by [pip] alone, with the refined wording");
ok(bibleIssues(v3).filter((i) => i.problem === "rule-owner-unclear" || i.problem === "rule-owner-missing").length === 0, "v3 has no ownership issue");

// ---- 2. the rules reach only pictures of Pip
const look = { style: "magical-watercolor", palette: "" };
const sheet = (b: typeof v2, id: string, version: number) =>
  composeBibleArt({ kind: "sheet", snapshot: freezeBible(ID, version, b), bible: b, look, category: "picture-book", quality: "draft", member: { id, ...LOOKS[id] } } as BibleArtRequest).prompt;
for (const id of ["moss", "wren"]) {
  ok(sheet(v2, id, 3) === sheet(v3, id, 3), `${id}'s sheet prompt is byte-identical under v2 and v3`);
  ok(!/notch|cream bands|neck wrap/.test(sheet(v3, id, 3)), `${id}'s sheet carries none of Pip's refinement`);
}
const pipSheet = sheet(v3, "pip", 3);
ok(pipSheet.includes(PIP_V3.face) && pipSheet.includes(PIP_V3.scarfRule) && /character's OWN left/.test(pipSheet) && /Numbers in these descriptions are exact/.test(pipSheet), "Pip's v3 sheet carries the refinement, own-left and exact-count lines");

const keepPip = editKeepLines(v3, { pageNumber: 0, scene: "", cast: ["pip"] });
const keepMoss = editKeepLines(v3, { pageNumber: 0, scene: "", cast: ["moss"] });
ok(keepPip.length === 2 && keepPip[0].includes(PIP_V3.face) && keepPip[0].includes(`Rule for [pip] Pip: ${PIP_V3.scarfRule}`), "the edit guard for Pip spells out v3's Pip and its owned scarf rule");
ok(!/notch|scarf|\[pip\]/.test(keepMoss.join(" ")), "the edit guard for Moss carries nothing of Pip's");
ok(!keepPip.join(" ").includes("Pip is always smaller than Moss"), "a rule owned by Pip AND Moss stays out of an edit showing Pip alone");

// ---- 3. the edit prompt (the dry run's exact text)
ok(PIP_EDIT_INSTRUCTION.length <= 500 && !PIP_EDIT_INSTRUCTION.endsWith("."), "the instruction fits the route's 500 characters and has no closing full stop");
const prompt = buildEditPrompt(PIP_EDIT_INSTRUCTION, "color", keepPip);
ok(prompt.startsWith("This is a full-color illustration from a children's book. Change it like this: correct only two details") && prompt.includes("Keep everything else exactly as it is") && prompt.includes(keepPip[0]) && /No text or watermark/.test(prompt), "the edit prompt: the existing frame, the correction, the v3 guard");
ok(/LEFT ear/.test(PIP_EDIT_INSTRUCTION) && /front view it is the ear on the viewer's right/.test(PIP_EDIT_INSTRUCTION) && /back view the ear on the viewer's left/.test(PIP_EDIT_INSTRUCTION) && /other ear stays whole/.test(PIP_EDIT_INSTRUCTION), "the notch's side is stated per view, from the character's own left; never mirrored");
ok(!/moss|wren|satchel|spectacles/i.test(prompt), "no other character's identity in the edit prompt");
ok(buildEditPrompt(PIP_EDIT_INSTRUCTION, "color", keepPip) === prompt, "deterministic");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
