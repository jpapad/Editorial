// Phase 1D.1 prompt inspection, with no network and no AI call: composes the
// corrected model-sheet prompts for Pip, Moss and Wren exactly as the route
// does for the live benchmark (same Bible, look, member words and category),
// and writes each prompt and its manifest next to the originals that were sent.
//
//   npx tsx tests/staging/live-benchmark-prompts.mts [outDir]
//
// The mock rehearsal of the `resheet` phase checks that the prompts captured at
// the gate are byte-identical to the ones written here.
import fs from "node:fs";
import path from "node:path";
import { freezeBible } from "../../src/lib/visualBible";
import { composeBibleArt, type BibleArtRequest } from "../../src/services/bibleArt";
import { presetById, snapshotOf } from "../../src/lib/styleLibrary";
import { LOOKS, liveBible } from "./live-benchmark-fixture";

const OUT = path.resolve(process.argv[2] ?? "docs/pagewright-2/benchmark/phase-1d1/prompts");
const ORIGINAL = path.resolve("docs/pagewright-2/benchmark/live/prompts");
const STATE = JSON.parse(fs.readFileSync(path.resolve("docs/pagewright-2/benchmark/live/state.json"), "utf8")) as { bible: { bibleId: string } };

const STYLE = "magical-watercolor";
// As the route builds it from the runner's body: library style id, the body's palette, the age, the frozen style spec.
const look = { style: STYLE, palette: "", age: "3-5" as const, spec: snapshotOf(presetById(STYLE)!, {}) };
const content = liveBible();
// The version the resheet phase approves is 2 (version 1 was the original run); the prompt carries no version number.
const snapshot = freezeBible(STATE.bible.bibleId, 2, content);

fs.mkdirSync(OUT, { recursive: true });
const ids = ["pip", "moss", "wren"] as const;
const original: Record<string, string> = { pip: "R1-sheet-pip", moss: "R2-sheet-moss", wren: "R3-sheet-wren" };
for (const id of ids) {
  const plan = composeBibleArt({ kind: "sheet", snapshot, bible: content, look, category: "picture-book", quality: "draft", member: { id, name: LOOKS[id].name, look: LOOKS[id].look } } as BibleArtRequest);
  fs.writeFileSync(path.join(OUT, `${id}-updated.txt`), plan.prompt);
  fs.writeFileSync(path.join(OUT, `${id}-updated.manifest.json`), JSON.stringify(plan.manifest, null, 1) + "\n");
  const before = fs.readFileSync(path.join(ORIGINAL, `${original[id]}.txt`), "utf8");
  const a = new Set(before.split("\n")), b = new Set(plan.prompt.split("\n"));
  const removed = [...a].filter((l) => l.trim() && !b.has(l));
  const added = [...b].filter((l) => l.trim() && !a.has(l));
  fs.writeFileSync(path.join(OUT, `${id}-diff.txt`), [`# ${LOOKS[id].name}: original (${original[id]}.txt, as sent) → updated`, "", "## lines only in the original", ...removed.map((l) => `- ${l}`), "", "## lines only in the updated prompt", ...added.map((l) => `+ ${l}`), ""].join("\n"));
  console.log(`${id}: ${plan.prompt.length} chars · −${removed.length} +${added.length} lines · owned ${plan.manifest.ownedRules.length} · ambiguous ${plan.manifest.ambiguousRules.length}`);
}
