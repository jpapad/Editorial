# Phase 1D.1: character identity isolation and model-sheet reliability

Status: **implemented, tested, 2 paid sheets drawn, STOPPED FOR HUMAN VISUAL APPROVAL.**
The new sheets are **not approved**. No scene, final, Wren sheet, text or TTS call was made, and Phase 1E has not started.
Nothing is committed (branch `pagewright-phase1a`).

## 0. Summary

| | Result |
|---|---|
| Root cause | `identityLines()` sent the Bible's unowned colour rules and continuity rules into **every** prompt, including other characters' model sheets |
| Fix | Rules owned by stable entity ids (`continuity.owned`), sent only when every owner is in the picture; ambiguous legacy rules reported, not guessed |
| Regression test | Reproduced **before** the fix (2 FAIL, kept); 47 checks PASS after |
| Whole suite | tsc ✓ · eslint ✓ · i18n ✓ · unit 47/47 files ✓ · SQL ✓ · E2E visual-bible + art-direction ✓ |
| Rehearsal (free, mock) | 5 calls through the gate; the prompts captured are byte-identical to the inspected ones |
| Paid calls | **2** of 2 allowed (R1b Pip, R2b Moss), 0 failed, 0 retries, 0 refused |
| Cost | **$0.077953** estimated from reported usage (cap $0.12). Cumulative live spend: **$0.194673** |
| Prompt correctness | ✓ Pip and Moss sheets each carry only their own canon and rules |
| Visual correctness | Moss ✓ (by eye) · Pip ✗: still no ear notch; more than three stripes |

## 1. Evidence preserved

The original run in `benchmark/live/` is untouched: the files are byte-identical (sha below) and their mtimes predate 1D.1. Phase 1D.1 writes only to `benchmark/phase-1d1/`.

| File | sha-256 (16) | Size |
|---|---|---|
| live/originals/R1-sheet-pip.png | 0c677a20e94c764a | 1248×832 |
| live/originals/R2-sheet-moss.png | 53bf1d8b2a993e42 | 1248×832 |
| live/originals/R3-sheet-wren.png | a9670bb99affb6e6 | 1248×832 |

The original failures, from `live/sheets/reference-gate-contact-sheet.png`:
- **Pip:** no ear notch in any view; many cream stripes (the canon says three).
- **Moss:** wore Pip's teal striped scarf; no spectacles in the third view.
- **Wren:** consistent.

## 2. Root cause

`composeBibleArt` (src/services/bibleArt.ts) builds section 3 of every prompt with `identityLines()`. That section joins `identity.colorRules` and `continuity.rules` for the whole Bible, so Pip's scarf colour rule and "Pip is always smaller than Moss" went into Moss's and Wren's model sheets. Moss's sheet then rendered a teal striped scarf.

Two further contributing causes:
- The old sheet layout asked for "one lively expression" as the third view. That invited a different pose, and Moss's spectacles disappeared in it.
- Nothing told the model that left/right meant the character's own side, that counts were exact, or that a fixed detail must appear only where the angle shows it.

The defect was reproduced **before** any fix, in `benchmark/phase-1d1/regression-before-fix.txt`:

```
FAIL Moss's model sheet carries no Pip-specific scarf rule — - Color rules: Pip's scarf is always teal with three cream stripes; night scenes stay blue-violet, never black
FAIL Moss's model sheet carries no rule about Pip — - Pip is always smaller than Moss
2 FAILED
```

## 3. Architecture of the fix

There is no second Bible structure. One additive field was added to the existing continuity section.

- **`continuity.owned: OwnedRule[]`** (src/lib/visualBible.ts). Each rule is `{ id, about: entityId[1..4], kind: "color" | "rule", text }`, with ownership by stable entity id only. There is never matching by array position or by name.
- **Scope.** A character, place or object id makes a character, environment or object rule, and several ids make a multi-entity rule. `identity.*` remains the global level. Approved variations stay on each entry (`may vary`).
- **`ownedRulesFor(bible, shown, category)`** returns a rule only when **all** its owners are in the picture, in Bible order, so the result is deterministic. Colour rules are left out of coloring pages, as before.
- **The prompt** writes "Rule for [pip] Pip: …". For multiple owners it writes "Rule for [pip] Pip and [moss] Moss: …".
- **Legacy compatibility.** Unowned `colorRules` and `rules` are still sent everywhere, exactly as before. The legacy golden prompt tests are unchanged and pass.
- **Ambiguous ownership is reported, never guessed.** `unownedMentions()` detects an unowned rule that names an entry. It surfaces in two places:
  - in the editor, as the `rule-owner-unclear` issue;
  - in every manifest, as `ambiguousRules`, together with the entries named that aren't in the picture.

  The rule itself is neither moved nor dropped.
- **Missing owner.** A rule whose owner was deleted is **kept** and reported (`rule-owner-missing`), but never sent.
- **Fingerprints.** A Bible without owned rules cleans exactly as before (no new key), so the 1C fixture keeps its recorded fingerprint and frozen versions stay valid.
- **Prompt versions.** `BIBLE_PROMPT_VERSION` is now pb-bible-2026.12.2 and `DIRECTION_PROMPT_VERSION` is pb-direction-2026.12.2.
- **Identity instructions.** `identityRules()` adds each line only when the canon needs it:
  - mandatory traits that never change except through an approved variation; poses and expressions may change;
  - a "never changes" detail is shown wherever that body part faces the viewer, never moved, and never invented where it is turned away;
  - left/right are the character's own, spelled out for a front view (only if the canon says left or right);
  - numbers are exact (only if the canon has a count);
  - each character wears and carries only its own listed items. In a multi-character picture this is stated per owner.
- **Sheet layout.** One character only, in three separated full-body views at the same scale and height: front, the character's own left side, and back. The pose is neutral standing. The background is plain white with no ground, props, other characters, text, labels or arrows. Style and identity are unchanged.
- **Editor.** The Continuity tab gains "Rules for specific entries" with owner chips (aria-pressed), "missing: {id}" chips, kind, text, add and remove. Greek strings were added and i18n passes.

## 4. Tests (all before any paid call)

`tests/unit/rule-scoping.test.mts` runs 47 checks, all PASS:
- reproduction and the fix;
- Pip rules in Pip's sheet but absent from Moss's;
- Moss rules absent from Pip's sheet;
- Wren gets only the applicable rules;
- global style rules kept in all three sheets;
- object and character+object rules;
- multi-character ownership labels;
- per-character clothing;
- colour rules on coloring pages;
- left/right, exact counts and the angle rule;
- sheet layout and one-character-only;
- ambiguous and missing ownership reported;
- legacy Bible cleaning unchanged;
- 1C fingerprint unchanged;
- save/reload stability;
- byte-identical determinism;
- reference selection unchanged for all six 1C scenes;
- private reference still selected.

Also run:
- `tsc --noEmit` ✓
- eslint on src, tests and scripts ✓
- check-i18n ✓
- **unit 47/47 files** ✓, including the golden legacy prompts and the visual-bible / art-direction suites
- `tests/sql.test.mjs` ✓
- E2E `visual-bible` and `art-direction` against the local dev server ✓

`tests/staging/integration-bible.test.mts` was changed only to read the prompt version from the constant; that suite was not re-run against staging in 1D.1.

## 5. Prompts: original vs updated

All of these are in `benchmark/phase-1d1/prompts/`, written by `tests/staging/live-benchmark-prompts.mts` with no network:
- `pip|moss|wren-updated.txt`
- `*-updated.manifest.json`
- `*-diff.txt`, a line diff against the prompt actually sent in `live/prompts/R*.txt`

| | Removed | Added | Owned rules | Ambiguous |
|---|---|---|---|---|
| Pip | 6 lines | 12 | 1 (`pip-scarf`) | 0 |
| Moss | 6 | 9 | 0 | 0 |
| Wren | 6 | 8 | 0 | 0 (not drawn) |

Moss, the defect itself:

```
- - Color rules: Pip's scarf is always teal with three cream stripes; night scenes stay blue-violet, never black
- - Pip is always smaller than Moss
- - Show the same character three times side by side: a front view, a side view, and one lively expression. …
+ - Color rules: night scenes stay blue-violet, never black
+ - [moss] Moss wears and carries only what is listed for [moss] (a yellow raincoat; a tiny satchel): nothing that belongs to any other character.
+ - Three full-body views side by side, clearly separated, at exactly the same scale and height: a front view, a side view showing the character's own left side, and a back view.
```

Pip gains its rule, now attributed ("Rule for [pip] Pip: Pip's scarf is always teal with three cream stripes"), and the left/right and exact-count lines.

The free mock rehearsal ran `refs` then `resheet` on a scratch Bible (v1 → v2). The prompts it captured at the gate were **byte-identical** to `pip-updated.txt` and `moss-updated.txt`. So were the prompts sent in the live run (gate `prompts/R1b…`, `R2b…`).

## 6. Paid run

The run used the same isolated gate as the live benchmark (`env -i`, forwarding only OAuth and armed Vertex image calls, with no SDK retry possible). The caps were **2 calls / $0.12**; at the $0.045 upper bound the projection was $0.09. The model, style, ratio and size match the original sheets: gemini-2.5-flash-image, Magical Watercolor preset, 3:2, draft (1K).

The Bible `46bbcd3e…` was approved as **v2** (fp `719f082e8dc88a00`; v1 was `b07e08d9ee634884`). The only content change is that the two rules became owned rules.

| Call | HTTP | Provider requests | Route ms | Tokens in / out | Estimated $ | Measured | sha-256 (16) |
|---|---|---|---|---|---|---|---|
| R1b-sheet-pip | 200 | 1 | 21,587 | 979 / 1,290 | 0.038994 | 1248×832 PNG | f167d4a73a8e3e28 |
| R2b-sheet-moss | 200 | 1 | 7,113 | 864 / 1,290 | 0.038959 | 1248×832 PNG | e2ea5f9669ddcf9a |

- No failures, retries, fallbacks or refusals. The gate was closed after the two calls.
- **1D.1 total: $0.077953.**
- **Cumulative live spend: $0.116720 + $0.077953 = $0.194673**, an estimate from the usage Google reported at list prices. The provider enforces no cap.

Files are in `benchmark/phase-1d1/live/`: originals, prompts, ledger.jsonl, results.jsonl and state-1d1.json. The stored assets are content-addressed by the same sha.

## 7. Comparative review (by eye, not approval)

`benchmark/phase-1d1/comparison-contact-sheet.png` shows, in order: original Pip, corrected Pip, original Moss, corrected Moss and original Wren.

| Criterion | Pip R1 → R1b | Moss R2 → R2b |
|---|---|---|
| Identity (species, face, colours) | ✓ → ✓ | ✓ → ✓ |
| Clothing / accessories | teal scarf ✓ → ✓ | **Pip's scarf ✗ → none ✓**; raincoat and satchel ✓ |
| Ear notch (left) | ✗ → **✗**: none in any view, though the side view shows the own left side | n/a |
| Stripe count (3) | ✗ many → **✗**: the hanging end has exactly 3 cream bands, but the neck wrap has about 5 more | n/a |
| Spectacles across views | n/a | ✗ missing in view 3 → ✓ same round spectacles front and side; back view faces away and none is invented |
| Separation from other characters | ✓ | ✗ → ✓ |
| Cross-view consistency / scale | ✗ lively third pose → ✓ front / side / back, same scale, neutral | ✗ → ✓ (the satchel strap is not shown from the back) |
| Clean sheet (white, no text) | ✓ → ✓ | ✓ → ✓ (faint ground shadows) |
| Artistic quality / style | watercolor ✓ → ✓, same style | ✓ → ✓ |

**Prompt correctness vs visual correctness.**
- The prompts are now correct for both characters: each sheet carries only its own canon. That is proven by the tests and by the gate captures.
- Moss's sheet now matches the canon by eye.
- Pip's sheet still does not: Flash ignored "the notched left ear" and the exact count, even with the explicit left/right and count lines. Better isolation was not enough for those two small details.

## 8. Limitations

- One sample per character: the results show possibility, not reliability.
- The visual check is by eye only (no paid vision model, no pixel measurement of the notch).
- No reference image is used: a sheet is drawn from words alone.
- Pip's canon describes the notch only as "one ear with a notch" plus "the notched left ear". "Three cream stripes" does not say whether the count covers the whole scarf or only the end.
- Wren was not redrawn, and its canon was not expanded.
- The staging integration suite was not re-run in 1D.1.

## 9. Options for the human reviewer (NOT implemented)

1. Approve Moss R2b as the reference and reject Pip R1b. Or reject both.
2. For Pip, sharpen the canon wording. This is a canon change and needs your approval. For example:
   - "a clear V-shaped notch cut into the tip of the left ear";
   - "the scarf is plain teal except for exactly three cream stripes across its hanging end".

   Then draw **one** Pip sheet under a new explicit authorization.
3. Alternatively, draw Pip's sheet with gemini-3-pro-image (about $0.134), which follows fine details better. This needs a new budget.

The remaining 14 benchmark requests were **not** run. Phase 1E has not started.

## 10. Stop verification

See the final section of `live-benchmark-report.md` (§15): ports, git, env hashes, the child-photo flag, and no commit.
