# Pagewright 2.0 — Phase 1E plan: Intelligent Quality Control Engine

- **Branch:** `pagewright-phase1a`. Nothing is committed, pushed, merged or deployed.
- **Paid calls:** zero, of any kind (image, text, vision, TTS). Every provider is mocked.
- **The benchmark is closed:** see `live-benchmark-report.md` §19. F6 stays failed. The benchmark's images are used **only as QA fixtures**.

This plan is additive. It adds no second image pipeline, no parallel job ledger and no new storage system. Quality control sits on top of what already exists:

- the image-job ledger (`ai_image_jobs`, `src/lib/imageJobs.ts`);
- measured image metadata (`ImageMeta`, `src/lib/imageAsset.ts`);
- private and public Storage (`serverAssets.ts`, `privateAssets.ts`);
- the Visual Style Bible (`visualBible.ts`);
- the Art Director's storyboard and `compositionGeometry` (`artDirection.ts`);
- the deterministic coloring check (`coloringCheck.ts`);
- the studio's Edit with Words (`/api/edit-picture`, `editJob.ts`).

## 1. Architecture review: what exists and is reused

| Area | Existing component | What 1E does with it |
|---|---|---|
| Provider calls | `services/googleImage.ts` (one SDK request per call, with no SDK `retryOptions`); `services/aiGenerator.ts` `*WithFallback` | Classifies every failure; paces requests; stops falling back after an unknown outcome |
| Idempotency | `ai_image_jobs` primary key `(user_id, job_key)`; `request_hash`; compare-and-set takeover on `updated_at` | Keeps all of it. A failed row also stores its **failure classification** (inside the existing `result` jsonb, so **no schema change**). Unknown outcomes need explicit authorization. Adds a per-user in-flight limit read from the same table |
| Credits | `reserveCredits` → refund on failure; `recordGoogleSpend` | Unchanged. Answers now report the **provider billing** separately from the internal refund |
| Rate limits | `rateLimit.ts`: process-local per-user request buckets | Unchanged. A per-model provider pacer is added alongside (also process-local, documented as such) |
| Picture provenance | `ImageMeta`: provider, model, measured size, requested size, cost, prompt version, reference ids, Bible and storyboard snapshot | The review record's provenance is copied from it. The image hash comes from the storage id (`<bucket>/<user>/<sha256>.<ext>`) and is **re-verified** against the bytes |
| Geometry | `compositionGeometry(trim, layout, textPlace, composition)`: safe box, text zone, subject zone and fold, as fractions of the *requested* picture | Mapped through the **real page placement** (`pictureBookLayout.cover()`: scale-to-cover into trim + bleed, or the spread box) onto the **delivered** pixels, so overlays match the actual aspect ratio and crop |
| Calm-area finder | `findCalmArea` and `measureBox` (brightness change in a box) | The same statistic is reported as a **heuristic** for the text zone; it is never treated as a readability verdict |
| Coloring check | `coloringCheck.ts`: colour, shading, stroke, solid black, regions, frame, edge, dHash | Extended with **category profiles** (page size, resolution, age band), a physical (mm) stroke measure, background specks, margins and duplicates. The existing thresholds are kept and stay labelled preliminary |
| Studio | `PictureBookDialog.tsx` (the drafts step: Redraw, Check, Change in words), `StoryboardPanel`, `VisualBibleEditor` | Adds an optional **Review** workspace per page, opened from the drafts step. No global redesign |
| Privacy | `privateAssets.ts` tokens, `privatePlaceholder.ts`, `openPrivate` (signed links for the owner only), `get_shared_book` | Validated on native staging with synthetic private assets (1E.6) |

**Repository rules followed:**
- tests live in `tests/`;
- new SQL goes in `sql/NN_*.sql`, then `npm run sql:all`;
- mocked AI only;
- the `next/dist/docs` guide is consulted before any Next.js-specific code (route handlers only; no new Next APIs).

## 2. Milestones

| Milestone | Scope | Exit criteria |
|---|---|---|
| **1E.1** | Benchmark closure (report §19); this plan; generation reliability | Failure classes, pacing, unknown-outcome authorization, honest billing wording. Unit tests pass and the affected existing suites still pass |
| **1E.2** | Technical inspection + review records | A pure inspection engine; `sql/21` (review records and an append-only decision log) on staging only; an inspection route; tests |
| **1E.3** | Continuity and editorial review | An expected-traits checklist derived from the Bible and storyboard; observability rules; a placement-accurate overlay geometry; text-zone and gutter heuristics; mock-up and frame heuristics; a vision-reviewer *interface* (not executed) |
| **1E.4** | Coloring-book checks | Category profiles; physical stroke and region measures; synthetic fixtures with known answers; the real Bold & Easy samples kept as negatives |
| **1E.5** | Correction workflow + review UX | The Review panel (status, findings, references side by side, previous vs current, overlays, annotations, approve / reject / request correction / review again); a correction instruction prepared from selected findings for Edit with Words (paid only on the user's click); book-level progress and a final-approval guard for the professional workflow only; EL/EN, light/dark, mobile, accessible |
| **1E.6** | Private export and share validation | Native staging, synthetic private assets: owner PDF, cross-user denial, share link, collaborators, placeholders, signed links, no leakage through PDF or share metadata |
| **1E.7** | Zero-cost benchmark replay + full validation | The replay table (automatic / heuristic / manual / not evaluated) over the real benchmark images; the full non-regression suite; `phase-1e-report.md` |

## 3. Generation reliability (1E.1)

### 3.1 Failure classification (`src/lib/providerFailure.ts`, pure)

| Kind | From | Upstream outcome | Auto-retry | Fallback to another provider |
|---|---|---|---|---|
| `rate_limited` | provider 429, or our own pacer refusing | not started | **yes**, bounded, within the request budget | yes |
| `provider_timeout` | provider 504 / `DEADLINE_EXCEEDED` / our client deadline | **unknown** | no | **no** |
| `provider_unavailable` | 503 | not started | no | yes |
| `provider_error` | other 5xx | **unknown** | no | no |
| `refused` | 400/401/403/404, a broken configuration before sending | not started | no | yes |
| `no_image` | an answer without a picture (safety) | completed without image (the prompt may be billed) | no | yes |
| `network` | reset, socket or DNS error after sending | **unknown** | no | no |
| `cancelled` | the user's abort | unknown if already sent | no | no |
| `gateway` | the browser sees our own 502/503/504 with no classification | unknown | no | — |

Rules this table enforces:
- **A 429 is described as capacity or quota, never as "out of credit".** The browser's `aiErrorText` now gives the "monthly credits" message only for the credit limiter's own answer.
- **The internal credit refund is reported as `refunded: 1`; provider billing is reported separately** as `providerBilling: "not_expected" | "possible"`. It is never described as reversed.

### 3.2 Pacing (`src/lib/providerPacing.ts`)

- **Per model class (Flash, Pro), with provisional defaults:**
  - **Flash:** at most 2 in flight, 1.5 s between starts. A 429 opens a cool-down: Retry-After if given, else 15 s doubling up to 120 s.
  - **Pro:** 1 in flight, 3 s between starts. Cool-down 30 s doubling up to 180 s.
  - Every number can be overridden with `PW_PACE_*` (no env file is changed).
- **Bounded waiting:** a request that would wait longer than its queue limit or its deadline is refused as `rate_limited`. Nothing is sent and no credit is used.
- **Process-local:** every server instance has its own pacer. The **durable** part is the per-user in-flight limit (§3.3).
- **Proposed for a later, approved phase (not built):** a project-wide scheduler. Options: a Postgres token bucket (a `provider_tokens` row per model, a `security definer` take/return function with `FOR UPDATE`), or a managed queue. That is new infrastructure, so it is not added here.
- **The benchmark's one clean 60 s run is not treated as a safe interval.** The defaults are deliberately conservative and adaptive.

### 3.3 Durable states in the existing ledger

- **Failed rows** keep `{ error, failure, failedAt }` in `result`. Rows from before 1E have no `failure` and behave as before.
- **`jobDecision`:**
  - running and fresh → `busy` (unchanged);
  - done → `replay` (unchanged);
  - failed with outcome **unknown**, or running and **stale** (a process died) → **`authorize`** (HTTP 428 with an explanation);
  - only a request carrying `retry: "authorized"` takes the key over. The studio sends it only from the button "Draw again (may be billed twice)".
- **Per-user limit:** at most `PW_MAX_RUNNING_JOBS` (default 3) of the user's own jobs `running` at once. They are counted from the shared ledger, so every instance sees them, and an excess request gets HTTP 429 `userBusy` with Retry-After.
  - Known gap: there is a small race between the count and the claim, so two instances can overshoot by one. The proper fix is the shared scheduler in §3.2.
- **Pause, resume and cancel are reused from 1A:**
  - Stop aborts the queue; a picture already sent may still finish and is kept under its key.
  - Closing and resuming the studio brings running jobs back as queued; the key decides on the server.
  - The session now also keeps each failed job's `outcome` and `authorize` flags.
- **Bounded deadlines:**
  - per attempt: Flash 60 s, Pro 120 s, Pro 4K 180 s;
  - per request, including waits and 429 retries: 280 s, under the platform's 300 s.

## 4. Quality review records (1E.2)

### 4.1 Data model (`sql/21_quality_reviews.sql`, additive, RLS, **native staging only**)

**`image_quality_reviews`: one record per (user, asset, engine version)**
- `asset_id`:
  - matches `^(book-images|book-private)/<uuid>/<sha256>.(png|jpg|webp)$`;
  - the folder must be the caller's own (a check and the policy);
  - `image_sha256` must equal the hash in the id.
- `subject`: for example `page:3`, `final:3`, `sheet:pip` or `coloring:7`.
- `session_id`, optional: a picture-book session.
- `category`: `picture-book` | `coloring` | `cover` | `sheet`.
- Snapshots: `bible {id, version, fingerprint}` and `storyboard {…}`.
- `engine_version`.
- `findings` jsonb: an array of findings (below).
- `provenance` jsonb: from `ImageMeta`.
- `previous_review_id`: the record of the picture this one replaces (a correction or a redraw).
- `state`: `unreviewed` | `needs_review` | `approved` | `rejected` | `correction_requested`.
  - **The owner cannot write `state` directly** (column-level grants). Only the decision trigger changes it.

**`image_review_decisions`: append-only** (insert and select only; no update or delete grant)
- `decision`: `approve` | `reject` | `request_correction` | `review_again` | `override` | `annotate`.
- `finding_code`, `reason`, `annotation`.
- **A `before insert` trigger enforces the rules server-side:**
  - **approve** is refused while any *hard* automatic failure exists. Hard failures are technical failures such as an undecodable, empty or wrong-format picture; **artistic approval never bypasses them**.
  - approving with unresolved warnings or failed subjective items needs a **reason**;
  - an **override** of a finding needs a reason and cannot target a hard failure.
- The trigger then sets the review's `state`.

**Finding (jsonb)**
- `{ code, category, result, severity, method, message, evidence, hard?, observability?, human? }`
- `category`: technical | character | environment | object | editorial | coloring.
- `result`: not_evaluated | passed | warning | failed | needs_human.
- `severity`: info | minor | major | critical.
- `method`: automatic | heuristic | manual | not_evaluated.

### 4.2 Rules
- **Missing evidence is `not_evaluated`, never `passed`.** A manual item stays `not_evaluated` until a person records it.
- **Generation success is not editorial approval.** A picture's job status (`done`) and its review state are separate fields, in separate tables.
- **A different image gets its own record.** An approval never transfers to a different asset or hash: the record is keyed by asset and hash, and a corrected picture links back through `previous_review_id`.
- **Version invalidation:** the review keeps the Bible and storyboard versions it was made against. When the book's versions move on, the UI shows the review as **stale** and asks for a new review, keeping the old record.
- **Originals are never modified.** Overlays are drawn over a scaled copy, in the browser or in a report script.

### 4.3 Inspection route (`/api/quality-review`, no AI)
- Signed-in owner only, rate-limited (`aiCheck` bucket).
- Reads the asset from the caller's own folder and verifies the sha256.
- Decodes the picture:
  - PNG is decoded with Node's zlib (no new dependency);
  - JPEG and WebP get header-level checks only, and their pixel checks are reported `not_evaluated`.
- Runs the technical, editorial-heuristic and (for coloring) coloring checks and upserts the record.
- Manual findings and decisions already on the record are kept.
- **If `sql/21` is absent** (production), the answer still carries the findings, marked `persisted: false`. Nothing breaks.

## 5. Technical checks (1E.2), category-aware

**What is checked:**
- decoding and format (PNG, JPEG or WebP; anything else fails);
- measured pixel dimensions and aspect ratio against the requested ratio;
- requested versus delivered size tier: the tier comes from the pixels, so "4K" is never claimed from the request;
- empty or corrupt pictures (no decode, or near-zero variance);
- unexpected transparency (alpha below 255; for print categories);
- duplicates and near-duplicates (dHash Hamming distance against the book's other pictures);
- a uniform outer border or frame band;
- effective resolution (ppi) at the placed size.

**The ppi check** uses the real page placement: scale-to-cover into trim plus bleed, or the spread box.

| Category | Fail below | Warn below |
|---|---|---|
| Picture book (full-bleed colour) | 150 ppi | 300 ppi |
| Coloring (line art) | 200 ppi | 300 ppi |

These thresholds are preliminary, documented and configurable.

**What is not inferred:** aesthetics, identity or copyright.

## 6. Continuity and editorial review (1E.3)

**Expected checklist.** It is derived from the Bible and the storyboard scene:
- **Characters in the scene's cast:** identity, proportions, relative scale (for 2 or more characters), facial features, distinguishing marks (from the Bible's `fixed` and owned rules), clothing, accessories, the expected count and duplicates.
- **The location's canonical elements.**
- **Props:** presence and per-page state, from the Bible's prop states and the scene text.

**Observability** comes from the shot and camera:
- a small mark in a wide or establishing shot is **may be hidden**;
- a back or profile view may hide one side;
- the person can always mark an item **obscured**, which is **not** the same as **missing**.

**Every semantic item is `method: manual`.** Pixel statistics **cannot** identify a character, count scarf bands in arbitrary poses, recognise a particular lantern, or tell which anatomical ear is which. The UI says so.

**Vision reviewer.** A `VisionReviewer` interface is defined (inputs: the picture, references and checklist; outputs: suggestions with their own provenance, always shown as unverified). The only implementation in 1E is `notConfigured`, which returns `not_evaluated`. **No vision request is made.** No confidence score is ever shown that wasn't measured.

**Editorial checks:**
- **Accurate overlays:** trim, bleed, safe margin, text zone, subject zone and fold or gutter, all in **image pixels** after the real crop.
- **Heuristics (labelled as heuristics):**
  - text-zone edge density and luminance spread, compared with the whole picture ("busy background — check readability");
  - fold-band detail ("detail in the gutter — check nothing important sits on the fold");
  - outer-band detail ("content near the trim — check for clipping");
  - a uniform frame around a rectangular content region ("possible mock-up or framed picture"), which is the L4 case;
  - embedded typography: **manual only** (no OCR model).
- **Recommendation when the art cannot host text:** use a framed or "words outside the picture" layout, or a dedicated text page. The full layout engine is Phase 2.

## 7. Coloring-book checks (1E.4)

- **Profiles:**
  - Bold & Easy (ages 3–5);
  - Standard (6–8);
  - Detailed (9+, adult).

  Each profile has its own minimum stroke in **mm at print size**, the smallest region in **mm²**, the maximum region count, margins and frame policy.
- **Print size:** comes from the trim and the delivered pixels; it falls back to the pixel-relative 1B measures only when the page size is unknown.
- **Checks:**
  - colour;
  - grey shading;
  - background specks (isolated ink far from lines);
  - line weight;
  - solid black;
  - tiny regions;
  - enclosed and open regions (an indicator only);
  - frame;
  - margins;
  - edge clipping;
  - excessive detail;
  - duplicates (dHash across the book).
- **Thresholds:**
  - The existing 1B thresholds are **kept**.
  - The new physical ones are labelled **preliminary**.
  - Nothing is relaxed so that a rejected sample passes.
- **Fixtures:**
  - synthetic positives and negatives with known answers;
  - the real Bold & Easy v1 and v1-r2 kept as negatives;
  - **no human-approved real coloring page exists yet**, so nothing is "calibrated".
- **Bold & Easy keeps no approved preview.**

## 8. Review UX and correction (1E.5)

- **Where:** in the studio's drafts step, a **Review** button on each page opens a panel:
  - the picture with toggleable overlays;
  - the canonical references side by side;
  - previous and current pictures (draft vs final, before and after a change);
  - the findings, each with a plain explanation, its method and its evidence;
  - the expected-traits checklist (present / missing / obscured / wrong / not applicable);
  - notes;
  - Approve / Reject / Request correction / Review again.
- **Book level:** a progress strip (approved n/N, open items).
- **No single overall score** is shown.
- **Correction:** the selected findings become a **targeted instruction** in the page's Change in words field (for example "Pip's notch on HIS left ear …"). **Nothing is sent until the user presses Change**, which is the existing paid, credited, idempotent path.
- **The final-approval guard is for the professional workflow only:**
  - it applies to a book with an approved storyboard;
  - "Make the book" is **blocked** while any page is `rejected` or `correction_requested` or has a hard failure;
  - it shows a **warning** for unreviewed pages;
  - legacy books and draft export behave exactly as today.
- **Accessibility and languages:** EL/EN, light/dark, keyboard and screen-reader labels, the mobile layout.

## 9. Private export and share (1E.6), native staging only

- **Synthetic data:** a private picture (synthetic PNG) in `book-private/<alice>/…`, placed in alice's book as a token.
- **Checks:**
  - **owner PDF:** the private picture is rendered;
  - **bob**, who is not a member: cannot read the book or sign the object;
  - **share link** (signed out): `get_shared_book` returns the token only; the page shows the placeholder; no request to `book-private` succeeds;
  - **collaborators** (carol as editor, dave as viewer): the placeholder only;
  - **signed links:** expire, and are never stored in the book;
  - **PDF and share metadata:** contain no token, signed URL or storage path.
- **Process:** narrowly scoped fixes only. If something essential can't be fixed in the existing architecture, it is recorded as a **deployment blocker**.

## 10. Migration

`sql/21_quality_reviews.sql`:
- additive and idempotent (re-runnable);
- RLS-owned;
- the decision log is append-only;
- state is changed by trigger only;
- applied **only** to native staging (snapshot first);
- `00_ALL.sql` is rebuilt with `npm run sql:all`.

Never applied to production; earlier migrations are not edited.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Heuristics read as verdicts | Every heuristic finding says "heuristic", with its numbers; "readable" is never claimed |
| Tuning on the 13 benchmark images | The replay table reports, it doesn't train. Thresholds are set before the replay and not changed to make it look good |
| Process-local pacing on multiple instances | Documented. The per-user durable limit is in place; the shared scheduler is proposed |
| A 428 for legitimate retries annoys users | Only unknown outcomes need it. Refusals (429, 503, 4xx) retry as before |
| Memory when decoding a 4K PNG on the server (≈ 67 MB RGBA) | The decode is bounded to ≤ 17 Mpx. Statistics run on a subsampled grid |
| Mock E2E harness lacking the new ledger query | The query tolerates a non-array answer (counts 0) |

## 12. Acceptance criteria

1. **No paid request** of any kind during 1E (verified by the egress guard and the gate logs).
2. **Failures:** an unknown outcome is never retried or redirected to another provider without explicit authorization; a 429 is never shown as exhausted credit.
3. **Reviews:** they are tied to an asset and its hash. An approval cannot attach to a different image, and hard technical failures cannot be approved away.
4. **Overlays** are verified numerically against the real placement, including a non-matching aspect ratio and a spread.
5. **Coloring checks** pass the synthetic fixtures with known answers and keep the real rejected samples rejected.
6. **Private assets** never leak through share, collaborator or PDF paths on staging.
7. **Existing suites:** unit, SQL and E2E pass. The legacy workflow is unchanged.
8. **Reporting:** executed, mocked, skipped and blocked tests are reported separately in `phase-1e-report.md`.
