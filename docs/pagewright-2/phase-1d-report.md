# Pagewright 2.0 — Phase 1D report: Art Director engine

Branch `pagewright-phase1a`. Nothing committed, pushed, merged or deployed. **Zero paid AI calls**: every provider is mocked locally.

> Status: **complete, awaiting approval.** Phase 1E, Phase 2 and the live benchmark were **not** started.

## Executive summary

- **What was built:** an Art Director layer between the Visual Bible (1C) and picture generation.
  - Each story page gets a versioned, structured direction: purpose, scene kind, cast with pose and expression, place, objects, time and weather, camera, composition, focal point, three planes, lighting, depth and restrictions.
  - Page geometry: ratio, orientation, safe area, text zone, subject zone and the fold.
  - Deterministic continuity checks.
  - An immutable approval flow (sql/20).
- **How it is used:**
  - The studio gains an optional *Storyboard* view. Proposing is free and deterministic; AI suggestions happen only on an explicit press.
  - An approved storyboard version drives the picture prompt: new sections 6 and 7 of the hierarchy.
  - The server reads the approved version itself and refuses stale pages (422) before any call or charge.
- **What did not change:**
  - Books with no Bible or no storyboard: requests, keys and prompts are byte-identical to before.
  - The 1C benchmark digest.
  - The ledger, credits, idempotency, rate limits and privacy rules.
- **Edit with Words:** keeps the approved identities through a server-checked guard. A conflicting instruction is warned about before anything is sent.
- **Validation:** zero paid calls. Every count below is an actual result.

| Check | Result |
|---|---|
| Unit | 46/46 files, 1080 PASS, 0 FAIL; egress guard in 135 processes, 0 blocked |
| SQL static | **182 PASS**, 0 FAIL |
| Staging integration | direction 54, bible 47, routes 54, api 85 = **240 PASS** |
| E2E | 58/58 files, **774 PASS, 0 FAIL**, paid-API guard on |
| tsc · eslint · i18n · build | clean · 0 errors (2 pre-existing warnings) · 0 missing · rc=0, 38/38 pages |

- Migration 20 is applied **only** to native local staging.
- **Nothing committed, pushed, merged or deployed.**

## Checkpoint 1D.1 — architecture and data model — DONE

**Pre-flight and plan:** `docs/pagewright-2/phase-1d-plan.md`.
- Covers the TTS mocks, the 1C privacy rule, reuse, the data model, the migration rationale and the route contract.
- Written before any code.

**`src/lib/artDirection.ts` (pure):**
- `Storyboard` / `SceneDirection` with every field the brief lists.
- Entities are held only as stable ids; canonical looks stay in the Bible.
- The page's own shot, layout and text place are captured as `frame`.
- `cleanStoryboard` gives canonical JSON.
- `storyboardFingerprint` reuses 1C's hash, exported as `fingerprint64`.
- Also: snapshots, session state, `compositionGeometry` (ratio, orientation, safe area, text zone, subject zone, focal, fold) and `placeWords`.

**`sql/20_art_directions.sql`:**
- `art_direction_versions` holds immutable approved versions per book session.
- RLS allows select of the user's own rows only. Grants: `revoke all`, then select only.
- `approve_art_direction` is a security definer with `search_path = ''`. It checks ownership and locks the session row while it numbers the version.
- The draft lives in the session's state.
- Static SQL tests: **182 PASS** (170 before, plus 12 for sql/20).

**Session:**
- `SessionState.storyboard?` is optional.
- Older sessions resume with none and are serialised exactly as before.

**Client store:** `src/lib/artDirections.ts` approves and loads versions, re-cleaning and re-fingerprinting everything it reads.

**Server checks:** `src/lib/approvedVersions.ts` is shared by the image, edit and art-direction routes.
- `verifyBibleVersion` was moved out of the picture route; its behaviour is unchanged.
- `loadApprovedStoryboard` reads the version from the database itself and refuses a stored fingerprint that doesn't match.

## Checkpoint 1D.2 — scene-direction engine — DONE

**Deterministic engine:**
- `purposeOf` gives the story beats.
- `proposeScene` / `proposeStoryboard` set:
  - the kind, from the beat, keywords, layout and cast size;
  - the camera, composition, depth and lighting;
  - time and weather, carried forward at the same place;
  - the focal point and the three planes;
  - places, objects and variations through the Bible's own `selectForPage`.
- `varySequence`: no three alike in a row unless `repeatOk`.
- Age 3–5 gets no low or bird's-eye camera.
- Coloring has no cinematic kinds, no lighting and no depth of field.

**Continuity and alignment:**
- `continuityReport` applies the 10 codes of the plan (§3), deterministically. A canonical item may change only when an approved state or exception for that page names that item.
- `alignStoryboard` keeps one scene per page. A page that changes under an approved scene puts it back to draft.

**AI suggestion (opt-in), through the existing provider chain:**
- `services/artDirector.ts`: prompt, strict JSON schema, `parseDirectionSuggestion`, which drops and reports invented ids.
- `textAi.suggestDirectionWithAi`: the result is parsed inside each provider, so an unusable answer falls through to the next provider.
- `/api/art-direction`:
  - checks: sign-in, the Bible version, the `aiText` rate limit;
  - accounting: no image credits, like the story planner;
  - on failure: answers `fallback: "deterministic"`.
- It was added to the E2E `PAID_API` guard.

**Unit tests:** `tests/unit/art-direction.test.mts`, **94 PASS**.

**Related suites, still green:**
- `visual-bible`
- `visual-bible-benchmark`: the 1C manifest digest is unchanged
- `production-reliability`
- `picture-book`
- `pro-books`
- `edit-route-integration`
- `phase-1a1`
- `style-library`
- `coloring-check`

## Checkpoint 1D.3 — storyboard UI, prompt hierarchy, Edit with Words — DONE

**Storyboard (`StoryboardPanel.tsx`):**
- It is a second view of the same pages, next to the page list (Pages / Storyboard). It is never forced: with no Bible it is an overview only.
- Each card shows:
  - the page number, beat and status;
  - a layout sketch, labelled "not a picture": a synthetic placeholder showing the text-safe zone, subject zone, focal point and fold;
  - the description, kind, layout and text place;
  - characters, place, objects, mood and time;
  - the picture's status, with the storyboard and Bible versions it was drawn with;
  - the continuity notes.
- Actions:
  - Direct this page: simple fields, plus a collapsed "Advanced art direction";
  - Approve and Reject;
  - Propose again (free);
  - Suggest with AI (an explicit button only);
  - Move earlier or later, only while no picture exists;
  - Approve all clean scenes, then Approve the storyboard, which creates an immutable version.
- Nothing is generated on open or on resume. Proposing is free and deterministic.

**Prompt hierarchy (`bibleArt.ts`):**
- The order is: safety and category; style; Bible; entities; variations; **6. Art direction and page composition**; **7. This picture** (the narrative).
- With a direction, entities are selected exactly as the scene lists them, not matched from the text.
- Model sheets, the cover and every request without a direction keep the 1C prompt **byte for byte**. The 1C benchmark digest is unchanged.
- Words are never requested in the picture: the text zone is described only as empty space.

**Image route (`/api/picture-book-art`):**
- It accepts only `{sessionId, version}` and reads the approved storyboard from the database itself, re-checking its fingerprint.
- It refuses with **422** when:
  - the storyboard's Bible version differs from the request;
  - the scene is not approved;
  - the page's frame, cast or ratio differ from the approved scene.
- The direction enters the job hash, the prompt version (`pb-direction-2026.12.1`) and the provenance (`meta.direction`).

**Keys:**
- Story pages are keyed `p<i>-b<bible>-a<storyboard>`. The cover and model sheets keep their 1C keys.
- Ledger, idempotency and credits are unchanged.

**1C bug found and fixed:** the final's attempt key ignored the `-b` suffix. After a redraw this caused a 412 conflict. `finishAll` now uses `attemptsOf`.

**Edit with Words (identity guard):**
- When the book has a Bible, the edit request carries `guard {bibleId, version, pageNumber}`.
- The server checks the Bible version and adds "keep" lines: the canonical look of the page's characters, plus its scene.
- The ledger key, credits and rate limit are unchanged. With no guard, the edit prompt is byte-identical to before.
- An instruction that conflicts with a canonical item (for example "give Pip a blue scarf") first shows a warning (role=alert), and nothing is sent. Pressing again sends it.

**UX:**
- English and Greek: 136 new strings, 0 missing.
- Light and dark, desktop and 390 px phone.
- Uses aria-expanded, aria-pressed, labelled groups and role=alert.

**Existing overflow fixed:** at 390 px the cast fieldset (`10rem + 1fr` with inputs that could not shrink) overflowed by 3 px. This predates 1D: it appears in the Pages view too. It now uses `minmax(0, …)` and `min-w-0`.

**E2E `tests/e2e/art-direction.test.mjs`: 46 PASS, 0 FAIL.** Its four scenarios:
- **Main flow:**
  - propose, reorder, direct and approve the storyboard (version 1);
  - AI suggestion → 1 invented id reported, not added; draft → version 2;
  - drawing: the cover has no direction; story pages carry storyboard version 2;
  - session save and resume, with no AI call on resume;
  - edit warning, then guard;
  - stale flag.
- **Legacy book with no Bible:** requests and keys exactly as before.
- **Greek, dark, 390 px:** no horizontal overflow.
- **Dark desktop:** the scene editor.

**Related E2E, still green:** `picture-book`, `visual-bible`, `private-pictures`, `studio-dialog-layout`, `editor-tools-a/b/c/e`. **8/8.**

**Screenshots (`docs/pagewright-2/benchmark/screenshots/`):**
- `art-direction-storyboard.png`
- `art-direction-storyboard-el-dark-mobile.png`
- `art-direction-scene-editor-dark.png`

## Checkpoint 1D.4 — persistence, migration and staging — DONE

**Migration `sql/20_art_directions.sql`:**
- Applied to **native local staging only** (127.0.0.1:24197), with `bin/migrate.sh`.
- Result: `rc=0`, 0.07 s, 0 errors. The one notice is "policy … does not exist, skipping" from `drop policy if exists`.
- A rerun is idempotent: rc=0, and the schema fingerprint is unchanged.
- Nothing was run against production or any remote Supabase.

| | Value |
|---|---|
| Schema fingerprint before | `16bd55b709194efb` |
| Schema fingerprint after (also after the rerun) | `6f7f9499ccaa379f` |
| Rows before = after | 5 users, 5 sessions, 21 Bible versions, 67 usage events, 56 storage objects |
| RLS | on; 1 policy (select own) |
| Grants | `authenticated: SELECT` only; anon none |
| `approve_art_direction` | execute: authenticated yes, anon no |
| Snapshot | `~/pagewright-staging-native/snapshots/05-after-20.dump`: a full dump, 965 TOC entries, 11 for art_direction |

**Persistence model:**
- **Draft:** lives in the book's session (`picture_book_sessions.state.storyboard.draft`), saved with the session as before.
- **Approved versions:**
  - stored in `art_direction_versions`, which is immutable: no insert, update or delete for any client role;
  - numbered under a row lock on the session;
  - deleted only together with their book (cascade).
- **Applying a revision:** a new version is only ever used after an explicit "Approve the storyboard".
  - Pictures keep the version they were drawn with, through the key `-a<v>`, the hash and `meta.direction`.
  - A newer version on an old key returns 412, never a silent replacement.
- **Resume:** the session brings back the draft and the approved snapshot. Nothing is called on resume.
- **Legacy books:** no storyboard means the requests, keys and prompts are unchanged; this is also covered by the E2E.
- **Series reuse and book overrides:** a series already pins its Bible version (1C). The storyboard belongs to one book, because scenes are page-specific, and it records the Bible version it was approved with. The book's own Bible overrides go into the direction the same way as into the picture.

**Staging integration `tests/staging/integration-direction.test.mts`: 54 PASS, 0 FAIL.** A rerun against the same data also gives 54/54. It covers:
- **sql/20:**
  - ownership and RLS;
  - no direct insert, update or delete;
  - malformed fingerprint refused;
  - no anon execute;
  - 5 simultaneous approvals → 1–5;
  - cascade on delete.
- **Directed page:**
  - provenance and prompt order 6 → 7;
  - the words' zone described as empty space only;
  - 1 call and 1 credit; replay with no charge;
  - a newer version on the old key → 412; a new key draws version 2;
  - version 1 unchanged.
- **Refusals** (no call, no charge):
  - 422 for a changed shot, cast, ratio, a draft scene, or a Bible version mismatch;
  - 400 for a missing version, a forged fingerprint, no Bible, a sheet with a direction, or bob naming alice's storyboard.
- **Private reference:**
  - a private Bible picture used by an approved scene gives a private result with a signed link;
  - its public link fails; bob can't download it.
- **Edit guard:**
  - the keep lines are in the prompt;
  - 1 credit, with replay;
  - with no guard, the prompt is unchanged;
  - a forged Bible or another user's Bible → 400, no call.
- **AI suggestion:**
  - the invented place, object and character, plus an unasked page, are dropped and reported;
  - 1 text call, 0 image credits;
  - no canonical looks in the prompt;
  - 401 when signed out; 400 for another user's Bible;
  - an unusable answer → 502 `fallback: "deterministic"`.

**Mock provider:** a test-only `json` mode was added to `tests/staging/mock-providers.mjs`. It returns a synthetic JSON string for text calls; image calls are unchanged.

**Other staging suites, rerun after sql/20:**

| Suite | Result |
|---|---|
| integration-bible (1C) | 47 PASS |
| integration-routes | 54 PASS |
| integration-api | 85 PASS |
| egress-guard | 22 PASS |
| browser-styles | 15 PASS |
| expired-session | SKIP, by design: it needs a short `jwt_expiry` |

> Note: run straight after the direction suite, integration-bible and integration-routes hit the real `aiImage` limit (10 a minute per user; all suites share alice). With a 70 s gap between suites they pass in full. That is the rate limit working, not a regression.

## Checkpoint 1D.5 — benchmark (dry run) and live proposal — DONE

> **Mocked and synthetic.** The dry run proves what each picture request *contains*. It drew nothing and called no AI, so **it says nothing about model quality or visual consistency.**

**Test:** `tests/unit/art-direction-benchmark.test.mts`, **18 PASS**.
- The six fox scenes (`STORY_1D`) are planned by the deterministic Art Director.
- They are checked, approved (`approveClean`) and frozen as version 1.
- Then they are composed into picture requests with the approved direction.

**Outputs:** written to `docs/pagewright-2/benchmark/phase-1d/` with `PW_WRITE_BENCHMARK=1`:

| File | Contents |
|---|---|
| `storyboard.json` | the approved storyboard v1: fingerprint `5920d7433a18fed8`, Bible v1 |
| `identity-manifest.json` | per character: the canonical line (identical on every page), pages, references, missing |
| `prompt-manifests.json` | per scene: the prompt SHA and the full manifest (direction, geometry, references, states). Digest `1b50017c8bf03dfc` |
| `scene-1…6-prompt.txt`, `scene-6-final-prompt.txt` | the exact prompts |
| `references.json` | per scene: references sent, missing, dropped |
| `composition.json` | per scene: beat, kind, camera, composition, depth, shot, layout, text place, focal point and geometry |
| `continuity-report.json` | the proposed and approved reports, plus 4 injected faults |

**The storyboard:**

| Page | Kind | Beat | Camera | Composition | Shot / layout / words | Ratio |
|---|---|---|---|---|---|---|
| 1 | establishing | opening | high | leading lines | wide · full · top | 1:1 |
| 2 | portrait (emotional close-up) | setup | eye level | thirds | close · full · bottom | 1:1 |
| 3 | interaction | problem | eye level | symmetrical | medium · full · top | 1:1 |
| 4 | action (adventure) | turning point | eye level | diagonal | medium · **spread** · left | 16:9 |
| 5 | climax | climax | eye level | diagonal | wide · full · top | 1:1 |
| 6 | closing (quiet) | closing | high | frame | wide · full · top | 1:1 |

**What it shows:**
- Pip, Moss and Wren are each described identically on every page; Pip's sheet goes with all 6.
- Wren and Pebble Creek have no picture: they are reported missing, and nothing stands in.
- The rejected Pip picture is never sent.
- The hierarchy order holds in every prompt.
- No typography is requested.
- No focal point falls inside the words' zone; the spread has a fold zone, and its focal point is clear of it.
- The final records the same direction, and redraws the approved draft without restaging it.
- Age 3–5: no low or bird's-eye camera.
- The run is deterministic.

**Continuity:**
- After approval, only notices remain, nothing blocking:
  - `missing-reference` on pages 4 and 6 (creek, Wren);
  - `location-change` on pages 4, 5 and 6.
- The injected faults are all reported: invented place → `unknown-entity`; unknown character → `unknown-entity`; night then morning at the same place → `time-conflict`; scarf taken off without approval → `unapproved-change`.

**1C digest:** the 1C benchmark (`visual-bible-benchmark`) still passes with its digest unchanged. Requests without a direction are byte-identical to 1C.

**Proposed live benchmark:** `benchmark/phase-1d/live-benchmark-plan.md`. **NOT executed.**
- Models:
  - `gemini-2.5-flash-image` for the sheets and drafts;
  - `gemini-3-pro-image` 4K for the finals;
  - optionally `gemini-4-carbon` for the AI suggestion.
- Calls:
  - **base: 21 image calls, ≈ $2.16** (3 sheets, 6 directed drafts, 6 control drafts without a storyboard, 6 finals);
  - **with the optional rows: 24 calls, ≈ $2.29**;
  - **hard ceiling: $3.00**.
- Retries off, fallback providers unset.
- Evaluation: blind human rating on 7 criteria, with a proposed pass bar.


## Final non-regression run (sequential, bounded)

Script: `nr-1d.sh` (scratchpad). The steps ran one after another, each with a time bound, with a 70 s gap between the staging integration suites. Free disk stayed at **14 GB** throughout, above the 10 GB stop line. Swap was about 2.9 of 4 GB.

| Check | Result |
|---|---|
| `tsc --noEmit` | rc=0 |
| `npx eslint src tests scripts` | 0 errors, 2 pre-existing warnings |
| i18n (`check-i18n.mjs`) | 0 missing Greek strings. 136 new 1D strings. The "no longer used" list includes the 1D label maps and server errors, reached through `t(MAP[k])`, which the static scan can't see (like the existing "Farm"/"Ocean" entries); the Greek E2E proves they are shown |
| Unit (`tests/run-unit.mjs`) | **46/46 files, 1080 PASS, 0 FAIL**. In 1C: 44 files, 968 PASS. New in 1D: `art-direction` (94) and `art-direction-benchmark` (18) |
| SQL static (`tests/sql.test.mjs`) | **182 PASS, 0 FAIL** (12 new checks for sql/20) |
| Staging `integration-direction` | **54/54** |
| Staging `integration-bible` | **47/47** |
| Staging `integration-routes` | **54/54** |
| Staging `integration-api` | **85/85** |
| E2E (all files, against staging Next :3001, paid-API guard on) | **58/58 files, 774 PASS, 0 FAIL**. In 1C: 57 files, 728 PASS. New: `art-direction` (46) |
| `next build` | rc=0, 38/38 static pages. The new route `/api/art-direction` is listed |

**Egress, this round** (staging Next and tests, from 18:45Z):
- 61 Vertex and 1 OAuth calls went to the **local mock**.
- 1 `registry.npmjs.org` fetch by Next itself was **blocked**.
- No real outbound AI or TTS traffic.
- TTS in tests is mocked: the E2E stubs `/api/tts`, and staging sends `texttospeech` to the mock.

**Real staging tests for PDF export and sharing:** not needed. 1D changes neither:
- the picture asset model (privacy is still `photo || any private reference`);
- the export path;
- the share path.

## Security and privacy validation

- **Approved versions are immutable:**
  - `art_direction_versions` grants select only, with RLS to the owner's own rows.
  - No client role can insert, update or delete. This was proven on staging.
  - Approval goes only through `approve_art_direction`: a security definer with `search_path=''`, an ownership check and a row lock. Anon has no execute.
- **Server-side truth:**
  - The picture route never trusts a storyboard from the client. It loads the version from the database under the user's RLS and recomputes the fingerprint.
  - It refuses another user's storyboard, a forged fingerprint, a stale page and a Bible mismatch. Each refusal comes before any provider call or charge.
- **No invented canonical references:**
  - Directions hold ids only.
  - The AI suggestion drops and reports unknown places, objects, characters and pages.
  - Its prompt carries ids and names, never canonical looks or references.
  - Entities are selected exactly as the approved scene lists them.
- **Private references:** a private Bible picture used by a directed scene gives a private result, with a signed link only. The public link fails, and other users can't download it (staging).
- **Billing:**
  - Directed pages: 1 credit per drawn picture, replays free, 412 when the same key is reused with another direction.
  - The AI suggestion: no image credit; the text rate limit applies.
  - Edit guard: the same ledger and credit.
- **Child photo:** still off. `photoHero` defaults to false and is unset in `.env.local`, and the route refuses a photo with a Bible.
- **Coloring:** no cinematic kinds, lighting or depth of field. The black-outline rules and R15 are unchanged.

## Files

**New:**
- `src/lib/artDirection.ts`, `src/lib/artDirections.ts`, `src/lib/approvedVersions.ts`
- `src/services/artDirector.ts`, `src/app/api/art-direction/route.ts`
- `src/components/studio/screens/StoryboardPanel.tsx`
- `sql/20_art_directions.sql`
- `tests/unit/art-direction.test.mts`, `tests/unit/art-direction-benchmark.test.mts`
- `tests/e2e/art-direction.test.mjs`
- `tests/staging/integration-direction.test.mts`
- `docs/pagewright-2/phase-1d-plan.md`, `phase-1d-report.md`
- `docs/pagewright-2/benchmark/phase-1d/*`
- 3 screenshots in `benchmark/screenshots/`

**Changed:**

| Area | Files |
|---|---|
| Libraries | `src/lib/visualBible.ts`, `src/lib/imageAsset.ts`, `src/lib/editJob.ts`, `src/lib/lineArt.ts`, `src/lib/pictureBookArt.ts`, `src/lib/i18n-el.ts` |
| Services | `src/services/bibleArt.ts`, `src/services/aiGenerator.ts`, `src/services/textAi.ts` |
| Routes | `src/app/api/picture-book-art/route.ts`, `src/app/api/edit-picture/route.ts` |
| UI | `src/components/studio/screens/PictureBookDialog.tsx` |
| Session and types | `src/utils/pictureBookSession.ts`, `src/types/database.ts` |
| SQL | `sql/00_ALL.sql`, `sql/README.md` |
| Tests | `tests/sql.test.mjs`, `tests/e2e/harness.mjs`, `tests/e2e/mockSupabase.mjs`, `tests/staging/mock-providers.mjs` (test-only `json` mode), `tests/unit/fixtures/fox-bible.ts` |

**Not changed:** `.env.local` and `.env.local.example` (hashes verified at the stop).

## Limitations

- **Visual quality and consistency are unmeasured.** Every picture in 1D tests is synthetic or mocked. Whether a model follows the direction (shot, focal point, empty words' zone, fold) is unknown until the live benchmark runs.
- Directions describe the page in words and boxes. The model is not given a layout mask or a control image, so placement is a request, not a guarantee. Measuring it is work for 1E.
- The AI suggestion was tested only with a mocked JSON answer. Real model output quality, latency and cost are unmeasured.
- Continuity checks are deterministic text checks:
  - they catch ids, times, approvals and named changes;
  - they don't understand free-text synonyms beyond the canon's words;
  - they never look at pictures, which is 1E.
- A storyboard belongs to one book. A series reuses the Bible version, not the storyboard.
- Reordering is allowed only while the book has no pictures; this is deliberate, so that keys and provenance stay valid.
- The cover is not art-directed; it keeps its 1C path.

## Deployment blockers (unchanged from 1C, plus sql/20)

1. **sql/17, 18, 19 and 20 are not on production.** They need an approved migration window. sql/20 requires sql/19 and the `picture_book_sessions` table.
2. **Private-picture PDF export and share-link validation** on a real stack is still open, carried over from 1C.
3. **R15:** coloring quality (Bold & Easy) is still unresolved.
4. **TTS billing note:** earlier E2E runs, before 1C.0, may have made a few real TTS calls. The guard now blocks this.
5. **Visual consistency is unmeasured** (Bible and direction). It needs the approved live benchmark.

## Recommendations for 1E (not started)

1. Run the proposed live benchmark first, once approved: 21–24 calls, ≤ $3.
2. Use its human ratings to set a quality bar before building automated QA.
3. Automated visual QA on each drawn page, checking against the approved direction:
   - the words' zone is empty (pixel variance inside `textZone`);
   - nothing important at the fold or the safe edges;
   - no lettering;
   - the shot type is roughly right.
   All of these can use the geometry 1D already records in `meta.direction`.
4. Identity QA against the Bible's approved references: embedding similarity per character crop. Report, never auto-redraw without the user.
5. Feed QA failures back as the page's `avoid` notes (the mechanism already exists), keeping the ledger rule of one charge per explicit redraw.
6. Keep the deterministic continuity report as the gate before drawing, and visual QA as the check after drawing.

## Stop verification

Written after `bin/down.sh` (rc=0):

| Check | Result |
|---|---|
| Staging | stopped, **data kept**. Snapshots `01`…`05-after-20.dump` kept |
| Listeners | 0 staging ports (:3001, :4599, :25548, :24197, :23068 closed); 0 stack processes |
| User's dev workflow | `npm run dev` restarted on :3000, HTTP 200 |
| Branch | `pagewright-phase1a`, HEAD `4963d68` (unchanged); main `a76f4df` (untouched); 0 stashes |
| Working tree | all 1A–1D work uncommitted. Tracked-diff fingerprint `dc444c0305b155d8` (1C: `365634da175607bb`) |
| Env files | `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`: **unchanged** |
| Child photo | disabled: `photoHero` defaults to false, and `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is absent from `.env.local` |
| Paid calls | **0**: every provider call went to the local mock or was blocked |
| Git and deploy | no commit, push, merge, PR or deployment; no Vercel or remote Supabase operation |
| Disk | 14 GB free (stop line 10 GB) |
| Not started | Phase 1E, Phase 2 and the live benchmark |
