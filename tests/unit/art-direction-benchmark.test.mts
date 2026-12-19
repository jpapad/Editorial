// Phase 1D benchmark: a DRY RUN. It is free, synthetic and deterministic.
// The six-scene fox story: establishing, emotional close-up, interaction,
// adventure, climax and quiet closing. It is planned by the deterministic
// Art Director, checked for continuity, and composed into picture requests
// with the approved direction.
// It checks what each request CONTAINS: the storyboard, identity,
// references, composition and prompts. It draws nothing, so it shows nothing
// about how well or how consistently a model would draw. The proposed live
// benchmark (docs/pagewright-2/benchmark/phase-1d/live-benchmark-plan.md)
// is a plan only and is not executed.
//
// PW_WRITE_BENCHMARK=1 also writes the manifests to
// docs/pagewright-2/benchmark/phase-1d/.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { cleanBibleContent, freezeBible } from "../../src/lib/visualBible";
import { approveClean, blocking, compositionGeometry, continuityReport, DIRECTION_PROMPT_VERSION, freezeStoryboard, proposeStoryboard, readyToApprove, type DirectedPage } from "../../src/lib/artDirection";
import { composeBibleArt, type BibleArtRequest } from "../../src/services/bibleArt";
import { presetById, snapshotOf } from "../../src/lib/styleLibrary";
import { foxBible, REFS, STORY_1D } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const BIBLE_ID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
const SESSION = "6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b";
const TRIM = "8.5x8.5";
const bible = cleanBibleContent(foxBible());
const snap = freezeBible(BIBLE_ID, 1, bible);
const castIds = ["pip", "moss", "wren"];
const names: Record<string, string> = { pip: "Pip", moss: "Moss", wren: "Wren" };
const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
const look = { style: "magical-watercolor", palette: "", age: "3-5" as const, spec: snapshotOf(presetById("magical-watercolor")!, {}) };

// 1. Plan, check and approve.
const proposed = proposeStoryboard(pages, bible, { category: "picture-book", trim: TRIM, age: "3-5", bible: { id: BIBLE_ID, version: 1, fingerprint: snap.fingerprint } });
const sheets = new Set(["pip", "moss"]);
const issues = continuityReport({ storyboard: proposed, bible, pages, cast: castIds, sheets });
const approved = approveClean(proposed, issues);
const finalIssues = continuityReport({ storyboard: approved, bible, pages, cast: castIds, sheets });
const frozen = freezeStoryboard(SESSION, 1, approved);

const expectedKinds = ["establishing", "portrait", "interaction", "action", "climax", "closing"];
ok(JSON.stringify(approved.scenes.map((s) => s.kind)) === JSON.stringify(expectedKinds), "the six scenes: establishing, emotional close-up, interaction, adventure (action), climax, quiet closing", approved.scenes.map((s) => s.kind).join());
ok(new Set(approved.scenes.map((s) => s.camera + s.composition + s.frame.shot)).size >= 4, "the sequence varies camera, composition and shot (no monotone run)");
ok(blocking(issues).length === 0 && readyToApprove(approved, finalIssues), "no blocking continuity issue; the storyboard can be approved", JSON.stringify(blocking(issues)));
ok(approved.scenes.every((s) => s.status === "approved") && frozen.version === 1 && /^[0-9a-f]{16}$/.test(frozen.fingerprint), "every scene approved; frozen as version 1 with its fingerprint");
ok(approved.scenes.every((s) => s.camera !== "low" && s.camera !== "birds-eye"), "age 3–5: no low or bird's-eye camera");

// 2. Compose every page (draft) and the closing final with the approved direction.
const geometryOf = (i: number) => compositionGeometry(TRIM, approved.scenes[i].frame.layout, approved.scenes[i].frame.textPlace, approved.scenes[i].composition);
const request = (i: number, kind: "page" | "final"): BibleArtRequest => ({
  kind,
  snapshot: snap,
  bible,
  look,
  category: "picture-book",
  quality: kind === "final" ? "print" : "draft",
  sheets: { pip: REFS.pipSheet },
  page: { scene: pages[i].scene, shot: pages[i].shot, layout: pages[i].layout, textPlace: pages[i].textPlace, pageNumber: i + 1, cast: pages[i].cast.map((id) => ({ id, name: names[id], look: "" })) },
  direction: { snapshot: { id: SESSION, version: 1, fingerprint: frozen.fingerprint }, scene: approved.scenes[i], geometry: geometryOf(i) },
});
const plans = approved.scenes.map((_, i) => composeBibleArt(request(i, "page")));
const finalPlan = composeBibleArt(request(5, "final"));
const lineOf = (prompt: string, start: string) => prompt.split("\n").find((l) => l.startsWith(start)) ?? "";

// Identity: each character is described identically wherever they appear.
const identity = castIds.map((id) => {
  const on = plans.map((p, i) => ({ p, i })).filter(({ i }) => pages[i].cast.includes(id));
  const lines = on.map(({ p }) => lineOf(p.prompt, `- [${id}] `));
  return { id, name: names[id], pages: on.map(({ i }) => i + 1), canonicalLine: lines[0] ?? "", identical: lines.every((l) => l && l === lines[0]), references: [...new Set(on.flatMap(({ p }) => p.manifest.references.filter((r) => r.entityId === id).map((r) => r.asset)))], missing: on.some(({ p }) => p.manifest.missing.some((m) => m.entityId === id)) };
});
ok(identity.every((c) => c.identical) && identity[0].canonicalLine.includes("teal knitted scarf with three cream stripes"), "Pip, Moss and Wren are each described identically on every page they are on");
ok(identity[0].pages.length === 6 && plans.every((p) => p.manifest.references.some((r) => r.asset === REFS.pipSheet)), "Pip's model sheet goes with all 6 pages");
ok(identity[2].missing && identity[2].references.length === 0, "Wren has no picture: reported missing, and nobody else's stands in");
ok(!plans.some((p) => p.manifest.references.some((r) => r.asset === REFS.pipUnapproved)), "Pip's rejected picture is never sent");

// Direction in each prompt: hierarchy, staging, words zone.
const heads = ["1. Mandatory", "2. Style (approved)", "3. Visual Bible", "4. In this picture", "6. Art direction and page composition", "7. This picture"];
ok(plans.every((p) => heads.map((h) => p.prompt.indexOf(h)).every((x, k, a) => x >= 0 && (k === 0 || x > a[k - 1]))), "every prompt: safety → style → Bible → entities → art direction → the picture");
ok(plans.every((p, i) => p.manifest.direction?.version === 1 && p.manifest.direction.kind === approved.scenes[i].kind && p.manifest.direction.promptVersion === DIRECTION_PROMPT_VERSION), "every manifest records storyboard v1, the scene's kind and the direction prompt version");
ok(plans.every((p) => !/\b(font|typeface|lettering|title text)\b/i.test(p.prompt.slice(p.prompt.indexOf("6. Art direction")))), "no typography is ever asked of the model");
ok(plans.every((p, i) => p.manifest.location === (approved.scenes[i].location ?? null) || (p.manifest.location === undefined && approved.scenes[i].location === null)), "each page's place is exactly the storyboard's");
ok(finalPlan.manifest.direction?.version === 1 && finalPlan.manifest.location === plans[5].manifest.location && !finalPlan.prompt.includes("6. Art direction"), "the final records the same direction and entities, and redraws the approved draft without restaging it");

// Composition: the words' zone never holds the subject; the fold stays clear.
const inside = (pt: { x: number; y: number }, b: { x: number; y: number; w: number; h: number } | null) => Boolean(b) && pt.x >= b!.x && pt.x <= b!.x + b!.w && pt.y >= b!.y && pt.y <= b!.y + b!.h;
const geos = approved.scenes.map((_, i) => geometryOf(i));
ok(geos.every((g) => !inside(g.focal, g.textZone)), "no focal point falls inside the words' zone");
ok(geos.every((g, i) => (approved.scenes[i].frame.layout === "spread") === (g.fold !== null) && !inside(g.focal, g.fold)), "the spread (page 4) has a fold zone, with the focal point clear of it");

// Determinism
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const again = approveClean(proposeStoryboard(pages, bible, { category: "picture-book", trim: TRIM, age: "3-5", bible: { id: BIBLE_ID, version: 1, fingerprint: snap.fingerprint } }), issues);
const run2 = again.scenes.map((_, i) => composeBibleArt(request(i, "page")));
ok(digest(again) === digest(approved) && digest(run2.map((p) => p.prompt)) === digest(plans.map((p) => p.prompt)), "the whole dry run is deterministic (same digest twice)", digest(plans.map((p) => p.prompt)));

// Probes: continuity faults are detected (deterministic, before anything is drawn).
const probe = (name: string, change: (s: typeof approved) => typeof approved, pg = pages) => {
  const r = continuityReport({ storyboard: change(approved), bible, pages: pg, cast: castIds, sheets, approved });
  return { name, codes: [...new Set(r.map((x) => x.code))] };
};
const probes = [
  probe("invented location", (s) => ({ ...s, scenes: s.scenes.map((x, i) => (i === 2 ? { ...x, location: "castle" } : x)) })),
  probe("unknown character", (s) => ({ ...s, scenes: s.scenes.map((x, i) => (i === 0 ? { ...x, characters: [...x.characters, { id: "dragon", pose: "", expression: "" }] } : x)) })),
  probe("night then morning at the same place", (s) => ({ ...s, scenes: s.scenes.map((x, i) => (i === 0 ? { ...x, time: "night" as const } : i === 1 ? { ...x, time: "morning" as const, location: x.location ?? "cottage" } : x)) })),
  probe("an unapproved scarf change", (s) => s, pages.map((p, i) => (i === 4 ? { ...p, scene: "Pip takes off the scarf and waves it" } : p))),
];
ok(probes.every((p) => p.codes.length > 0), "each injected fault is reported", JSON.stringify(probes));

if (process.env.PW_WRITE_BENCHMARK === "1") {
  const dir = path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1d");
  fs.mkdirSync(dir, { recursive: true });
  const short = (a: string) => `${a.split("/")[0]}/<user>/${a.split("/")[2].slice(0, 12)}…`;
  const NOTE = "DRY RUN — synthetic and mocked. Planned by the deterministic Art Director; no picture was drawn and no AI was called. This is not evidence of model quality or visual consistency.";
  const write = (name: string, data: unknown) => fs.writeFileSync(path.join(dir, name), `${JSON.stringify({ note: NOTE, ...(data as object) }, null, 1)}\n`);
  write("storyboard.json", { session: SESSION, version: frozen.version, fingerprint: frozen.fingerprint, bible: { id: BIBLE_ID, version: 1, fingerprint: snap.fingerprint }, storyboard: approved });
  write("identity-manifest.json", { characters: identity.map((c) => ({ ...c, references: c.references.map(short) })) });
  write("references.json", { scenes: plans.map((p, i) => ({ page: i + 1, references: p.manifest.references.map((r) => ({ ...r, asset: short(r.asset) })), missing: p.manifest.missing, dropped: p.manifest.dropped.map((r) => ({ ...r, asset: short(r.asset) })) })), final6: { references: finalPlan.manifest.references.map((r) => ({ ...r, asset: short(r.asset) })) } });
  write("composition.json", { trim: TRIM, scenes: approved.scenes.map((s, i) => ({ page: i + 1, kind: s.kind, purpose: s.purpose, camera: s.camera, composition: s.composition, depth: s.depth, shot: s.frame.shot, layout: s.frame.layout, textPlace: s.frame.textPlace, focal: s.focal, geometry: geos[i] })) });
  write("continuity-report.json", { proposed: issues, approved: finalIssues, probes });
  write("prompt-manifests.json", { digest: digest(plans.map((p) => p.prompt)), scenes: plans.map((p, i) => ({ page: i + 1, promptSha256: digest(p.prompt), manifest: { ...p.manifest, references: p.manifest.references.map((r) => ({ ...r, asset: short(r.asset) })), dropped: p.manifest.dropped.map((r) => ({ ...r, asset: short(r.asset) })) } })) });
  for (const [i, p] of plans.entries()) fs.writeFileSync(path.join(dir, `scene-${i + 1}-prompt.txt`), `${p.prompt}\n`);
  fs.writeFileSync(path.join(dir, "scene-6-final-prompt.txt"), `${finalPlan.prompt}\n`);
  console.log(`   wrote the dry-run manifests and ${plans.length + 1} prompts to ${path.relative(process.cwd(), dir)}`);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
