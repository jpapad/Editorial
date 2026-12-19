// Phase 1C benchmark (free, synthetic, deterministic): an original story —
// Pip the fox with the striped teal scarf, Moss the hedgehog, Wren, Bramble
// Cottage, the Glow Lantern — over 6 scenes, 3 places and morning to night.
// It checks what each picture request CONTAINS (prompt and references). It
// draws nothing: it says nothing about how consistently a model would draw.
//
// PW_WRITE_BENCHMARK=1 also writes the prompt manifests to
// docs/pagewright-2/benchmark/phase-1c/.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { cleanBibleContent, freezeBible, type BibleContent } from "../../src/lib/visualBible";
import { composeBibleArt, type BibleArtRequest } from "../../src/services/bibleArt";
import { parseSession, serializeSession, type SessionState } from "../../src/utils/pictureBookSession";
import { presetById, snapshotOf } from "../../src/lib/styleLibrary";
import { foxBible, REFS, SCENES } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const BIBLE_ID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
const content = cleanBibleContent(foxBible());
const frozen = freezeBible(BIBLE_ID, 1, content);
const look = { style: "magical-watercolor", palette: "", age: "3-5" as const, spec: snapshotOf(presetById("magical-watercolor")!, {}) };
const sheets = { pip: REFS.pipSheet };
const names: Record<string, string> = { pip: "Pip", moss: "Moss", wren: "Wren" };
const request = (i: number, kind: "page" | "final", bible: BibleContent = frozen.content, snap = frozen): BibleArtRequest => ({
  kind,
  snapshot: snap,
  bible,
  look,
  category: "picture-book",
  quality: kind === "final" ? "print" : "draft",
  sheets,
  page: { scene: SCENES[i].scene, shot: "medium", layout: "full", textPlace: i % 2 ? "bottom" : "top", pageNumber: SCENES[i].pageNumber, cast: SCENES[i].cast.map((id) => ({ id, name: names[id], look: "" })) },
});
const plans = SCENES.map((_, i) => ({ page: composeBibleArt(request(i, "page")), final: composeBibleArt(request(i, "final")) }));
const lineOf = (prompt: string, start: string) => prompt.split("\n").find((l) => l.startsWith(start)) ?? "";
const ownAssets: Record<string, string[]> = {
  pip: [REFS.pipSheet, REFS.pipScarf],
  moss: [REFS.mossRef],
  wren: [],
  cottage: [REFS.cottage, REFS.cottageNight],
  meadow: [REFS.meadow],
  creek: [],
  lantern: [REFS.lantern],
  kite: [],
};

ok(SCENES.length >= 6 && new Set(plans.map((p) => p.page.manifest.location)).size >= 3, "6 scenes over at least 3 places (cottage, meadow, creek…) and times of day", plans.map((p) => p.page.manifest.location).join());

// 1. Pip keeps his identity
const pipLines = plans.map((p) => lineOf(p.page.prompt, "- [pip] Pip"));
ok(pipLines.every((l) => l && l === pipLines[0]) && pipLines[0].includes("teal knitted scarf with three cream stripes") && pipLines[0].includes("never changes: the notched left ear; the striped teal scarf"), "Pip is described identically on all 6 pages (scarf, notched ear)");
ok(plans.every((p) => p.page.manifest.references.some((r) => r.entityId === "pip" && r.asset === REFS.pipSheet)), "Pip's model sheet goes with every page he is on");

// 2. Each character gets only its own references
const allRefs = plans.flatMap((p) => [...p.page.manifest.references, ...p.final.manifest.references, ...p.page.manifest.dropped.map((d) => ({ ...d, label: "" }))]);
ok(allRefs.every((r) => ownAssets[r.entityId]?.includes(r.asset)), "every reference belongs to the entity it is sent for");
ok(!allRefs.some((r) => r.asset === REFS.pipUnapproved), "Pip's rejected picture is never sent");
ok(plans[5].page.manifest.missing.some((m) => m.entityId === "wren") && !plans[5].page.manifest.references.some((r) => r.entityId === "wren"), "Wren has no picture: reported missing, nobody else's picture stands in");

// 3. The cottage keeps its canonical traits
const cottagePages = plans.filter((p) => p.page.manifest.location === "cottage");
const cottageLines = cottagePages.map((p) => lineOf(p.page.prompt, "- Place — [cottage]"));
ok(cottagePages.length >= 2 && cottageLines.every((l) => l === cottageLines[0] && l.includes("round green door") && l.includes("always there: the acorn mailbox")), "Bramble Cottage is described identically every time (door, thatch, acorn mailbox)", String(cottagePages.length));
ok(plans[5].page.prompt.includes("may vary: time of day; weather; season"), "the cottage may change only in its approved ways (time, weather, season)");

// 4. The lantern stays consistent, and is lit from page 4 on
const lanternPages = plans.filter((p) => p.page.manifest.props.includes("lantern"));
const lanternLines = lanternPages.map((p) => lineOf(p.page.prompt, "- Object — [lantern]"));
ok(lanternPages.length >= 3 && lanternLines.every((l) => l === lanternLines[0] && l.includes("round glass belly")), "the Glow Lantern is described identically on every page it is on", String(lanternPages.length));
ok(lanternPages.every((p) => p.page.manifest.pageNumber >= 4 ? p.page.prompt.includes("Glow Lantern from page 4: lit") : !p.page.prompt.includes("lit, glowing")), "the lantern's approved 'lit' state applies from page 4 only");

// 5. Irrelevant references are left out
ok(!plans[0].page.manifest.references.some((r) => ["moss", "meadow", "lantern", "kite"].includes(r.entityId)) && !plans[2].page.manifest.references.some((r) => r.entityId === "cottage"), "pages carry no picture of what isn't in them");
ok(plans.every((p) => p.page.manifest.references.length <= 5 && p.final.manifest.references.length <= 13), "the model limits hold (draft 5; final 13 + the draft)");

// 6. Approved variations are respected; unapproved ones never used
ok(plans[2].page.prompt.includes("Pip's paws are muddy after the creek") && plans.filter((_, i) => i !== 2).every((p) => !p.page.prompt.includes("muddy")), "the approved exception (muddy paws) only on page 3");
ok(plans.every((p) => !p.page.prompt.includes("without the scarf")), "the unapproved exception (Pip without his scarf) is never used");

// 7. Editing the reusable Bible doesn't change a frozen snapshot
const edited = foxBible() as { characters: { clothing: string }[] };
edited.characters[0].clothing = "a purple cape";
const v2 = freezeBible(BIBLE_ID, 2, cleanBibleContent(edited));
const again = composeBibleArt(request(0, "page"));
ok(again.prompt === plans[0].page.prompt && !again.prompt.includes("purple cape") && frozen.content.characters[0].clothing.includes("teal"), "editing the reusable Bible (v2) leaves the frozen v1 prompts unchanged");
const applied = composeBibleArt(request(0, "page", v2.content, v2));
ok(applied.prompt.includes("purple cape") && applied.manifest.bible.version === 2 && applied.manifest.bible.fingerprint !== plans[0].page.manifest.bible.fingerprint, "only an explicitly applied v2 changes the prompt (new version, new fingerprint)");

// 8. Session resume keeps the version
const state: SessionState = parseSession({ v: 1, step: "drafts", setup: { bible: frozen }, plan: null, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} })!;
const resumed = parseSession(JSON.parse(JSON.stringify(serializeSession(state))))!;
const fromResumed = composeBibleArt({ ...request(3, "page"), snapshot: resumed.setup.bible!, bible: resumed.setup.bible!.content });
ok(resumed.setup.bible?.version === 1 && fromResumed.prompt === plans[3].page.prompt, "a resumed session composes byte-identical prompts with the same version");

// Determinism
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const run2 = SCENES.map((_, i) => ({ page: composeBibleArt(request(i, "page")), final: composeBibleArt(request(i, "final")) }));
ok(digest(run2.map((p) => [p.page.prompt, p.page.manifest, p.final.prompt, p.final.manifest])) === digest(plans.map((p) => [p.page.prompt, p.page.manifest, p.final.prompt, p.final.manifest])), "the whole benchmark is deterministic (same digest twice)", digest(plans.map((p) => p.page.prompt)));

if (process.env.PW_WRITE_BENCHMARK === "1") {
  const dir = path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1c");
  fs.mkdirSync(dir, { recursive: true });
  const short = (a: string) => `${a.split("/")[0]}/<user>/${a.split("/")[2].slice(0, 12)}…`;
  const manifests = plans.map((p, i) => ({
    scene: SCENES[i],
    draft: { ...p.page.manifest, references: p.page.manifest.references.map((r) => ({ ...r, asset: short(r.asset) })), dropped: p.page.manifest.dropped.map((r) => ({ ...r, asset: short(r.asset) })), promptSha256: digest(p.page.prompt) },
    final: { ...p.final.manifest, references: p.final.manifest.references.map((r) => ({ ...r, asset: short(r.asset) })), promptSha256: digest(p.final.prompt) },
  }));
  fs.writeFileSync(path.join(dir, "manifests.json"), `${JSON.stringify({ note: "Synthetic, mocked: prompt and reference manifests only. No picture was drawn; this is not evidence of model-level visual consistency.", bible: { id: BIBLE_ID, version: 1, fingerprint: frozen.fingerprint }, digest: digest(plans.map((p) => p.page.prompt)), manifests }, null, 1)}\n`);
  for (const [i, p] of plans.entries()) fs.writeFileSync(path.join(dir, `scene-${i + 1}-draft-prompt.txt`), `${p.page.prompt}\n`);
  fs.writeFileSync(path.join(dir, "scene-6-final-prompt.txt"), `${plans[5].final.prompt}\n`);
  console.log(`   wrote ${plans.length} prompt files and manifests.json to ${path.relative(process.cwd(), dir)}`);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
