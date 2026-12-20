# Pagewright 2.0 — Phase 1E report: Intelligent Quality Control Engine

> **Status:** complete. Awaiting user approval. Phase 2 has not been started.

**Branch:** `pagewright-phase1a`. No commits, pushes, merges or deployments. **No paid AI requests** of any kind. The plan is in `phase-1e-plan.md`.

## Milestone log

### 1E.1: Benchmark closure, architecture and generation reliability (done)

- **Benchmark closed.** `live-benchmark-report.md` §19 records:
  - 22 provider attempts, 19 images and 13 of 14 planned scene/final images;
  - the F6 504-vs-502 timing from the logs;
  - reconciled visual-evaluation denominators;
  - the limitations.
- **Plan:** `phase-1e-plan.md`.
- **New code:**
  - `src/lib/providerFailure.ts`: failure classification (pure).
  - `src/lib/providerPacing.ts`: a per-model pacer and 429 cool-down (process-local, documented).
- **Changed code:**
  - `googleImage.ts`: one SDK request per attempt; the pacer; only 429 retried, within a 280 s budget; failures carry their class.
  - `aiGenerator.ts`: no fallback to another provider after an unknown outcome.
  - `imageJobs.ts`: failure stored in the ledger row; `authorize` (428) for unknown or stale outcomes; a durable per-user in-flight limit (429 `userBusy`).
  - Both ledgered routes (`picture-book-art`, `editJob.ts`) record the failure and report `providerBilling` separately from `refunded`.
  - The studio shows the honest failure state with an explicit "Draw again (may be billed twice)".
  - `aiErrorText` no longer shows every 429 as exhausted credit.
- **Tests:**
  - new: `tests/unit/generation-reliability.test.mts` (60 checks: classification, pacing, the fake Google client, fallback, ledger, resume);
  - updated to the new contract, with no guarantee weakened: `edit-route-integration`, `phase-1a1`, `production-reliability`.

### 1E.2: Technical inspection and review records (done)

- **Migration `sql/21_quality_reviews.sql`:**
  - additive, with RLS;
  - applied **only** to native staging: snapshot `snapshots/06-before-21.dump` first, then applied twice (idempotent; rc=0, 0 errors);
  - schema fingerprint changed from `6f7f9499ccaa379f` to `0c96c4ba59c4690c`.
- **`image_quality_reviews`:**
  - one review per picture and engine version, tied to the picture's sha256 (the id's hash must equal the recorded hash);
  - only for pictures in the user's own folder;
  - the state is never writable: there is no column grant, and a new review starts as `unreviewed` or `needs_review` from its findings.
- **`image_review_decisions`:**
  - append-only (no update or delete grants);
  - a `security definer` trigger checks each decision and moves the state:
    - a hard technical failure can't be approved or overridden;
    - open findings need a reason to approve;
    - an override needs a reason;
    - a manual answer maps to a result ("obscured" → not evaluated, "missing"/"wrong" → failed);
  - records `resulting_state`.
- **Open means:** failures, warnings, "needs a person", and manual items nobody has answered. Missing evidence is never a pass. The TypeScript (`qualityReview.ts`) and SQL rules are identical.
- **Code:**
  - `pngDecode.ts`: Node zlib, no new dependency.
  - `imageInspection.ts`: format, decode, dimensions, ratio, requested vs delivered size tier, print resolution and crop at the real placement, blank, transparency, near-duplicate (dHash), outer band/mock-up.
  - `editorialGeometry.ts`: the real cover/contain placement in delivered pixels.
  - `qualityReview.ts`: types and rules.
  - `qualityReviewRun.ts` and `/api/quality-review`:
    - no AI, owner-only, `aiCheck` rate limit;
    - verifies the bytes hash to the id;
    - reads the Bible and storyboard from the database;
    - refreshes the automatic findings and keeps human answers, overrides and state;
    - a corrected picture gets its own review linked to the previous one;
    - `persisted:false` without sql/21.
  - `serverAssets.readOwnAsset` (extracted, behaviour unchanged).
  - `qualityReviews.ts`: browser library.
- **Tests:**
  - `tests/sql.test.mjs` sql/21 section: 23 checks;
  - `tests/unit/quality-inspection.test.mts`: decoder, checks, placement numbers incl. 1344×768 on 8.5″ full (87 ppi, 42.9 % cropped) and spread (77 ppi, fold at 672 px), review rules;
  - `tests/unit/quality-review-route.test.mts`: the whole flow on PGlite with RLS and triggers;
  - `tests/staging/integration-quality.test.mts`: 17/17 on native staging; the mock provider counters stayed at 0.

### 1E.3: Visual continuity (engine done; UI in 1E.5)

- **`continuityReview.ts`:** the checklist comes from the approved Bible and storyboard scene:
  - character count (no duplicates);
  - per character: identity, proportions, each fixed trait (`may_be_hidden`), clothing, accessories, colours (left out for coloring pages);
  - location, props;
  - the approved state in force on the page (lantern lit from page 4).
- **All items are manual and not evaluated** until a person answers. "Obscured" ≠ "missing".
- **Vision reviewer:**
  - a `VisionReviewer` interface with only `NO_VISION_REVIEWER` (not configured, sends nothing);
  - suggestions can only make an item "needs a person";
  - there is no confidence field.

### 1E.4: Coloring checks (engine done)

- **`coloringProfile.ts`:** print-size checks on top of the phase-1B check, whose thresholds are unchanged and asserted:
  - line weight in mm;
  - small closed areas in mm² per age band (3–5 / 6–8 / 9+), with Bold & Easy at least as strict;
  - stray specks;
  - ink inside the 12.7 mm safe margin;
  - closed contours and recognisability stay manual.
- **Calibration:** labelled *preliminary* (synthetic fixtures only).
- **The real rejected Bold & Easy samples** (v1, v1-r2) still fail:
  - v1: 7 failed checks;
  - v1-r2: 4 (line weight, detail, stroke at print, small areas).
- No preview generated.

### 1E.5: Correction workflow and quality review UX (done)

- **`QualityReviewPanel.tsx`:** an optional "Quality review" view beside "Pages" in the drafts step. There is no global redesign.
  - **Book progress:** a bar and counts.
  - **Page tabs** with a state icon.
  - **The picture at its own shape**, with SVG overlays in the picture's own pixels:
    - cut line, safe area, room for the words, centre fold;
    - the cropped-away part dimmed;
    - geometry from `placementGeometry`, so the overlays follow the real crop.
  - **Model sheets** of the page's cast beside the picture.
  - **Draft vs finished** toggle.
  - **Findings** grouped as Technical / Page layout / Continuity / Coloring, open ones first:
    - each shows its result and method label (Measured / Heuristic / Checked by you), with no single score;
    - manual answers: Correct / Wrong / Missing / Can't be seen / Doesn't apply;
    - "Accept anyway (with a reason)" for non-hard findings;
    - hard failures are marked "can't be overridden".
  - **Decisions:** Approve (a reason is required while anything is open; disabled on a hard failure), Request a correction, Reject, Review again, and a history log.
- **Request a correction:**
  - the picked findings become a targeted instruction (`correctionInstruction`), placed in the page's existing "Change in words" box;
  - nothing is drawn until the user presses its wand;
  - the paid action is unchanged.
- **Gate (professional workflow only):** with an approved storyboard, "Make the book" is blocked by a technical failure, a rejection or a requested correction, and warns about unreviewed pages. Legacy books are never gated.
- **Greek:** `qualityText.ts` gives localized titles and measured details. 64 UI strings plus constant labels and server messages were translated; `check:i18n` reports 0 missing.
- **`tests/staging/browser-quality.test.mts`:** 21/21 on native staging, with a real login and a resumed book. It covers:
  - 7 pages checked for free;
  - the near-duplicate found;
  - an "obscured" answer, an approval with a reason, a correction prepared and gated;
  - dark theme; Greek on a 390 px phone (the dialog fits);
  - no AI call, no non-loopback request.
- **Screenshots** (synthetic book) in `docs/pagewright-2/phase-1e-screens/`:
  - `1e-review-light-desktop.png`
  - `1e-review-dark-desktop.png`
  - `1e-review-el-mobile.png`
- **Found, not fixed (outside this phase):** the studio page behind the dialog is 416 px wider than a 390 px phone, because of its header toolbars. This predates 1E (measured with no dialog open), and fixing it would be a global layout change.

### 1E.6: Private export and share validation (done, one narrow fix)

- **`tests/staging/browser-private-export.test.mts`:** 28/28 on native staging, with synthetic private PNGs only.
  - **Setup:** a book of alice's whose page holds a private picture (token), shared with carol (editor) and dave (viewer), plus a share link.
  - **The owner:**
    - opens the picture through a signed link and exports the PDF;
    - the PDF holds no token, storage path, owner id or signed link;
    - its metadata is only Title, Producer, Creator and CreationDate, and the title is the book's own name.
  - **Carol (editor):** never receives the picture, and her PDF differs from the owner's (the placeholder). After her session the book still holds the token.
  - **Dave, bob and the anonymous share visitor:** none of them ever receives it.
  - **API level:** no one but the owner can sign the picture, and bob can't read the book.
- **Found and fixed (narrowly):**
  - **The leak:** the share link's data (`get_shared_book`, sql/04) and the classroom's (`kid_book`, sql/10) returned the private token unchanged. That exposed **the owner's user id and the picture's storage path** to anyone with the link. The picture itself stayed unreadable.
  - **The fix:** `sql/22_private_share_redaction.sql` replaces any private reference with one fixed, all-zero token of the same shape, so the viewer still shows its placeholder. It also replaces any stored signed link to the private bucket.
    - The book itself is unchanged.
    - The redaction helper isn't callable by users.
    - `REDACTED_PRIVATE_TOKEN` in `privateAssets.ts` is the same value, and a unit check proves it.
  - **Applied** to native staging only: snapshot `07-before-22.dump` first, applied twice (idempotent). Schema fingerprint is now `3c7fa96f4f73615f`.
  - **Tests:** 7 SQL checks in `tests/sql.test.mjs` (share and classroom, public pictures untouched, book unchanged).
- **Noted (outside this phase):** the editor asks `fonts.googleapis.com` for its kid fonts (`kidFonts.ts`). The test aborted those requests and proved that none carries a user id, book id, picture path or share token.

### 1E.7: Zero-cost benchmark replay (done)

- **Script:** `scripts/qc-benchmark-replay.mts`. It reads the existing benchmark PNGs (13 page pictures, the 3 model sheets and the 2 rejected Bold & Easy previews) and calls **no provider**. Nothing was regenerated.
  - **Output** in `docs/pagewright-2/benchmark/qc-replay/`:
    - `replay.json`: every finding, with its evidence;
    - `findings.md`: a summary per picture;
    - `overlays.png`: each page with its text zone (amber), safe area (green), visible crop (blue) and fold (red).
  - **Inputs:**
    - the Bible is `liveBibleV4`;
    - the storyboard is the live runner's own deterministic plan (`proposeStoryboard(STORY_1D, liveBibleV4)`), which is pure and has no I/O;
    - the trim is 8.5×8.5;
    - both arms use each page's own layout words.
- **Independence:** engine `qc-2026.12.1`. The thresholds (`HEURISTICS`, the coloring profiles) were set in 1E.2 and 1E.4 from synthetic fixtures. **None was changed after looking at this replay.** Two caveats, stated plainly:
  1. The Bold & Easy previews were already the real negative samples in the 1E.4 tests, so their result here **is not independent evidence**. It only confirms that they are still rejected.
  2. While preparing the replay I added one *checklist item*, not a threshold: before an approved state change, the page asks for the earlier state ("Glow Lantern is NOT yet lit — that starts on page 4"). This came from reading the Bible, not from the pixels, and it is still a manual item.
- **Evidence table** (ground truth from the human review in `live-benchmark-report.md` §19.3):

| Finding (human) | What the engine does | Class |
|---|---|---|
| **Pip's ear notch** (correct on 0 of 12 pages; N2 and F2 on the wrong ear) | Each page gets `char.pip.fixed.the-small-v-shaped-notch` as a manual item, marked "may be hidden" (obscured ≠ missing). Nothing is detected from the pixels. | **manual** |
| **Moss's satchel** (2 of 4) | `char.moss.accessories` on every page Moss is on (L3, N3, L6, N6), as a manual item. | **manual** |
| **Lantern state** (5 of 8 correct; N2 and L2 wrong; L6 drew a jar) | `state.lantern`: page 2 asks "NOT yet lit"; pages 4–6 ask "lit, glowing warm amber". `prop.lantern` asks for the lantern itself, which covers the jar. | **manual** |
| **Proportion drift** (N5's Pip is taller) | `char.pip.proportions`, a manual item with the canonical proportions. | **manual** |
| **Duplicate Wren** (L6) and tiny Wren (N6) | `char.count` asks for "exactly 3 characters… nobody drawn twice", as a manual item. `tech.duplicate` (dHash) compares *pictures*, not figures inside one picture. It passed correctly: no two pages are near-duplicates. | **manual** |
| **L4 mock-up** (a picture of a book) | `edit.mockup` is a manual item. `tech.outer_band` does warn on L4, but it also warns on 7 other pages (L2, L3, L5, L6, N1, N3, N6), so it is **not usable as a mock-up detector**. It stays a hint. | **manual** (heuristic hint, low specificity) |
| **N4 lantern in the gutter** | `edit.gutter` gave **needs a person** (the fold has 104% of the average edge density, below the 110% warning threshold). The heuristic **missed** it, and the manual item remains. L4's fold measured 127% and warned, but L4 is the mock-up. | **manual** (heuristic missed) |
| **N2 text zone** (not respected) | `edit.text_zone` warning (detail 0.025, 123% of the picture's edge density). | **heuristic: caught** |
| **N5 text zone** (partly respected) | `edit.text_zone` passed (calm: 26%). | **heuristic: missed** |
| Text zone, all 12 judged pages | **Not respected** (N2, L2, F2): warns on 3 of 3. **Respected** (N3, L3, N4, L5, L6): passes 4 of 5; N4 is a false warning. **Partly** (N1, L1, N5, N6): warns only on N6 (1 of 4). | **heuristic** |
| **F2's retained errors** (notch on the wrong ear, scarf fringe, text zone) | The text zone warns, as a heuristic. The notch and scarf are manual items (`char.pip.fixed.*`, `char.pip.clothing`). Technical results are automatic: **4K as measured** (4096×4096, read from the pixels, not from the request) and 468 ppi at print size. | **automatic** (size), **heuristic** (text zone), **manual** (character) |
| **F6, failed** (Google 504) | `classifyProviderError` gives `provider_timeout`, outcome `unknown`, not auto-retryable, no fallback. There is no picture, so the review is `not_evaluated`. **Not retried.** | **automatic** (failure), **not evaluated** (picture) |
| **Bold & Easy samples** (rejected) | v1 fails 7 checks (colour, shading, border, line weight, detail, print stroke, small print regions). v1-r2 fails 4 (line weight, detail, print stroke, small print regions). Both remain **rejected**. *Not independent: see caveat 1.* | **automatic + heuristic** |
| Model sheets R1–R3 | Ratio 3:2 as asked, 1K as measured: passed. The sheet canon (R1 and R2 failed the reference gate in 1C/1D) is judged by that gate and by people, not by this engine. | **automatic** (technical only) |

- **Reading the table:**
  - **Automatic:** size tier and ratio (always measured from the pixels), resolution at print size, cropping, and failures.
  - **Heuristic:** the text zone works where it matters most. It caught all 3 clearly ignored text zones, but it misses partial cases and produced one false warning. The gutter heuristic missed N4.
  - **Manual:** everything about who and what is in the picture, which covers every character, object and state finding of the benchmark. These are exactly the items a person has to answer before the book can be approved. Nothing claims to "see" them. No vision reviewer is configured, so there are no confidence scores.

## Final validation (2026-12-19, run sequentially)

| Suite | Result | Notes |
|---|---|---|
| Unit (`node tests/run-unit.mjs`) | **54/54 files, 1,373 PASS, 0 FAIL, 1 SKIP** | Executed behind the egress guard (0 outbound attempts). AI is mocked. The SKIP is `close-on-429`, which can't bind port 4599 while the staging mock is running; that skip predates 1E. |
| SQL (`node tests/sql.test.mjs`, PGlite) | **212 PASS, 0 FAIL** | Includes sql/21 (23 checks) and sql/22 (7 checks). |
| Staging integration (native, loopback) | api **85/85**, routes **55/55**, bible **47/47**, direction **54/54**, quality **17/17**, egress-guard **22/22**, seed OK | Real Supabase, with Google pointed at the loopback mock. |
| Staging browser | quality **21/21**, private-export **28/28**, styles **15/15** | Real Next on :3001 with Chromium. |
| Staging expired-session | **SKIPPED** | It needs a stack with a short `PW_JWT_EXPIRY`. This predates 1E. |
| E2E (`tests/e2e/run.mjs`, dev :3000) | **58/58 files, 774 PASS, 0 FAIL** | Supabase is mocked and paid routes are blocked by the harness. |
| `tsc --noEmit` | clean | |
| `eslint src tests scripts` | 0 errors, 2 warnings | Both warnings predate 1E (unused variables in two older tests). |
| `check:i18n` | 0 missing | 236 unused Greek entries, which predate 1E. |

**Two test fixes in the full run.** Neither weakens a check.
1. **`integration-routes` expected the pre-1E.1 behaviour.** It expected a plain retry after a provider 500 to draw again. Since 1E.1, a 5xx sent to the provider has an *unknown* outcome, so a plain retry must get 428 and draw only after an explicit `retry: "authorized"`. The test now checks both steps:
   - the plain retry gets 428, with no provider call and no charge;
   - the authorized retry draws once and charges once.
2. **`integration-api` counts alice's books.** An earlier interrupted run of the new private-export test had left one synthetic book. I deleted that row (staging only), and the test now removes its own leftovers before it starts.

Also found: `integration-api` leaves deliberately "running" ledger rows. Those rows count toward the 3-pictures-at-once limit for 5 minutes, so `integration-routes` has to run at least 5 minutes after it. Run it that way, it passed.

**Mock provider counters** (the loopback mock, not a real provider): generateImage 23, generateText 2, failedOnPurpose 2, **unexpected 0**. Egress log: every Google request was mocked. The only blocked attempt was the staging Next's own `registry.npmjs.org` update check. **Real paid requests: 0.**

## Migrations

| File | What | Applied to |
|---|---|---|
| `sql/21_quality_reviews.sql` | `image_quality_reviews` and an append-only `image_review_decisions`; RLS; the `image_review_decide` security definer, which requires a reason for overrides and blocks hard failures | **native staging only** (snapshot `06-before-21.dump`) |
| `sql/22_private_share_redaction.sql` | `redact_private_refs`; `get_shared_book` and `kid_book` hide private references | **native staging only** (snapshot `07-before-22.dump`) |

Both are additive and idempotent. The schema fingerprint is `3c7fa96f4f73615f`. **Production is untouched.** sql/22 fixes a disclosure of identifiers (the share link exposed the owner id and the private storage path, never the picture). *Correction (Phase 2.0): this does **not** exist in production today. The private-picture feature, its bucket (sql/17) and its tokens are not on main. See `private-share-security-release-plan.md`, which also records a second path found in 2.0: page snapshots of private pages were stored with the book, so collaborators received a low-resolution copy of the picture. That is now fixed on the branch.* It should go to production together with sql/17–21, after the user approves.

## Safety verification at the end

- Native staging has stopped (`down.sh`): staging ports 0, stack processes 0. The user's `npm run dev` is listening on :3000 again.
- `.env.local` `b9407e21af60786a` and `.env.local.example` `7d1d1a96f6d93543`: unchanged.
- Git: branch `pagewright-phase1a`, HEAD `4963d68`, main `a76f4df`, no stash. Everything is uncommitted: no commit, push, merge or PR, and PR #4 is untouched.
- **0 paid AI requests** in Phase 1E. F6 was not retried. No picture, reference or preview was generated.
- Child-photo is off: `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is unset.
- 13 GB free on disk.

## Limitations and open items

- **The pixel checks don't understand content.**
  - Everything about characters, objects and states is a manual checklist, and that covers every character, object and state error in the benchmark.
  - The `VisionReviewer` interface exists, but no reviewer is configured; one would need its own paid-call approval.
  - The text-zone heuristic catches clear failures but misses partial ones (1 of 4).
  - The gutter heuristic missed N4.
  - The outer-band check is a weak mock-up hint.
- **The coloring thresholds are *preliminary*.** They are set from synthetic fixtures plus two real negatives. No human-approved coloring page exists yet to calibrate them, and Bold & Easy still has no approved preview (R15).
- The studio page is 416 px wide on a 390 px phone because of its header toolbars. This predates 1E; the review dialog itself fits.
- The editor loads its kid fonts from `fonts.googleapis.com`. Those requests are shown to carry no private data.
- sql/17–22 are not on production.

## Screenshots

`docs/pagewright-2/phase-1e-screens/`:
- `1e-review-light-desktop.png`
- `1e-review-dark-desktop.png`
- `1e-review-el-mobile.png`

The replay overlays are in `benchmark/qc-replay/overlays.png`.

**STOPPED FOR USER APPROVAL. Phase 2 has not been started.**
