// Pagewright 2.0, phase 1C — the Visual Style Bible: cleaning and stable ids,
// the fingerprint, frozen snapshots and book overrides, choosing what goes
// into a picture and which references go along (only relevant, approved,
// within the model's limit, never substituted), the prompt hierarchy and its
// determinism, the coloring rules — and legacy prompts byte-identical to
// before 1C (no Bible: nothing changes). No network.
import { CLEAN_ART } from "../../src/services/pictureBook";
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  ASSET_ID,
  BIBLE_PROMPT_VERSION,
  bibleFingerprint,
  bibleIssues,
  cleanBibleContent,
  cleanBibleOverrides,
  cleanBibleSnapshot,
  describeCharacter,
  effectiveBible,
  emptyBible,
  freezeBible,
  makeEntityId,
  MODEL_CAPS,
  mentions,
  planReferences,
  selectForPage,
} from "../../src/lib/visualBible";
import { COLORING_LINE, composeBibleArt, PRECEDENCE_LINE, type BibleArtRequest } from "../../src/services/bibleArt";
import { buildFinalPrompt, buildPagePrompt, buildSheetPrompt, NO_TEXT } from "../../src/services/pictureBook";
import { ALL_PRESETS, presetById, snapshotOf } from "../../src/lib/styleLibrary";
import { asset, foxBible, OTHER_USER, REFS, SCENES } from "./fixtures/fox-bible";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

// ---------------------------------------------------------------- legacy prompts: byte-identical to before 1C
{
  const golden = JSON.parse(fs.readFileSync(new URL("./fixtures/legacy-prompts-before-1c.json", import.meta.url), "utf8"));
  // Every style that existed before phase 1C; Premium Watercolor came later (its prompts: composition-first.test.mts).
  const styles = [...ALL_PRESETS.map((p) => p.id).filter((id) => id !== "premium-watercolor"), "nonexistent"];
  const ages = [undefined, "3-5", "6-8", "9+"] as const;
  const cast = [{ id: "fox", name: "Fenn", look: "a small red fox with a green striped scarf" }, { id: "owl", name: "Olla", look: "a round grey owl with big amber eyes" }];
  const out: Record<string, string> = {};
  for (const s of styles)
    for (const age of ages) {
      const look = { style: s, palette: "warm", age };
      const p = presetById(s);
      const looks: Record<string, unknown> = { plain: look, ...(p ? { spec: { ...look, spec: snapshotOf(p, {}) } } : {}) };
      for (const [lk, L] of Object.entries(looks)) {
        out[`sheet|${s}|${age}|${lk}`] = buildSheetPrompt(cast[0], L as never, false);
        out[`sheetphoto|${s}|${age}|${lk}`] = buildSheetPrompt(cast[0], L as never, true);
        for (const shot of ["wide", "medium", "close"] as const)
          for (const layout of ["full", "spread", "spot"] as const)
            for (const textPlace of ["top", "bottom", "left", "right"] as const) {
              const page = { scene: "the fox carries a lantern to the cottage at dusk", shot, layout, textPlace, cast: [{ ...cast[0] }, { ...cast[1], sheet: false }], avoid: shot === "close" ? ["the scarf was blue"] : undefined };
              out[`page|${s}|${age}|${lk}|${shot}|${layout}|${textPlace}`] = buildPagePrompt(page as never, L as never);
              if (layout === "full") out[`final|${s}|${age}|${lk}|${shot}|${textPlace}`] = buildFinalPrompt(page as never, L as never);
            }
      }
    }
  const digest = (xs: string[]) => createHash("sha256").update(xs.join("\u0001")).digest("hex").slice(0, 32);
  const keys = Object.keys(out).sort();
  const groups: Record<string, string[]> = {};
  for (const k of keys) {
    const [kind, style] = k.split("|");
    (groups[`${kind}|${style}`] ??= []).push(`${k}\u0000${out[k]}`);
  }
  const changed = Object.entries(golden.groups as Record<string, { n: number; sha: string }>).filter(([g, v]) => !groups[g] || groups[g].length !== v.n || digest(groups[g]) !== v.sha).map(([g]) => g);
  ok(keys.length === golden.count, `legacy prompts: the same ${golden.count} cases`, `${keys.length}`);
  ok(changed.length === 0 && digest(keys.map((k) => `${k}\u0000${out[k]}`)) === golden.total, "legacy prompts (no Bible) are byte-identical to before phase 1C", changed.slice(0, 5).join(", "));
  ok(Object.entries(golden.samples as Record<string, string>).every(([k, v]) => out[k] === v), "legacy samples match word for word");
}

// ---------------------------------------------------------------- cleaning, ids, references
const content = cleanBibleContent(foxBible());
ok(content.characters.map((c) => c.id).join() === "pip,moss,wren" && content.locations.length === 3 && content.props.length === 2, "the fox Bible cleans to 3 characters, 3 places, 2 objects");
ok(content.characters[0].references.length === 2 && content.characters[0].references[1].approved === false, "references keep their approval");
{
  const dirty = cleanBibleContent({
    characters: [
      { id: "pip", name: "Pip" },
      { id: "pip", name: "Pip again" }, // repeated id: dropped, never renamed
      { id: "Bad Id!", name: "x" },
      { name: "no id" },
      { id: "ok", name: "" },
      { id: "fen", name: "Fen", references: [{ asset: "https://evil.example/x.png", approved: true }, { asset: `${REFS.pipSheet}?token=abc`, approved: true }, { asset: "book-images/../../etc/passwd", approved: true }, { asset: REFS.pipSheet, approved: true }, { asset: REFS.pipSheet, approved: true }] },
    ],
    locations: [{ id: "pip", name: "a place with a taken id" }],
  });
  ok(dirty.characters.map((c) => c.id).join() === "pip,fen", "malformed, nameless and repeated ids are dropped — never invented or renamed", dirty.characters.map((c) => c.id).join());
  ok(dirty.locations.length === 0, "an id is unique across characters, places and objects");
  ok(dirty.characters[1].references.length === 1 && dirty.characters[1].references[0].asset === REFS.pipSheet, "references: storage ids only — URLs, signed links and paths are refused; duplicates once");
  ok(!ASSET_ID.test("https://x.supabase.co/storage/v1/object/sign/book-private/a/b.png?token=t"), "a signed URL is never a canonical reference");
}
ok(makeEntityId("Pip the Fox", []) === "pip-the-fox" && makeEntityId("Pip", ["pip"]) === "pip-2" && makeEntityId("Πίπ", []) === "item" && makeEntityId("Ζώο", ["item"]) === "item-2", "new ids are readable and unique");
ok(cleanBibleContent(null).characters.length === 0 && emptyBible().name === "Visual Bible", "an empty Bible is valid");
{
  const huge = cleanBibleContent({ characters: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, face: "x".repeat(5000) })) });
  ok(huge.characters.length === 12 && huge.characters[0].face.length === 300, "sizes are bounded");
}

// ---------------------------------------------------------------- fingerprint, freezing, overrides
const fp = bibleFingerprint(content);
ok(/^[0-9a-f]{16}$/.test(fp) && fp === bibleFingerprint(cleanBibleContent(JSON.parse(JSON.stringify(foxBible())))), "the fingerprint is deterministic");
{
  const shuffled = cleanBibleContent(Object.fromEntries(Object.entries(foxBible()).reverse()));
  ok(bibleFingerprint(shuffled) === fp, "key order doesn't change the fingerprint");
  const other = foxBible() as { characters: { references: { approved: boolean }[] }[] };
  other.characters[0].references[1].approved = true;
  ok(bibleFingerprint(cleanBibleContent(other)) !== fp, "approving a reference changes the fingerprint");
}
const ID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";
const frozen = freezeBible(ID, 2, content);
{
  const edited = foxBible() as { characters: { clothing: string }[] };
  edited.characters[0].clothing = "a red bow tie";
  const v3 = freezeBible(ID, 3, cleanBibleContent(edited));
  ok(frozen.content.characters[0].clothing.includes("teal") && frozen.fingerprint === fp && v3.fingerprint !== fp, "editing the reusable Bible leaves a frozen snapshot unchanged");
  const back = cleanBibleSnapshot(JSON.parse(JSON.stringify(frozen)));
  ok(back !== null && back.version === 2 && back.fingerprint === fp && JSON.stringify(back.content) === JSON.stringify(frozen.content), "a snapshot survives a round trip (session resume)");
  ok(cleanBibleSnapshot({ ...frozen, fingerprint: "ffffffffffffffff" })?.fingerprint === fp, "a sent fingerprint is never trusted — it is recomputed");
  ok(cleanBibleSnapshot({ ...frozen, bibleId: "not-a-uuid" }) === null && cleanBibleSnapshot({ ...frozen, version: -1 }) === null, "a malformed snapshot is refused");
}
{
  const overrides = cleanBibleOverrides({ identity: { atmosphere: "a stormy adventure", style: "ignored" }, extraRules: ["the cover is wintry"], exclude: ["wren", "nobody"], exceptions: [{ id: "snow", pages: [6], entityId: "cottage", note: "snow on the roof", approved: true }] }, content)!;
  const eff = effectiveBible(content, overrides);
  ok(eff.identity.atmosphere === "a stormy adventure" && content.identity.atmosphere === "cosy and safe", "a book override applies to that book only");
  ok(!eff.characters.some((c) => c.id === "wren") && overrides.exclude!.join() === "wren", "a book can leave entities out (unknown ids ignored)");
  ok(eff.continuity.rules.includes("the cover is wintry") && eff.continuity.exceptions.some((e) => e.id === "snow"), "book rules and exceptions are added");
  ok(!("style" in (overrides.identity ?? {})), "an override can't replace the frozen style");
  ok(cleanBibleOverrides({}, content) === null && effectiveBible(content, null) === content, "no overrides: the snapshot as is");
}
{
  const thin = bibleIssues(cleanBibleContent({ characters: [{ id: "x", name: "X", references: [{ asset: REFS.pipSheet, approved: false }] }], locations: [{ id: "l", name: "L" }], props: [{ id: "p", name: "P" }] }));
  ok(["x:no-description", "x:unapproved-refs", "l:no-description", "p:no-description"].every((k) => thin.some((i) => `${i.where}:${i.problem}` === k)) && bibleIssues(content).length === 0, "the editor's advice names thin entries (and none for the full fox Bible)", JSON.stringify(thin));
}

// ---------------------------------------------------------------- selection
ok(mentions("Pip waves at the cottage.", "cottage") && !mentions("cottages everywhere", "cottage") && mentions("Η Ρόζα στο Σπίτι", "σπίτι") && !mentions("a", "a"), "whole-word, case-insensitive matching in any script");
{
  const s1 = selectForPage(content, SCENES[0]);
  ok(s1.characters.map((c) => c.id).join() === "pip" && s1.location?.id === "cottage" && s1.props.length === 0, "page 1: Pip at the cottage, no objects");
  const s2 = selectForPage(content, SCENES[1]);
  ok(s2.location?.id === "meadow" && s2.props.map((p) => p.id).join() === "kite", "page 2: the meadow and the kite, matched from the scene");
  const s4 = selectForPage(content, SCENES[3]);
  ok(s4.characters.map((c) => c.id).join() === "moss,pip" && s4.states.map((s) => s.id).join() === "lantern-lit", "page 4: cast order kept; the lantern is lit from page 4");
  const s3 = selectForPage(content, { pageNumber: 3, scene: "a lantern", cast: ["pip"] });
  ok(s3.states.length === 0, "before page 4 the lantern is not lit");
  ok(selectForPage(content, SCENES[2]).exceptions.map((e) => e.id).join() === "muddy" && selectForPage(content, SCENES[4]).exceptions.length === 0, "only approved exceptions, only on their pages");
  ok(selectForPage(content, { pageNumber: 2, scene: "the creek", cast: [], location: "cottage" }).location?.id === "cottage", "an explicit place wins over the scene");
  ok(selectForPage(content, { pageNumber: 2, scene: "x", cast: ["pip", "stranger"] }).outsideBible.join() === "stranger", "cast outside the Bible is kept and drawn from its own look");
  const many = cleanBibleContent({ props: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `Thing${i}`, description: "x", tags: ["toy"] })) });
  ok(selectForPage(many, { pageNumber: 1, scene: "a toy", cast: [], props: ["p7"] }).props.map((p) => p.id).join() === "p7,p0,p1,p2", "explicit objects first, then matches, at most 4");
}

// ---------------------------------------------------------------- references
{
  const sheets = { pip: REFS.pipSheet, moss: undefined };
  const sel = selectForPage(content, SCENES[5]);
  const plan = planReferences(sel, { quality: "draft", sheets });
  const ids = plan.refs.map((r) => `${r.entityId}:${r.label}`);
  ok(plan.refs.every((r) => r.entityId === "pip" ? [REFS.pipSheet, REFS.pipScarf].includes(r.asset) : r.entityId === "moss" ? r.asset === REFS.mossRef : r.entityId === "cottage" ? [REFS.cottage, REFS.cottageNight].includes(r.asset) : r.asset === REFS.lantern), "each entity gets only its own pictures", ids.join());
  ok(!plan.refs.some((r) => r.asset === REFS.pipUnapproved), "an unapproved reference is never sent");
  ok(plan.missing.map((m) => `${m.entityId}:${m.reason}`).join() === "wren:none" && !plan.refs.some((r) => r.entityId === "wren"), "Wren has no picture: reported missing, never given another's");
  ok(plan.refs.length === MODEL_CAPS.draft.max && plan.dropped.length > 0, `the draft limit (${MODEL_CAPS.draft.max}) is respected; the rest reported as dropped`, `${plan.refs.length} kept, ${plan.dropped.length} dropped`);
  ok(["pip", "moss", "cottage", "lantern"].every((e) => plan.refs.some((r) => r.entityId === e)), "under the limit every entity keeps its first picture before any extra", ids.join());
  ok(plan.refs.map((r) => r.entityId).join() === "pip,pip,moss,cottage,lantern", "sent in canonical order: characters, place, objects", plan.refs.map((r) => r.entityId).join());
  ok(plan.overRecommended, "more than 3 pictures to the draft model is flagged");
  const pro = planReferences(sel, { quality: "print", sheets, fixed: 1 });
  ok(pro.cap === 13 && pro.dropped.length === 0 && pro.refs.length === 6, "the final (Pro, 14 with the draft) keeps them all");
  const page1 = planReferences(selectForPage(content, SCENES[0]), { quality: "draft", sheets });
  ok(!page1.refs.some((r) => ["moss", "meadow", "lantern"].includes(r.entityId)), "irrelevant pictures stay out (page 1: no Moss, meadow or lantern)");
  const forged = planReferences(selectForPage(content, SCENES[0]), { quality: "draft", sheets: { pip: "https://evil.example/a.png" } });
  ok(!forged.refs.some((r) => r.asset.startsWith("http")), "a sheet that isn't a storage id is ignored");
  const shared = cleanBibleContent({ characters: [{ id: "a", name: "A", references: [{ asset: REFS.cottage, approved: true }] }], locations: [{ id: "l", name: "L", description: "x", references: [{ asset: REFS.cottage, approved: true }] }] });
  const sp = planReferences(selectForPage(shared, { pageNumber: 1, scene: "L", cast: ["a"] }), { quality: "draft" });
  ok(sp.refs.length === 1 && sp.refs[0].entityId === "a", "the same picture is sent once");
  const again = planReferences(selectForPage(content, SCENES[5]), { quality: "draft", sheets });
  ok(JSON.stringify(again) === JSON.stringify(plan), "the same input picks the same pictures in the same order");
}

// ---------------------------------------------------------------- prompt composition
const look = { style: "magical-watercolor", palette: "", age: "3-5" as const, spec: snapshotOf(presetById("magical-watercolor")!, {}) };
const req = (n: number, extra: Partial<BibleArtRequest> = {}): BibleArtRequest => {
  const s = SCENES[n];
  return {
    kind: "page",
    snapshot: frozen,
    bible: frozen.content,
    look,
    category: "picture-book",
    quality: "draft",
    page: { scene: s.scene, shot: "medium", layout: "full", textPlace: "top", pageNumber: s.pageNumber, cast: s.cast.map((id) => ({ id, name: id, look: `legacy look of ${id}` })) },
    sheets: { pip: REFS.pipSheet },
    ...extra,
  };
};
{
  const a = composeBibleArt(req(5));
  const order = ["1. Mandatory:", "2. Style (approved):", "3. Visual Bible", "4. In this picture:", "5. Approved variations", "6. This picture:", "References:"].map((h) => a.prompt.indexOf(h));
  ok(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])), "the prompt follows the hierarchy: mandatory, style, identity, entities, variations, page, references", order.join());
  ok(a.prompt.startsWith("1. Mandatory:\n- " + NO_TEXT) && a.prompt.includes(PRECEDENCE_LINE) && a.prompt.endsWith(NO_TEXT), "no text comes first and last; earlier sections win");
  ok(a.prompt.includes("[pip] Pip (hero)") && a.prompt.includes("never changes: the notched left ear; the striped teal scarf"), "Pip keeps the canonical traits, by id");
  ok(a.prompt.includes("Place — [cottage] Bramble Cottage") && a.prompt.includes("always there: the acorn mailbox; smoke from the chimney"), "the cottage keeps its persistent details");
  ok(a.prompt.includes("[lantern] Glow Lantern from page 4: lit, glowing warm amber"), "the lantern's approved state is applied");
  ok(a.prompt.includes("No picture is attached for Wren [wren]"), "the missing reference is said explicitly");
  ok(!a.prompt.includes("legacy look of pip") && a.prompt.includes(describeCharacter(content.characters[0])), "a Bible character is described from the Bible, not the old cast text");
  ok(/image 1 — Pip \[pip\], model sheet/.test(a.prompt) && /image 3 — Moss \[moss\]/.test(a.prompt), "the reference map names each picture with its entity's id");
  const cover = composeBibleArt({ ...req(5), page: { ...req(5).page!, pageNumber: 0 } });
  ok(cover.prompt.includes("Room for the title (cover): keep the top quarter calm") && !a.prompt.includes("Room for the title") && !composeBibleArt(req(3)).prompt.includes("top quarter"), "the Bible's title-space rule is used on the cover only — never against a page's own place for the words");
  ok(a.prompt.includes(CLEAN_ART) && cover.prompt.includes(CLEAN_ART), "Visual Bible pictures (pages and the cover) ask for no frame, watermark, mock-up, open book or instruction text");
  ok(a.manifest.promptVersion === BIBLE_PROMPT_VERSION && a.manifest.bible.version === 2 && a.manifest.bible.fingerprint === fp, "the manifest records the Bible version, its fingerprint and the prompt version");
  ok(composeBibleArt(req(5)).prompt === a.prompt && JSON.stringify(composeBibleArt(req(5)).manifest) === JSON.stringify(a.manifest), "identical input, identical prompt and manifest");
  const p3 = composeBibleArt(req(2));
  ok(p3.prompt.includes("Pip's paws are muddy after the creek") && !composeBibleArt(req(4)).prompt.includes("without the scarf"), "approved scene exceptions only — never an unapproved one");
  ok(!p3.prompt.includes("[moss]") && !p3.prompt.includes("Glow Lantern"), "a page has nothing it doesn't use");
  const outside = composeBibleArt(req(0, { page: { ...req(0).page!, cast: [{ id: "pip", name: "Pip", look: "x" }, { id: "guest", name: "Guest", look: "a tall heron" }] } }));
  ok(outside.prompt.includes("Guest: a tall heron (not in the Bible"), "a character outside the Bible is still drawn, from its own look");
  const fin = composeBibleArt(req(5, { kind: "final", quality: "print" }));
  ok(fin.prompt.includes("Image 1 is the approved draft") && /image 2 — Pip \[pip\], model sheet/.test(fin.prompt) && fin.references.cap === 13, "the final: the draft is image 1, the references after it");
  const sheet = composeBibleArt({ ...req(0), kind: "sheet", member: { id: "pip", name: "Pip", look: "x" }, page: undefined });
  ok(sheet.prompt.includes("A character model sheet") && sheet.references.refs.map((r) => r.asset).join() === REFS.pipScarf && !sheet.prompt.includes("Bramble"), "a model sheet: only that character's approved pictures, no places");
  const styled = composeBibleArt(req(0, { bible: { ...content, identity: { ...content.identity, style: snapshotOf(presetById("paper-craft")!, {}) } } }));
  ok(styled.prompt.includes(presetById("paper-craft")!.masterPrompt.slice(0, 40)) && !styled.prompt.includes(look.spec.masterPrompt.slice(0, 40)), "the Bible's own frozen style, when it has one, is the style");
  const coloring = composeBibleArt(req(5, { category: "coloring" }));
  ok(coloring.prompt.includes(COLORING_LINE) && coloring.prompt.trim().endsWith(NO_TEXT) && coloring.prompt.lastIndexOf(COLORING_LINE) > coloring.prompt.indexOf("6. This picture"), "coloring: the coloring rules come first and again at the end");
  ok(!coloring.prompt.includes("Palette:") && !coloring.prompt.includes("Lighting:") && !coloring.prompt.includes("colors: orange-red") && !coloring.prompt.includes("Color rules"), "coloring: no colors, palette or lighting from the Bible");
  const longest = Math.max(...SCENES.map((_, i) => composeBibleArt(req(i, { kind: "final", quality: "print" })).prompt.length));
  ok(longest < 9000, "prompts stay a sensible length", String(longest));
  ok(!composeBibleArt(req(5)).manifest.references.some((r) => r.asset.includes(OTHER_USER)) && asset("x", OTHER_USER).includes(OTHER_USER), "the plan never brings in a picture the Bible doesn't hold");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
