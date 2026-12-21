// The professional edition: a first Visual Bible draft from the book's own cast (no prompts typed by hand),
// and books made before it carry on as they were made (quick creation). No network.
import { bibleFromCast } from "../../src/lib/visualBible";
import { parseSession, serializeSession } from "../../src/utils/pictureBookSession";

let fails = 0;
const ok = (c: unknown, m: string, d: unknown = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${!c && d !== "" ? ` — ${JSON.stringify(d)}` : ""}`); if (!c) fails++; };

console.log("── a Visual Bible draft from the cast");
const asset = "book-images/42b73c7d-aaf2-4550-a249-dbe6855d8a4e/447b8514dadd60d5dc652ede53efc071380a7a659bd93fc6ce573ec7298eb6b8.png";
const b = bibleFromCast("Η Λίνα και το μικρό φεγγάρι", [{ id: "lina", name: "Λίνα", look: "a small cream rabbit, one ear up and one folded, blue overalls" }, { id: "hh", name: "Αγκαθούλης", look: "a round hedgehog" }], { lina: { asset } }, (who) => `${who} — model sheet`);
ok(b.name === "Η Λίνα και το μικρό φεγγάρι" && b.characters.length === 2, "every cast member becomes a character of the Bible", b.characters.map((c) => c.id));
ok(b.characters[0].id === "lina" && b.characters[0].fixed[0].includes("one ear up"), "the character keeps the cast id (pages refer to it) and its fixed look from the plan");
ok(b.characters[0].references.length === 1 && b.characters[0].references[0].asset === asset && b.characters[0].references[0].approved, "the model sheet is its reference");
ok(b.characters[1].references.length === 0, "a character without a sheet gets no invented reference");
ok(b.identity.avoid.some((a) => /letters|titles/.test(a)) && b.identity.avoid.some((a) => /mock-ups/.test(a)) && /title/.test(b.identity.typography), "the identity rules out lettering, frames and mock-ups: the title is set by the layout");

console.log("── books made before the professional edition");
const old = parseSession({ v: 1, step: "story", setup: { source: "idea", idea: "x", output: "digital" }, plan: null });
ok(old?.setup.creation === "quick", "an older session without the field carries on as quick creation", old?.setup.creation);
const pro = parseSession(serializeSession({ ...old!, setup: { ...old!.setup, creation: "pro" } }));
ok(pro?.setup.creation === "pro", "a professional session keeps its mode when resumed");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
