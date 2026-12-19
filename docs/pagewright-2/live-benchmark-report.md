# Pagewright 2.0: live visual benchmark report

Branch `pagewright-phase1a`. Nothing was committed, pushed, merged or deployed.

> **Status: STOPPED at the reference quality gate (brief §7), awaiting human review.**
>
> - 3 of the 17 planned paid requests were made: the three model sheets.
> - Two of the three references contradict the Visual Bible canon. The brief says to stop and present them, without redrawing them automatically. So **no scene, comparison or final was generated**.
> - Everything below separates what was **observed** from what was **planned or expected**.
>
> **Update (Phase 1D.1, §15):**
> - The rule leak is fixed, and Pip's and Moss's sheets were redrawn (2 paid calls, $0.077953; cumulative $0.194673).
> - Moss now matches the canon by eye. Pip still lacks the ear notch.
> - Both new sheets await human approval.

## 0. Summary

| | Value |
|---|---|
| Paid Google image requests | **3** (all `gemini-2.5-flash-image`, all HTTP 200). Authorization: ≤ 24 |
| Other paid calls (text, TTS, other providers) | **0**. The gate refused none, because none were attempted |
| Estimated cost, from Google's reported usage at list price | **$0.1167** ($0.03892 + $0.03891 + $0.03889). Authorization: ≤ $3. Planned upper bound for all 17: $1.275 |
| Confirmed billing | **Not confirmed.** Only the Google Cloud console (project `coloring-app-images`) can confirm it |
| Provider-enforced financial cap | **None is configured.** The only caps were local: the gate's 17 calls / $3 projected, plus the app's own credit counter |
| Reference gate | **FAILED: 2 of 3.** Pip lacks the notched left ear (a fixed trait) and has many scarf stripes instead of three. Moss wears Pip's scarf, and lacks his spectacles in one view |
| Scenes, comparisons, finals | **Not generated** (14 planned calls not made) |
| Main finding | A **pipeline defect**, reproducible from the prompt: the Bible's global colour rule about Pip's scarf goes into every character's sheet prompt, including Moss's |

## 1. Exact execution manifest

Rows R1–R3 ran; all other rows were planned and **not run**.

| # | Call | Model | Purpose | Reference inputs | Ratio | Requested size | Upper bound $ | Cumulative $ | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | R1-sheet-pip | gemini-2.5-flash-image | Pip's model sheet (Bible canon) | none | 3:2 | Flash (no size choice, ~1K) | 0.045 | 0.045 | **ran** |
| 2 | R2-sheet-moss | gemini-2.5-flash-image | Moss's model sheet | none | 3:2 | ~1K | 0.045 | 0.090 | **ran** |
| 3 | R3-sheet-wren | gemini-2.5-flash-image | Wren's model sheet | none | 3:2 | ~1K | 0.045 | 0.135 | **ran** |
| 4–15 | N1…N6 / L1…L6 | gemini-2.5-flash-image | Six scenes × two arms, interleaved per scene. **N**: Bible v1 + approved storyboard. **L**: legacy cast words | the cast's sheets: the same ones in both arms | 1:1 (scene 4: 16:9) | ~1K | 0.045 each | 0.675 | not run |
| 16–17 | F2, F6 | gemini-3-pro-image | Pro final repainted over N2 / N6 (Fast vs Professional) | the draft + the cast's sheets | 1:1 | 4K | 0.300 each | 1.275 | not run |

**Fixed inputs:**

| Input | Value |
|---|---|
| Prompt versions | `pb-bible-2026.12.1` (sheets, as observed); planned `pb-direction-2026.12.1` (N, F) and `pb-2026.12.1` (L) |
| Bible | `46bbcd3e…` **v1**, fingerprint `b07e08d9ee634884` |
| Art direction (storyboard) | **v1**, fingerprint `9f98c1aaa27c3d26`, session `43e1512e…`. Approved, but no page was drawn with it |
| Style | approved Magical Watercolor preset (snapshot), age band 3–5 |
| Trim | 8.5 × 8.5 in |

**How the plan was sized:**
- This plan is smaller than the 1D proposal: 17 calls, upper bound $1.28, against 21–24 calls and about $2.2–2.3.
- The control arm and the sheets are shared, and only 2 finals are drawn (the emotional close-up and the 3-character closing) instead of 6.

**Conservative per-call upper bounds**, from Google list prices checked on 2026-12-18:
- **Flash:** $30 per 1M image-output tokens × 1,290 = $0.0387, plus input at $0.30 per 1M → **$0.045**.
- **Pro 4K:** 2,000 image tokens × $120 per 1M = $0.24; plus up to 2,000 thinking tokens × $12 per 1M; plus ≤ 6 input images × 560 tokens and the prompt at $2 per 1M → **$0.30**.

**Deliberate deviations from the 1C/1D fixture**, decided before execution:
1. The fixture's reference ids are synthetic, with no picture behind them, so they were removed. Identity was to come from the sheets drawn here.
2. The Bible's rendering-style fields were left empty: medium "soft gouache", palette, lighting, texture, line weight and detail. Both arms then share one artistic identity, the approved Magical Watercolor preset, as brief §5 requires. All character, place, object, colour-rule and continuity canon was kept.

## 2. Safe execution environment (as run)

**The gate:** `tests/staging/live-gate.mjs`, a loopback-only forwarding process on 127.0.0.1:4598.
- **Where it sits:** it took the mock's place. The staging Next server kept its egress guard, so the gate was its only way out.
- **What it forwarded:**
  - token exchanges with `oauth2.googleapis.com`;
  - Vertex `generateContent` with IMAGE modality, for the armed model, **one request per armed slot**.
- **What it refused with 403** (the SDK's automatic 429 retry only fires on a 429, so a 403 is never retried):
  - unarmed requests, including the SDK's automatic 429 retry;
  - text or TTS calls;
  - other hosts;
  - another model.
- **Caps:** 17 calls and $3 projected, checked before each slot.
- **Logging:** every attempt went to `benchmark/live/ledger.jsonl`, with no headers, credentials or base64.

**The runner:** `tests/staging/live-benchmark.mts`.
- It drives the **real** `/api/picture-book-art` route with the studio's own request bodies (page, sheets, look, Bible, direction, job keys).
- It arms one slot, calls, disarms, and checks the gate's counter after each call. It waits 8 s between calls for the app's own rate limit.
- No retries.

**Before any paid call:**
- **Gate refusal tests:** unarmed, text, TTS, other host, wrong model, over budget, after disarm. All refused, and none reached the upstream.
- **A full free rehearsal through the local mock:** all 17 calls, 1 provider request each.
  - The directed arm used `pb-direction-2026.12.1` with the Bible and the storyboard.
  - The legacy arm used `pb-2026.12.1` with neither.
  - Both arms got the identical sheet references.
  - The finals asked for `imageSize: 4K` with the draft first.
  - 0 text calls.

**Credentials:**
- Only the staging Next process received the Google service account, read from `.env.local` and never printed. Every other production credential stayed blank.
- 0 occurrences of key material in any log.
- The local staging Supabase only; no remote Supabase; no production storage.

**Egress, live process** (`egress-live-google.jsonl`):
- 3 `aiplatform.googleapis.com`, 1 `oauth2.googleapis.com`.
- Nothing else, and nothing blocked.

**No child-photo or personal assets.** The references are original fictional characters, drawn from text.

## 3. Every original result

| Asset | File (unchanged) | Model / version | Pixels (measured) | Format, size | Provider ms | Usage (in / out tokens) | Est. $ | Status |
|---|---|---|---|---|---|---|---|---|
| R1 Pip | `benchmark/live/originals/R1-sheet-pip.png` | gemini-2.5-flash-image | 1248×832 | PNG, 1.47 MB | 6,612 | 733 text / 1,290 image | 0.03892 | returned; **failed the gate** |
| R2 Moss | `…/R2-sheet-moss.png` | gemini-2.5-flash-image | 1248×832 | PNG, 1.55 MB | 8,780 | 698 / 1,290 | 0.03891 | returned; **failed the gate** |
| R3 Wren | `…/R3-sheet-wren.png` | gemini-2.5-flash-image | 1248×832 | PNG, 1.44 MB | 7,475 | 629 / 1,290 | 0.03889 | returned; passed the objective checks |

- Delivered quality: "1K" tier (Flash has no size option). **None is HD or 4K.**
- Finish reason: STOP; traffic type ON_DEMAND.
- The app stored each picture **byte-identical**: the content hash in the stored name equals the original's.
- Full metadata: `benchmark/live/metadata.json`. Exact prompts: `benchmark/live/prompts/`.
- **Review sheet:** `benchmark/live/sheets/reference-gate-contact-sheet.png`. It is a scaled preview with notes; the originals are not modified.

## 4. Failed requests

- **API failures: 0.** All 3 requests returned HTTP 200 with one image.
- **Quality failures: 2.** R1 and R2 failed the reference gate (§5).

## 5. Reference quality gate (observed)

| Check | R1 Pip | R2 Moss | R3 Wren |
|---|---|---|---|
| No text or watermark (objective) | ✓ | ✓ | ✓ |
| Correct species, main colours | ✓ red fox; white muzzle and tail tip | ✓ round hedgehog, brown spines | ✓ small brown bird |
| Canon "never changes" traits | ✗ **notched left ear absent in all 3 views** | ✗ **round spectacles absent in view 3** (present in 1 and 2) | n/a (canon has none) |
| Clothing and accessories | ✗ teal knitted scarf, but **many cream stripes (canon: three)** | ✗ yellow raincoat ✓, satchel ✓, plus **Pip's teal striped scarf (not in Moss's canon)** | n/a |
| Main and secondary character separation | n/a | ✗ the shared scarf blurs who is who | ✓ |
| Consistency across the 3 views of one sheet *(human review required)* | appears consistent | appears consistent | appears consistent |
| Proportions *(human review required)* | big head, short legs, long bushy tail: plausible | round as a ball, tiny feet: plausible | — |

**Cause of the Moss scarf: pipeline, not chance.**
- Moss's sheet prompt (`prompts/R2-sheet-moss.txt`) contains, in its section 3 identity block, the Bible-wide line *"Color rules: Pip's scarf is always teal with three cream stripes"*.
- The same block contains *"Pip is always smaller than Moss"*, although Pip is not in the picture.
- `composeBibleArt` sends every Bible-wide colour and continuity rule to every sheet, whichever character it is for.
- A redraw would most likely reproduce the problem, so none was made.

**The missing notch and the stripe count** are in the prompt: *"never changes: the notched left ear"*, *"a teal knitted scarf with three cream stripes"*. Flash did not follow them. This is an observed model limitation for small, exact details, in one sample each.

## 6. Matched comparisons

**Not generated.** Planned comparisons:
- legacy vs directed for all six scenes;
- Fast vs Professional for scenes 2 and 6.

No comparison sheets exist, and none is claimed.

## 7. Objective image metadata

See §3 and `metadata.json`. Measured dimensions come from the PNG headers, not from what was requested.

## 8. Visual consistency findings (observed, 3 images)

- **Within a sheet:** each character looks the same across its three views: colours, outfit, proportions, style. *(Human review required.)*
- **Against the canon:** small fixed traits (the ear notch, the stripe count) were not followed. A rule written for one character leaked onto another. These are objective canon mismatches.
- **Style:** all three sheets share one recognisable watercolor rendering on paper texture, matching the approved preset. *(Human review required.)*
- **World and object consistency:** cottage, landmarks and lantern were **not tested**; no scene was drawn.

## 9. Art direction findings

**None observed.** No page was drawn with the approved storyboard. The 1D dry run (`benchmark/phase-1d/`) remains the only evidence about direction, and it covers request content only.

## 10. Limitations

- Three images. No statistical claim of any kind.
- One sample per reference: the notch and stripe failures may vary from draw to draw. The scarf leak is structural.
- Every judgement is by eye, by the agent, with no paid vision model. Items marked *human review required* need the owner.
- Costs are estimates from the usage Google reported. Billing is not confirmed.

## 11. Recommended improvements (NOT implemented)

1. **Scope Bible-wide rules to the entities in the picture** (`bibleArt.ts` identity section):
   - A colour rule or continuity rule that names a character should go only into prompts where that character appears.
   - Sheets should carry only their own character's rules.
   - Add a unit test with the scarf/Moss case.
2. **Exclusive clothing:** each character's sheet should say "wears only the clothing listed; no other character's accessories" — for example, no scarf for Moss.
3. **Small fixed traits:**
   - Phrase them so they can be seen and drawn in every view, for example *"a small V-shaped notch at the tip of the LEFT ear, visible in every view"* and *"exactly three cream stripes"*.
   - Consider the Pro model for model sheets only. Today `pictureBookArtWithFallback` never asks for Pro on drafts and sheets.
4. **A human approval step for sheets** before pages, with a canon checklist per character generated from the Bible's "never changes" list.
5. **Richer canon for minor characters** (Wren: markings, size relative to Pip).
6. **Resuming the benchmark:**
   - After 1–3, redraw the three references: 3 Flash calls, ≈ $0.12.
   - Then run the 14 planned scene and final calls: upper bound $1.14.
   - Both stay within the original authorization (17 + 3 = 20 calls ≤ 24; upper bound ≈ $1.41 ≤ $3), **only with your explicit go-ahead**.

## 12. Implications for Phase 1E

- The canon checklist above, "never changes" plus exclusive clothing, is a natural first **QA rule set**:
  - deterministic on the prompt side (which rules reach which picture);
  - human-confirmed on the image side.
- Reference sheets need a gate before pages. A wrong sheet carries its error into every page that uses it.
- The benchmark has not yet produced evidence on direction (shot, focal point, words' zone, fold). 1E should not assume the direction layer works until the scene stage has run.

## 13. Remaining deployment blockers

1. sql/17–20 are not on production.
2. Private-picture PDF export and share-link validation on a real stack.
3. R15: coloring quality (Bold & Easy).
4. TTS billing note (pre-1C).
5. **Visual consistency is still unmeasured at scene level**, and the sheet-prompt rule leak (§5) should be fixed first.

## 14. Stop verification

| Check | Result |
|---|---|
| Temporary authorization | **Disabled**: the gate was closed after the reference stage (arming returns 409), then stopped |
| Mock and outbound protection | Restored. The egress guard and `staging-env.sh` are unchanged. The gate is not part of the normal `up.sh` and `down.sh` |
| Staging | Stopped with `down.sh` (rc=0), **data kept**. Ports 3001, 4598, 4599, 25548, 24197: closed. 0 stack processes |
| User's dev workflow | `npm run dev` on :3000, HTTP 200 |
| Branch and tree | `pagewright-phase1a` @ `4963d68`; main `a76f4df` untouched; 0 stashes; everything still uncommitted |
| Env files | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`: unchanged |
| Child photo | disabled: no `PHOTO_HERO` in `.env.local`, and the default is false |
| Paid calls | exactly the 3 authorized image requests. No commit, push, merge, PR or deployment |
| Disk | 14 GB free |
| Not started | Phase 1E, Phase 2 |
| Staging data | the rehearsal (mock) Bible, session and pictures and the live ones stay in local staging only |

**New files:**
- `tests/staging/live-gate.mjs`, `tests/staging/live-benchmark.mts`
- `docs/pagewright-2/benchmark/live/*`: originals, prompts, ledger, results, metadata, state, sheets
- this report

## 15. Phase 1D.1 follow-up (identity isolation): addendum

The full report is in `phase-1d1-report.md`. This section only records what changed relative to the run above. The original evidence (§3, §5) is unchanged: the files are byte-identical and their mtimes predate 1D.1.

| | |
|---|---|
| Root cause (§5) | `identityLines()` in `composeBibleArt` sent the Bible's **unowned** `colorRules` and `continuity.rules` into every prompt, so Pip's scarf rule and "Pip is always smaller than Moss" reached Moss's and Wren's sheets. The old third view ("one lively expression") also invited Moss to lose his spectacles |
| Fix | `continuity.owned`: rules owned by stable entity ids, sent only when every owner is in the picture and labelled per owner. Legacy unowned rules keep their behaviour and are reported as ambiguous (editor issue and manifest `ambiguousRules`), never guessed. Identity lines: mandatory traits, angle-dependent visibility, the character's own left/right, exact counts, own clothing only. The sheet is front / own-left side / back, at one scale, neutral pose, plain white background. Prompt versions: pb-bible-2026.12.2 and pb-direction-2026.12.2 |
| Regression evidence | Reproduced before the fix: `benchmark/phase-1d1/regression-before-fix.txt` (2 FAIL). After: `tests/unit/rule-scoping.test.mts`, 47 PASS. Full unit suite 47/47 files, SQL, E2E visual-bible and art-direction, tsc, eslint and i18n all pass. The 1C fingerprint is unchanged |
| Prompts | Originals: `benchmark/live/prompts/R1–R3`. Updated, with manifests and diffs: `benchmark/phase-1d1/prompts/`. The prompts sent live (`benchmark/phase-1d1/live/prompts/R1b, R2b`) are byte-identical to the inspected ones, as are those from the free mock rehearsal |
| Images | `benchmark/phase-1d1/live/originals/R1b-sheet-pip.png` (sha f167d4a73a8e3e28) and `R2b-sheet-moss.png` (sha e2ea5f9669ddcf9a). Both were **measured at 1248×832 PNG**. Comparison: `benchmark/phase-1d1/comparison-contact-sheet.png` |
| Paid requests | **2** (authorized: exactly 2), `gemini-2.5-flash-image`, both HTTP 200, 1 provider request each. 0 failed, retried or refused. Gate caps: 2 calls / $0.12 |
| Estimated cost | **$0.077953** ($0.038994 + $0.038959; tokens in 979 / 864, out 1,290 each) |
| Cumulative live spend | **$0.194673** ($0.116720 + $0.077953), an estimate. Billing is unconfirmed and no provider cap exists |
| Visual result (by eye, **not approved**) | Moss R2b: no scarf, the same spectacles in front and side views, raincoat and satchel ✓. Pip R1b: identity, scarf and layout ✓, but **still no ear notch**, and the neck wrap has more than three stripes ✗ |
| Limitations | One sample each; no reference images; visual check by eye only; Pip's canon wording for the notch and stripes is loose; Wren not redrawn; staging integration suite not re-run |
| Not done | The remaining 14 benchmark requests; Wren; scenes; finals; Phase 1E |

### Stop verification (1D.1)

| Check | Result |
|---|---|
| Gate | Closed after 2 calls, then stopped. 0 gate or mock processes |
| Staging | `down.sh`, data kept. Ports 3001, 4598, 4599, 25548, 24197 closed. 0 stack processes |
| Dev workflow | `npm run dev` on :3000, HTTP 200 |
| Git | `pagewright-phase1a` @ `4963d68`, main `a76f4df`, 0 stashes, no commit |
| Env | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`, unchanged. No `PHOTO_HERO` |

## 16. Phase 1D.2: targeted Pro correction of Pip (addendum)

Owner decisions after the 1D.1 review:
- Moss R2b is **approved** for the benchmark, with a minor concern: the rear-view satchel strap is missing.
- Wren R3 is **approved**.
- Pip R1b is approved as the **source design only**, not as the canonical reference.

The decisions are recorded in `benchmark/reference-approvals.json`.

### Code change (option B, approved): optional 2K for ledgered edits

The change is that `/api/edit-picture` accepts an explicit `size: "2K"`:
- It is validated server-side (`editSize` in src/lib/editJob.ts) before any credit or provider call.
- It is accepted only with a jobKey **and** `quality: "print"`.
- Any other value is refused with 400: `"4K"`, `"1K"`, `"2k"`, numbers, null or objects. So is a size without a jobKey, and a size on a draft (Flash) edit.

When the field is absent, everything works exactly as before:
- the default size (4K for color, 2K for line art);
- the same prompt;
- the same request fingerprint. A test pins the old hash formula.

The asked size is part of the idempotency fingerprint. Reusing the same jobKey with a different size gets 412 before the provider is called or anything is charged. A replay with the same size is free.

Auth, credits, refunds, storage privacy and ownership are unchanged. There are no UI changes and no preset changes.

`editKeepLines` (the Bible guard for edits) now also carries **owned rules** whose owners are all in the picture, which makes it consistent with 1D.1. A Bible without owned rules produces identical output.

### Bible v3: refinement of Pip only

Only Pip's `face`, `clothing` and `fixed` fields and the `pip-scarf` owned rule changed. The new wording is:
- a small V-shaped notch at the tip of the **anatomical left** ear;
- a solid teal neck wrap with no stripes;
- exactly three cream bands on the hanging end.

v2 is kept unchanged (`liveBible()`); v3 is `liveBibleV3()` (fp `44b86d81574d574b`). Moss's and Wren's sheet prompts are byte-identical under v2 and v3 (tested).

### Validation before the paid call (all passed)

| Check | Result |
|---|---|
| `tests/unit/pip-v3-refinement.test.mts` (rule scoping, v3 isolation, edit prompt) | 19/19 |
| `tests/unit/edit-route-integration.test.mts` (resolution validation, fingerprint, 412 conflict, credits; PGlite + RLS) | 30/30 (10 new) |
| `tests/unit/live-gate.test.mts` (gate refuses a 4K payload in a 2K slot, or the wrong number of input pictures, and then closes) | 9/9 |
| Full unit suite / SQL / i18n / tsc / eslint | 49/49 files / ✓ / ✓ / ✓ / ✓ |
| E2E: visual-bible, art-direction, pro-books | 3/3 |
| **Staging integration suites omitted in 1D.1** (local mock providers) | bible 47/47 · direction 54/54 · routes 54/54 |
| Free dry run (`tests/staging/live-benchmark-pipfix-dryrun.mts` → `benchmark/phase-1d2/dry-run/`) | prompt, manifest, cost bound |
| Mock rehearsal through the gate (scratch Bible v2 → v3) | outbound `gemini-3-pro-image`, `imageConfig {3:2, 2K}`, 1 input picture with byte-identical source bytes; prompt byte-identical to the dry run |

### The paid request

| | |
|---|---|
| Authorization | exactly 1 Google Pro image edit, Pip only, ≤ $0.20 |
| Gate | slot armed for `gemini-3-pro-image` with `imageSize: 2K` and exactly 1 input picture; cap 1 call, $0.20; reservation $0.17 |
| Conservative bound | 1,120 image tokens × $120/M = $0.1344, plus ≤ 2,060 input tokens × $2/M, plus ≤ 2,000 thinking tokens × $12/M = **$0.1625**. Prices verified 2026-12-19 (Vertex: 1K/2K $0.134, 4K $0.24, 560 tokens per input image) |
| Route | `POST /api/edit-picture`, jobKey `lbmxthbrpbp:edit:pip:0`, `imageAsset` = R1b (sha f167d4a73a8e3e28), `quality: print`, `size: 2K`, `ratio 3:2`, guard = Bible v3, cast [pip] |
| Outbound payload (ledger) | `gemini-3-pro-image`, `imageConfig {aspectRatio 3:2, imageSize 2K}`, 1 input picture with sha f167d4a73a8e3e28 (R1b, unchanged bytes); prompt byte-identical to `phase-1d2/dry-run/prompt.txt` |
| Result | HTTP 200, 1 provider request, 25.8 s, finish STOP, 0 refusals, 0 retries, no fallback. The gate was closed afterwards |
| Usage | input 994 tokens (text 434 + image 560), output 1,120 image tokens, 320 thinking tokens |
| Estimated cost | **$0.140228**. Cumulative live benchmark spend: **$0.334901** ($0.116720 + $0.077953 + $0.140228), an estimate. Billing is unconfirmed and no provider cap exists |
| Delivered | `phase-1d2/live/originals/R1c-edit-pip.png`, **measured 2528×1696 PNG**, sha 3597e44c43040dce, meta `requestedSize 2K`, `deliveredSize 2K`; stored as a content-addressed asset (not private) |

### Review (by eye, not approval)

`benchmark/phase-1d2/pip-comparison-contact-sheet.png` shows R1, R1b, R1c, a pixel-difference map R1b → R1c and full-resolution details. This is **not** a controlled Flash-versus-Pro comparison: R1c is a reference-guided edit with a different prompt.

| Criterion | R1c |
|---|---|
| Identity preservation | ✓ face, eye shape and colour, proportions, fur colours and markings, white muzzle and chest, tail, watercolor rendering and the three-view layout are kept. Pixel difference vs R1b (scaled): mean 6.2/255; 3.5% of pixels differ by more than 40 |
| Left-ear notch | ✓ a clear V-notch on Pip's **own left** ear in all three views: front (viewer's right), side (the near ear) and back (viewer's left). The right ear stays whole, so the notch is not mirrored |
| Neck wrap | ✓ solid teal in all three views |
| Hanging-end bands | ✗ **2** cream bands (front and back); the canon says exactly 3. R1b had 3 |
| Unintended changes | ✗ the scarf-end **fringe was removed** (front and back). The aspect ratio is 1.4906:1 instead of 1.5:1. Faint outline shifts appear elsewhere |

**Status: R1c is NOT approved and awaits human review.** No further request was made. The remaining 14 benchmark requests and Phase 1E have not started.

### Stop verification (1D.2)

| Check | Result |
|---|---|
| Gate and mock | Closed and stopped: 0 processes |
| Staging | `down.sh`, data kept. Ports 3001, 4598, 4599, 25548 and 24197 are closed. 0 stack processes |
| Dev workflow | `npm run dev` on :3000, HTTP 200 |
| Git | `pagewright-phase1a` @ `4963d68`, main `a76f4df`, 0 stashes, no commit |
| Env | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`, unchanged; no `PHOTO_HERO` |
| Evidence | R1, R2, R3, R1b and R2b are byte-identical; the files in `live/` and `phase-1d1/live/` were not modified |

## 17. Final references and the continued benchmark (addendum)

> **Status: STOPPED EARLY (systemic provider failure), awaiting the owner's decision.**
>
> - 9 of the 14 newly authorized requests were attempted: 7 images, then 2 consecutive Google **429 "Resource exhausted"** errors.
> - The remaining 5 planned requests were not attempted.
> - The benchmark **cannot be completed within 14 attempts without retrying** L4 and N5, which the authorization forbids. Nothing was retried or regenerated.

### 17.1 Final reference decisions (owner, 2026-12-19)

| Character | Canonical reference | Status |
|---|---|---|
| Pip | `phase-1d2/live/originals/R1c-edit-pip.png` (sha 3597e44c43040dce, 2528×1696) | **approved** under Bible v4 (design refinement) |
| Moss | `phase-1d1/live/originals/R2b-sheet-moss.png` (sha e2ea5f9669ddcf9a, 1248×832) | **approved**, with a minor concern: the rear-view satchel strap is missing |
| Wren | `live/originals/R3-sheet-wren.png` (sha a9670bb99affb6e6, 1248×832) | **approved** |

**Pip's design refinement: Bible v4** (fp `f025e27443f7c059`):
- The scarf is a solid teal neck wrap with **exactly two cream bands** on the hanging end and **no fringe**.
- The face, proportions, fur, white markings, tail, the V-notch on the anatomical left ear and the watercolor style are unchanged.

This is an **artistic design revision adopted by the owner**. It does not mean R1c passed v3's three-band specification: it failed it, with 2 bands and the fringe lost (§16). v3 and all earlier evidence are kept. Moss, Wren and everything else are byte-identical to v3, which is tested in `tests/unit/pip-v4-final-identity.test.mts` (21/21).

The legacy arm's cast words for Pip (`LOOKS_V4`) follow v4 too, so both arms describe the same approved design. The original `LOOKS` is kept.

All decisions are recorded in `benchmark/reference-approvals.json`.

### 17.2 Validation before any paid call

| Check | Result |
|---|---|
| Reference assets | Downloaded from staging storage. Each one is content-addressed (sha = filename) and, live, equal to the approved sha in the manifest. The run refuses anything else. The first live attempt **stopped here, before any call**, because the manifest still listed R1c as pending. After the owner's decision was recorded, the run proceeded |
| Bible / storyboard | Bible v4 approved. The storyboard was re-approved against v4 as v2 (fp `fbf2ea443e548ddc`). Its **scenes are identical to the original storyboard v1** |
| Execution manifest | `final/live/execution-manifest.json`: per call the model, kind, arm, ratio, size, quality, number of input pictures, references, Bible and storyboard versions, and upper $ |
| Budget | Upper bound **$1.140** for 14 calls (12 Flash × $0.045, 2 Pro 4K × $0.30), within the new cap of $1.50. Earlier live spend was $0.3349, giving a total upper bound of $1.475 against the $3 cap. Prices verified 2026-12-19 |
| Gate | Caps 14 calls / $1.50. Each slot was armed for its model and its **exact number of input pictures**. Finals were also armed for `imageSize 4K` |
| Free rehearsal, all 14 calls (mock, scratch Bible v3 → v4) | 14/14 passed, 0 refusals. `tests/staging/live-benchmark-verify.mts` found **no issue**: model, ratio and size; inputs equal plan; references are exactly the cast's approved sheets (plus the draft for finals); Bible v4 / storyboard v2 on the new arm and none on legacy; Pip's rules present only when Pip is in the picture; no superseded three-band wording |
| Suites | unit (50 files), tsc and eslint all pass |

Reference handling in the production pipeline: a sheet over 1.5 MB is re-encoded as JPEG (q88) to fit 1024 px, **proportionally** (`fit: inside`), without cropping or stretching. This applies to R1c and R2b. R3 is sent unchanged.

### 17.3 What ran

| Call | Result | Measured | Inputs | Estimated $ |
|---|---|---|---|---|
| N1 directed | 200 | 1024×1024 | 1 | 0.039642 |
| L1 legacy | 200 | 1024×1024 | 1 | 0.039386 |
| N2 directed | 200 | 1024×1024 | 1 | 0.039617 |
| L2 legacy | 200 | 1024×1024 | 1 | 0.039386 |
| N3 directed | 200 | 1024×1024 | 2 | 0.039289 |
| L3 legacy | 200 | 1024×1024 | 2 | 0.039014 |
| N4 directed | 200 | 1344×768 (16:9 spread) | 1 | 0.039626 |
| L4 legacy | **Google 429** in 348 ms: "Resource exhausted. Please try again later." No image | — | 1 | — (no usage reported) |
| N5 directed | **Google 429** in 357 ms, same message | — | 1 | — |
| L5, N6, L6, F2, F6 | not attempted: the runner stops at a second failure, treated as systemic | — | — | — |

- **Model** of every call: `gemini-2.5-flash-image` (Vertex, global).
- **Attempts:** 9, all counted. The gate projected $0.405.
- **Estimated cost:** **$0.275960**. A 429 reports no usage and is normally not billed, but this is not confirmed.
- **Cumulative live benchmark spend:** **$0.610861** ($0.116720 + $0.077953 + $0.140228 + $0.275960). This is an estimate: billing is unconfirmed and no provider cap exists.
- **Provider retries:** after each 429 the SDK tried once more about 4 s later. The gate refused both attempts (no armed slot; ledger `refused: 2`), so the app reported HTTP 403.

**Live prompts equal the rehearsal's byte for byte** for all 7 images. The verifier passed every check for the 7 successful calls; its only findings concern the two 429s (no image, no meta).

Likely cause: the per-minute capacity or quota for `gemini-2.5-flash-image` on project `coloring-app-images`. Seven requests ran at about 8.5 s intervals before the first 429. This is an inference: the response gives no quota name.

Files are in `final/live/`: originals, prompts, ledger, results, metadata.json, state-final.json and execution-manifest.json.

### 17.4 Contact sheets (`final/sheets/`)

`story-new-workflow.png` · `matched-legacy-vs-new.png` · `character-consistency.png` · `environment-consistency.png` · `object-consistency-lantern.png` · `text-safe-overlays.png`. Missing pictures are shown as labelled empty tiles. All are scaled previews; the originals are unchanged.

### 17.5 Findings (7 images; no statistical claim)

**Objective (measured):**
- All 7 are 1024×1024 or 1344×768, as asked for each ratio.
- Inputs equal plan; references are exactly the approved sheets.
- New arm: Bible v4 and storyboard v2. Legacy arm: neither.
- No text was found in any image (by eye).

**By eye, per picture:**

| | Pip notch (own left ear) | Scarf (v4: solid wrap, 2 bands, no fringe) | Moss | Environment / object | Composition and text zone |
|---|---|---|---|---|---|
| N1 | ✗ none (ear visible but small) | ✓ | — | Cottage as a tree-trunk house with thatch, round green door, stone chimney; plain mailbox | Wide, high establishing shot ✓. Text zone (top) partly busy with canopy ✗ |
| L1 | ✗ | ✓ | — | Round green door in a hedge bank: a different "cottage" | Medium shot. Top fairly calm ✓ |
| N2 | ✗ **misplaced**: a small yellow "V" mark drawn inside the **right** ear (viewer's left) | wrap ✓, 2 bands ✓, **fringe ✗** | — | Brass globe lantern, **lit** (Bible: dark and cold on this page ✗) | Close portrait, strong emotion ✓. Text zone (bottom) covered by body and lantern ✗ |
| L2 | ✗ | ✓ | — | Black iron lantern, lit ✗ | Medium-full shot. Bottom covered ✗ |
| N3 | n/a: Pip faces right, so the left ear is hidden | 2 bands ✓, **fringe ✗** | Spectacles ✓, raincoat ✓, **satchel missing ✗**, larger than Pip ✓ | Thatched cottage, round green door, stone chimney, **acorn mailbox** ✓; shares several cues with N1 but a different building shape | Medium, interaction ✓. Top calm ✓ |
| L3 | ✗ (front view, left ear plain) | neck wrap with faint stripes; **about 4 bands ✗** | Spectacles ✓, raincoat ✓, **satchel missing ✗**; **Pip taller than Moss ✗** | Stone arch with roses: no shared identity with L1 | Medium hug. Top calm ✓ |
| N4 | ✗ none on the near (left) ear | ✓ | — | Creek ✓. Brass lantern like N2's, lit ✓ (page 4 on) | Dynamic spread ✓. Left third free of the subject ✓, but **the lantern sits on the fold ✗** |

**Comparison: new vs legacy (scenes 1–3; one sample each, indicative only):**
- The new workflow gave **more shot variety**: establishing, close portrait, interaction, spread.
- It gave **more recurring world cues**: thatch, green round door, stone chimney, mailbox; the same brass lantern in N2 and N4.
- It kept **relative size**: Moss is larger in N3; L3 makes Pip taller.
- Legacy pictures are also attractive but drift more in place identity (L1 vs L3).

**Shared failures in both arms:**
- the notch, which never correctly appears;
- Moss's satchel;
- the state of the lantern on page 2.

**Text zones:** respected in 3 of 7 pictures, partly in 2, and not in 2.

**Not measured:**
- Fast vs Professional (no final drawn);
- Wren in a scene;
- scenes 5 and 6;
- the new/legacy comparison of scene 4.

### 17.6 Priorities for Phase 1E (recommendations, NOT implemented)

1. **Provider capacity handling before any long run:**
   - pace calls against the project's real per-minute quota (or request a higher quota);
   - treat 429 as "pause", not as a failure that consumes an attempt;
   - keep the gate's single-attempt rule.
2. **Small identity marks** (the ear notch) are not carried through by Flash, even with a correct reference and an explicit rule. Options:
   - a dedicated notch close-up reference;
   - a Pro pass for pages where the mark faces the viewer;
   - an automated check that flags the mark as missing or on the wrong side.
3. **Object state per page** (the lantern dark on page 2) was ignored by both arms. The state should be stated more strongly in the page prompt and checked.
4. **Accessory carry-over:** Moss's satchel was missing in both arms; the reference's back view also lacks the strap.
5. **Text-zone compliance** is only partial: a post-check of luminance and edge density in the text zone, and the spread fold, before approval.
6. **Place identity:** Bramble Cottage still varies in shape. A location reference picture for recurring places would help, alongside the character sheets.

### 17.7 Stop verification

| Check | Result |
|---|---|
| Gate and mock | Gate closed, then stopped: 0 processes |
| Staging | `down.sh`, data kept. Ports 3001, 4598, 4599, 25548 and 24197 are closed. 0 stack processes |
| Dev workflow | `npm run dev` on :3000, HTTP 200 |
| Git | `pagewright-phase1a` @ `4963d68`, main `a76f4df`, 0 stashes, no commit |
| Env | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`, unchanged; no `PHOTO_HERO` |
| Evidence | R1, R2, R3, R1b, R2b and R1c are byte-identical. `final/` holds 22 MB; 13 GB free |
| Not started | Phase 1E, Phase 2 |

## 18. Controlled resume (addendum, 2026-12-19)

The owner approved option B: exactly 7 requests (L4, N5, L5, N6, L6, F2, F6), with L4 and N5 each getting **one** new attempt after their 429s. The limits were: at most $0.825 extra, $3 cumulative, sequential calls, ≥60 s after each completed request (longer if Retry-After asks), no SDK retry or fallback, the same models, region, Bible v4, references R1c/R2b/R3, storyboard v2 and prompt manifests, and a stop at the first new 429. Nothing that already succeeded was redrawn.

### 18.1 Changes, all inside the benchmark harness (no production code)

- **`tests/staging/live-gate.mjs`:** `PW_GATE_CLOSE_ON_429=1` closes the gate on the first provider 429, records `retryAfter` in the ledger and shows `lastRetryAfter`/`closeOn429` in its state. Unit test `live-gate.test.mts` covers it with a fake upstream (11/11).
- **`tests/staging/live-benchmark.mts`**, new phase `resume`:
  - It checks the checkpoint: every unauthorized call already succeeded; L4/N5 each have exactly one failed earlier attempt; the other five have none.
  - It re-verifies the reference shas against `reference-approvals.json`.
  - Budget check: earlier failed attempts are counted at their upper bound across all ledgers.
  - Pacing is ≥60 s when the upstream is Google, and it refuses to start unless the gate has close-on-429.
  - It uses the same request bodies and job keys as the `final` phase. Results go to `final/resume/` only.
- **`tests/staging/live-benchmark-verify.mts`:** an optional plan folder, so it can read the resume's own state.
- **Free mock rehearsal** on scratch copies: 7/7, and the verifier passed all checks.

### 18.2 Cost estimate verified before the run

| Item | Value |
|---|---|
| Remaining upper bound | 5 × Flash $0.045 + 2 × Pro 4K $0.30 = **$0.825** (cap $0.825) |
| Earlier Google image attempts, counted | 13 successful at estimated cost ($0.610859) + 2 × 429 at upper bound ($0.09) = $0.700859 |
| Worst-case cumulative | **$1.526** (cap $3) |

### 18.3 What ran (in order, 60 s apart)

| # | Call | Kind | Result | Measured | Inputs | Provider ms | Estimated $ |
|---|---|---|---|---|---|---|---|
| 1 | L4 legacy | **replacement attempt** | 200 | 1344×768 | 1 | 8 899 | 0.039390 |
| 2 | N5 directed | **replacement attempt** | 200 | 1024×1024 | 1 | 9 076 | 0.039638 |
| 3 | L5 legacy | first attempt | 200 | 1024×1024 | 1 | 9 563 | 0.039386 |
| 4 | N6 directed | first attempt | 200 | 1024×1024 | 3 | 8 898 | 0.039400 |
| 5 | L6 legacy | first attempt | 200 | 1024×1024 | 3 | 13 546 | 0.039095 |
| 6 | F2 final (Pro 4K over N2) | first attempt | 200 | **4096×4096** | 2 | ~53 000 | 0.247370 |
| 7 | F6 final (Pro 4K over N6) | first attempt | **Google 504 "Deadline expired before operation could complete."** after 183 s; no image | — | 4 | 183 208 | — (counted at $0.30 upper) |

- **No new 429:** `lastRetryAfter` stayed null and the gate never closed on a 429.
- **F6 was a 504 (timeout), not a 429.** Following the "one attempt" rule it was **not retried**, and the runner stopped. It was the last authorized request anyway.
- The F6 request was correct as sent: 4 inputs (Pip R1c, Moss R2b, Wren R3 and the N6 draft `85b2d34c…`), `imageSize` 4K, ratio 1:1, the same prompt as the rehearsal.
- **Verifier:** all checks pass for the 6 successful calls. Its findings are only F6's missing image and metadata.
- **Prompts:** byte-identical to the first attempts for L4/N5 (`final/live/prompts/`) and to the mock rehearsal for the other five.
- The gate's projection was $0.825, and its estimate for the 6 images is **$0.444279**.
- **Billing for the 504 is unknown.** A timed-out Pro request may or may not be charged, so it is counted at its upper bound.

Files are in `final/resume/`: originals (6), prompts (7), ledger.jsonl, results.jsonl, state-resume.json and metadata.json. Image shas: L4 `7d38dc0307159aec`, N5 `2426bb1515d9c4fa`, L5 `12f389fe903d666b`, N6 `85b2d34c91cb76a6`, L6 `a6c50816b772d43c`, F2 `ac336d9286abfa3a`.

### 18.4 Full accounting, the whole live benchmark (Google image calls only)

| Group | Attempts | Successful | Failed | Estimated $ (successful) | Failed counted at upper bound |
|---|---|---|---|---|---|
| Reference generation/editing: R1, R2, R3 (Flash), R1b, R2b (Flash), R1c (Pro 2K edit, 2528×1696) | 6 | 6 | 0 | 0.334899 | — |
| Original 14 planned scene/final requests, first attempts | 14 (9 in `final/live`, 5 in `final/resume`) | 11 | 3 (L4 429, N5 429, F6 504) | 0.275960 + 0.365251 = 0.641211 | 0.045 + 0.045 + 0.30 = 0.39 |
| Replacement attempts (L4, N5) | 2 | 2 | 0 | 0.079028 | — |
| **All** | **22** | **19** | **3** | **1.055138** | **0.39** |

- **Estimated cumulative spend:** about **$1.055** (≈ $1.445 if all three failed attempts were billed at their upper bound), within $3.
- **The 14 planned pictures:** **13 delivered, 1 missing (F6)**. Scenes 1–6 are complete in both arms. Of the finals, F2 exists and F6 does not.
- **The SDK's automatic retries** after the two earlier 429s were refused by the gate before they were sent (ledger `refused: 2`). They are not provider attempts.
- **Measured sizes:** Flash 1:1 is 1024×1024, Flash 16:9 is 1344×768, Pro 4K 1:1 is 4096×4096, and the R1c Pro 2K edit is 2528×1696. All match the request.

### 18.5 Contact sheets (`final/resume/sheets/`; the earlier `final/sheets/` are kept unchanged)

`story-new-workflow.png` · `matched-legacy-vs-new.png` · `character-consistency.png` · `environment-consistency.png` · `object-consistency-lantern.png` · `text-safe-overlays.png` (all 6 scenes) · **`pro-finals-fast-vs-professional.png`** (N2 vs F2; F6 shown as a failed tile). These are scaled previews; the originals are unchanged.

### 18.6 Findings for the new pictures (by eye; one sample each; no statistical claim)

| | Pip notch | Scarf (v4) | Moss / Wren | Environment / object | Composition / text zone |
|---|---|---|---|---|---|
| L4 | ✗ | 2 bands ✓ | — | **Drawn as a photo of an open book** (mock-up on a blue ground, blank left page) instead of an illustration ✗ | Not usable as a spread; the fold is a real book gutter |
| N5 | ✗ | 2 bands, **slight fringe ✗** | — | Buttercup meadow at dusk ✓, brass lantern lit ✓, same lantern as N2/N4 ✓. Fireflies drawn as golden blossoms (acceptable but stylised) | Hero shot, raised lantern ✓. The firefly trail runs into the top text zone ✗ (partial). Pip is taller and slimmer than the sheet ✗ |
| L5 | ✗ | ✓ | — | Meadow ✓, lit lantern (black iron, like L2) | Wide ✓. Top zone calm ✓ |
| N6 | ✗ (eyes closed, small) | ✓ | Moss: spectacles, raincoat, **satchel ✓** (first time). **Wren present but tiny** (perched on Moss's cup hand) ~ | Cottage interior: green round door, stone hearth, acorn lamp, window with stars ✓. **Brass lantern lit on the table ✓** | Warm closing ✓. Top zone holds the arch beams: partly busy ~ |
| L6 | ✗ | ✓ | Moss satchel ✓. **Wren drawn twice** (on Moss's head and on a shelf) ✗ | **Lantern replaced by a glass jar of lights ✗**; branch arch, round window | Gentle ✓. Top zone mostly calm ✓ |
| F2 (Pro 4K over N2) | **A V mark on the viewer's-left ear, which is Pip's right ear: wrong side ✗**, as in N2 | 2 bands per end ✓, solid wrap ✓, **fringe ✗** (kept from N2) | — | **The lantern is now dark and unlit ✓**: the Bible state for page 2, which N2 had wrong | Same composition as N2 ✓. Much finer watercolour texture, cleaner edges, richer sky. The bottom text zone is still covered ✗ |

**Fast vs Professional (one pair, N2 → F2):**
- Pro kept the composition and character.
- It raised rendering quality visibly.
- It **corrected one Bible rule** (lantern state).
- It **kept two errors** from the draft: fringe, and the notch on the wrong side.

A Pro repaint is therefore a quality pass, not a reliable correction pass. F6 (three characters) is unmeasured.

**Across all 6 scenes:**
- **The new workflow** carried the brass lantern through scenes 2, 4, 5 and 6, and the cottage cues through 1, 3 and 6.
- **Legacy** lost the lantern in scene 6 and the book format in scene 4.
- **The notch is never correct** in any of the 13 Flash pictures or in F2. *(Denominator corrected in §19.3: 12 Flash scene pictures + F2, of which 12 show the ear.)*
- **Wren's only scene** shows her too small (new) or duplicated (legacy).

### 18.7 Phase 1E recommendations (recorded, NOT implemented)

1. **Rate-limit-aware scheduling.**
   - Production should have a per-model token bucket sized to the project's real Vertex quota, shared by all jobs.
   - It should honour Retry-After, treat 429 as "defer", not as a failed attempt, and track the Flash and Pro pools separately.
   - Long Pro 4K calls (50–180 s) need their own concurrency limit and a client deadline above the provider's.
2. **Controlled job recovery.**
   - A job that fails with 429 or 504 should be resumable under the same job key and budget, without new charges for work that is already done.
   - A failed slot should only be retried after explicit approval, recorded in the job's ledger: the pattern this resume used by hand.
   - Also needed: an idempotent re-attempt counter and a "billing unknown" state for timeouts.
3. **Character identity verification.**
   - After each picture, an automated check compares it against the approved sheet: species, palette, proportions (N5's Pip drifted taller) and relative size (L3).
   - It should flag pictures for review rather than accept them silently.
4. **Small-feature consistency** (ear notch, scarf bands and fringe).
   - Options: dedicated close-up references, a feature-specific check (presence, side, count), and targeted Pro edits of only that region when the check fails.
   - Do not rely on a full Pro repaint: F2 kept both errors.
5. **Recurring object verification** (the lantern).
   - Track the object's identity and its per-page state (dark on page 2, lit from page 4) and check both.
   - F2 shows Pro can get the state right; L6 shows legacy can lose the object entirely.
6. **Text-safe zone verification.**
   - Post-check the storyboard's zone: edge density and luminance variance, compared with the zone mask.
   - Return the picture for re-composition before approval. Today the zone is respected in under half the pictures.
7. **Double-page gutter protection.**
   - Check the fold band of spreads for faces, key objects and text (the lantern sat on the fold in N4).
   - Reject "book mock-up" renderings (L4).
   - Consider asking for the spread as two halves composed with a gutter margin.
8. **Human approval and corrective workflows.**
   - Add a per-page review step with "approve / targeted fix / redraw" and a written reason.
   - Targeted fixes go through the ledgered 2K/4K edit with a hard per-page cap, and every decision is recorded the way `reference-approvals.json` records the reference decisions.
9. **Coloring-book quality validation.**
   - For colouring output: closed line regions, line weight in range, no grey fills or tiny regions, no text, and a print-resolution check.
   - These are separate from the picture-book checks.

### 18.8 Stop verification

| Check | Result |
|---|---|
| Gate | Closed by the runner, then stopped. Next on 3001 stopped. No mock in google mode |
| Staging | `down.sh`, data kept. Ports 3001, 4598, 4599, 25548 and 24197 are closed. 0 stack processes |
| Dev workflow | `npm run dev` on :3000, HTTP 200 |
| Git | `pagewright-phase1a` @ `4963d68`, main `a76f4df`, 0 stashes, no commit, push, merge or PR |
| Env | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`, unchanged; no `PHOTO_HERO` (the child-photo feature stays off) |
| Evidence | R1, R2, R3, R1b, R2b, R1c and the 7 earlier `final/live` images are byte-identical. `final/` holds 71 MB; 13 GB free |
| Not started | Phase 1E, Phase 2. **Awaiting human visual review.** |

## 19. Benchmark closure (Phase 1E.1, 2026-12-19)

The owner accepted the live benchmark as sufficient evidence for continued development and **closed** it with the limitations below. **F6 stays failed and is not retried.** No image, reference, prompt, manifest or log has been changed or regenerated. Every file under `benchmark/` is preserved as it was.

### 19.1 Final counts

| | Count | Notes |
|---|---|---|
| Provider attempts (Google image requests actually sent) | **22** | 6 reference calls + 9 in `final/live` + 7 in `final/resume`. The two app-level retries after the first 429s were refused by the gate before sending, so they are not provider attempts |
| Images generated | **19** | 6 references (R1, R2, R3, R1b, R2b, R1c) + 13 scene/final images |
| Planned scene/final images delivered | **13 of 14** | 12 scene pictures (6 scenes × 2 arms) + F2. **F6 missing** |
| Complete six-scene sequences | **2** | Legacy (L1–L6) and new workflow (N1–N6) |
| Failed attempts | **3** | L4 and N5: Google 429, first attempt. F6: no picture after about 180 s |
| Estimated spend (successful calls) | **≈ $1.055** | From token usage at verified list prices; billing is not confirmed by the provider |
| Conservative allowance for failed attempts | **+ $0.39** | Each failed attempt counted at its upper bound ($0.045 + $0.045 + $0.30), giving **≈ $1.445** at most |

### 19.2 F6: provider 504 versus application 502 (from the logs)

- **The application** (`results.jsonl`) answered **HTTP 502** after **180.3 s** with "Google (gemini-3-pro-image) failed: the request failed."
  - The message carries no HTTP status, so the app's call ended on its own **180 s Pro 4K client deadline** (`PRINT_4K_TIMEOUT_MS`), not on a status from Google.
  - The 502 is the route's generic "provider failed" answer.
- **The gate**, the loopback proxy between the app and Google (`ledger.jsonl`), kept the upstream request open. It received **Google's own HTTP 504** "Deadline expired before operation could complete." at **183.2 s**.
- So the provider did time out, and the app stopped waiting about 3 s earlier. Neither received a picture.
- Whether Google billed any of the work is **unknown**, which is why it is counted at its upper bound.
- Phase 1E.1 now records this class of failure as **"outcome unknown"**. It is never retried or redrawn by another provider without the user's explicit authorization (§19.5).

### 19.3 Visual evaluation: reconciled denominators

Only images that exist were evaluated. F6 is **not evaluated**: it has no image.

- **Evaluator:** one, the assistant, by eye. Not blind and not independent.
- **Samples:** one per cell.
- **Statistics:** these are observations, not statistics.

| Finding | Images in scope | Not evaluable | Evaluated | Result |
|---|---|---|---|---|
| Pip's V-notch on his own left ear | 13 (12 scenes + F2; Pip is in all 6 scenes) | 1: N3 (Pip faces right; the ear is hidden) | 12 | **0 of 12 correct.** N2 and F2 show a mark on the **wrong** ear |
| Scarf per Bible v4 (2 bands, no fringe, solid wrap) | 13 | — | 13 | Fringe in N2, N3, N5 and F2; about 4 bands in L3 |
| Moss's satchel | 4 (scenes 3 and 6, both arms) | — | 4 | **2 of 4.** Missing in N3 and L3; present in N6 and L6 |
| Wren (scene 6 only) | 2 | — | 2 | N6: present but very small. L6: **drawn twice** |
| Lantern state (dark on page 2; lit from page 4) | 9 (scenes 2, 4, 5, 6 × 2 arms + F2) | 1: L4 (a book mock-up, not an illustration of the scene) | 8 | Correct in **5 of 8**: N4, N5, N6, L5, F2. Wrong in N2 and L2 (lit on page 2). L6 replaced the lantern with a glass jar |
| Text zone kept calm | 13 | 1: L4 (mock-up) | 12 | **5 respected** (N3, L3, N4, L5, L6), **4 partly** (N1, L1, N5, N6), **3 not** (N2, L2, F2) |
| Spread gutter (scene 4 only) | 2 | 1: L4 (mock-up) | 1 | N4: the lantern sits on the fold |

**Correction to §18.6:** "the 13 Flash pictures" should read "the 12 Flash scene pictures". The original sentence is kept in place, marked as corrected.

### 19.4 Limitations (stated plainly)

1. **One sample** per scene, arm and model; **one evaluator**, by eye. No inter-rater agreement and no repeated runs. No claim of statistical significance or generalisation.
2. **Fast vs Professional is one pair** (N2 → F2). F6, the three-character Pro repaint, is missing.
3. **Costs are estimates** from token usage and list prices. Provider billing is not confirmed, and failed attempts may or may not be billed.
4. **Rate limits:**
   - Seven Flash requests about 8.5 s apart hit Google's 429.
   - One-minute pacing then ran clean for 7 requests.
   - This is a single observation on one project and region. **It does not establish a safe request interval.**
5. **Pip's reference:**
   - R1c is approved under **Bible v4**, an artistic revision: two cream bands and no fringe.
   - It did **not** pass v3's specification (three bands), which it failed.
   - The distinction is recorded in `reference-approvals.json` and §17.1, and is preserved.
6. **Scope:**
   - The images were evaluated for character, object, location and composition continuity only.
   - Print readiness, colour management and coloring-book quality were not part of the benchmark.
7. **The benchmark images are now QA fixtures for Phase 1E** (§13 of the 1E brief). They must not be presented as independent evidence of the accuracy of any check tuned on them.

### 19.5 What Phase 1E.1 changed in response (no paid calls)

See `phase-1e-plan.md` §3 and `phase-1e-report.md`:
- **Provider failure classes:** 429, provider 504 or timeout, 503, other 5xx, refusals, no image, network, cancellation and the app's own gateway are each classified, together with whether the provider may have done (and billed) the work.
- **No silent paid retries:**
  - Only a 429, which is a refusal before any work, is tried again automatically, and only within the request's time budget.
  - An unknown outcome is never retried and never falls back to another provider.
  - The job ledger requires the user's explicit "draw again (may be billed twice)".
- **Pacing:**
  - A per-model process-local pacer, with a cool-down that honours Retry-After or backs off exponentially.
  - A **durable per-user limit** on pictures in flight, read from the shared ledger.
  - A project-wide scheduler is proposed, not built.
- **Credits:** the internal credit refund is reported separately from provider billing, which is never claimed to be reversed. A 429 is never shown as "out of credits".
