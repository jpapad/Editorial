# Pagewright 2.0 — Phase 1C report: Visual Style Bible engine

Branch `pagewright-phase1a`. Nothing committed, pushed, merged or deployed. **Zero paid AI calls**: every AI provider is mocked, and the network guards block anything else.

> Status: **complete — awaiting approval**. Phase 1D and 1E were not started.

## Executive summary
- **What was built:** a versioned Visual Style Bible (identity, characters, places, objects, continuity) attached to picture books.
  - Drafts plus immutable approved versions (`sql/19`), series reuse with per-book overrides, session resume, and an explicit "apply newer version".
  - One deterministic prompt order: safety and coloring rules, then style, identity, the entities on the page, approved variations, and the page itself.
  - References are picked by stable id within model limits. Missing ones are reported and never replaced.
- **Legacy books are byte-identical:** a golden test covers 8200 pre-1C prompts.
- **Security:** ownership and fingerprints are checked server-side before any fetch. Only asset ids are stored, never signed URLs. Results stay private.
- **Validation:** tsc, lint and build are clean. Unit 968, E2E 728, staging integration 186, SQL — all passing, with zero paid calls.
- **Not proved:** *visual* consistency of real pictures. Only *prompt and reference* consistency is proved deterministically, because no paid calls were made.

## Checkpoint 1C.0 — test safety (paid calls in tests) — DONE

### What was wrong
The E2E suite runs against a dev server that may hold real provider credentials. Several tests let the page call paid AI routes without mocking them:

| Test | Unmocked route | Answered before by | Risk |
|---|---|---|---|
| `kid-groups` | `/api/tts` | the real server; **TTS needs no sign-in by design** (children on /kids) | real Google TTS calls if the dev server had credentials |
| `kids-coloring` | `/api/tts` | same | same |
| `story-library` | `/api/tts` (found by the new guard) | same | same |
| `book-from-description`, `story-library`, `story-niche` | `/api/check-page` | the real server: 401 (a mocked session isn't a real sign-in) | none in practice: auth fails before Google |
| `ai-studio` | `/api/generate-line-art` | the real server: 401 (signed out) | none in practice: auth fails first |

### What changed (tests only; production code untouched)
- **Explicit mocks.** Each case above now has an explicit mock answering exactly as the server did: 503 "voices aren't set up" for TTS (the app then uses the browser voice, which the tests check), and 401 for the signed-in routes.
- **A guard for all E2E tests** (`tests/e2e/harness.mjs` `launch()`):
  - Every browser context answers the 18 paid AI routes and the 2 Stripe routes with 503 unless the test mocks them.
  - An unmocked call is **never forwarded to the server** and fails the test ("no unmocked paid API call").
- **A network guard for every unit test** (`tests/run-unit.mjs`):
  - Each unit file runs with `tests/staging/egress-guard.cjs` preloaded, so only loopback connections are allowed.
  - A blocked outbound attempt, or a file where the guard didn't load, fails the run.

### Validation
| Run | Result |
|---|---|
| Unit, under the network guard | 42/42 files, 883 PASS; guard loaded in 122 processes; 0 outbound attempts |
| Focused E2E (kid-groups, kids-coloring, kids-pwa, picture-book) on isolated staging | 4/4 files, 91 PASS; TTS answered by the mock; 0 TTS requests reached the server |
| Full E2E with the guard on staging | 52/56: the 4 failures were **only** the guard finding the unmocked calls above (all their other checks passed) |
| The 6 affected files after the explicit mocks | 6/6 files, 63 PASS; 0 calls blocked |
| Staging egress log over these runs | 0 new outbound attempts |

### Historical billing observation (unresolved)
- Earlier rounds ran the E2E suite against the normal `npm run dev`. Its environment may hold real Google credentials.
- In those runs, `kid-groups`, `kids-coloring` and `story-library` most likely sent a few **real Google Text-to-Speech requests**:
  - short phrases;
  - per-IP rate-limited;
  - cached in memory after the first.
- Per the brief, Google Cloud billing was **not** queried. The amount is unknown but bounded by a handful of short phrases per run.
- It is recorded here as unresolved. It can be checked in the Cloud console's Text-to-Speech usage when convenient.
- Note for later (not changed in 1C): `/api/tts` is deliberately open to signed-out use (children's pages). Its only protections are the per-IP rate limit, the length bound and the cache.

## Checkpoint 1C.1 — architecture and data model — DONE
- `docs/pagewright-2/phase-1c-plan.md` was written **before** any code. §10 lists where the build differs from the plan.
- 1C reuses the existing pieces:
  - the 1B `StyleSnapshot`;
  - the cast ids and model sheets;
  - `book_series.look`;
  - the session (sql/17);
  - `serverAssets` ownership;
  - the job ledger;
  - `ImageMeta`.
- There is **no** parallel book model, style engine, character engine or image pipeline. The Bible only changes what one existing `/api/picture-book-art` call contains.
- Golden safety net: before any change, 8,200 legacy prompts were captured. They cover every style, every age, plain and frozen styles, and every shot × layout × text place for sheets, pages and finals. They are kept as group digests in `tests/unit/fixtures/legacy-prompts-before-1c.json` and re-checked by `tests/unit/visual-bible.test.mts`.

## Checkpoint 1C.2 — persistence and versioning — DONE
- `src/lib/visualBible.ts` is pure, shared by browser and server. It holds:
  - the types and cleaning;
  - stable ids;
  - a deterministic 64-bit fingerprint;
  - freezing and book overrides;
  - entity selection and the reference plan.
- `sql/19_visual_bibles.sql` adds:
  - `visual_bibles`: the draft, RLS owner-only; it can only be linked to the user's own series;
  - `visual_bible_versions`: immutable, select-only for users;
  - `approve_visual_bible`: security definer, `search_path=''`, row lock.
  - `00_ALL.sql` was regenerated and `sql/README.md` updated.
- `src/lib/visualBibles.ts` is the client store. Everything read back is cleaned, and its fingerprint recomputed.
- The session gains `setup.bible` (a frozen snapshot) and `setup.bibleOverrides`. Old sessions parse to `null`.
- The series look gains `bible: {id, version}`.
- **Staging (native, loopback only):**
  - 19 applied, then applied again: no error, and the schema fingerprint is identical (`16bd55b709194efb`).
  - Existing rows unchanged: books 2, series 0, styles 4, sessions 1, jobs 32, users 5.
  - New snapshot `snapshots/04-after-19.dump`.
  - The first application showed Supabase's default grants (truncate, trigger, references, and the anon role). The migration now revokes them all and grants only what is used. Re-applied and verified.

## Checkpoint 1C.3 — editor — DONE
- `src/components/studio/screens/VisualBibleEditor.tsx` opens from the picture-book studio and is optional; the default is "None — the style alone".
  - Tabs: Identity · Characters · Places · Objects · Continuity · References. Keyboard: arrow keys move between tabs, and Escape closes only the editor.
  - Add/remove entries. Stable ids come from the name and are never derived from position.
  - Approved state changes from a page on, and exceptions for some pages.
  - References are added from the book's model sheets or by upload (existing `uploadBookImage`) and **stored as storage ids**. Each picture belongs to one entry, has an approval tick, and a private picture is shown through a short-lived signed link that is never stored.
  - Advice for thin entries.
  - **Preview**: the exact prompt for a sample scene. No AI call, nothing charged.
  - Save draft, and Approve as version N.
- **Studio integration:**
  - choose a Bible (each one's latest approved version);
  - "Changes for this book only": leave entries out, extra rules; stored in the book, never in the Bible;
  - during the book, a status line shows "Visual Bible: … · version N". When a newer one exists: "Version M is available — Apply version M", **explicit only**;
  - Save as a series keeps `{id, version}`.
- Existing components and tokens; light/dark; Greek and English (121 new Greek strings, 0 missing); 390 px phone.

## Checkpoint 1C.4 — prompt and reference integration — DONE
- `src/services/bibleArt.ts` `composeBibleArt()` builds the prompt in a fixed hierarchy:
  1. mandatory rules: no text, children's safety, coloring rules when the category is coloring;
  2. the approved style;
  3. the Bible's identity and continuity;
  4. the entities in this picture, by id;
  5. approved variations for this page;
  6. the page itself;
  - then the reference map. An explicit line says the earlier section wins.
- `/api/picture-book-art` has a separate branch used **only** when `bible` is sent:
  - the version must be approved and the user's own, and the fingerprint must match the database;
  - every selected picture must be in the user's folder, checked before anything is fetched;
  - an unreadable picture is reported (`missingReferences: ["moss:unavailable"]`) and never replaced;
  - a private picture gives a private result;
  - the request hash adds `bible:<id>:<version>:<fingerprint>`, but only when a Bible is present;
  - `meta` records `bible`, `promptVersion: pb-bible-2026.12.1`, `missingReferences` and `droppedReferences`.
- **Model limits**, checked against Google's documentation on 2026-12-18:
  - Gemini 3 Pro Image takes up to 14 images per prompt; the final sends the draft plus 13.
  - Gemini 2.5 Flash Image works best with at most 3. The app already sends up to 5 sheets, so 5 stays the draft ceiling, and more than 3 is flagged in the manifest.
  - Drop priority: each entity's first picture is kept before any extra one.

## Checkpoint 1C.5 — benchmark and validation — DONE (results below)

### Benchmark — synthetic and deterministic (`tests/unit/visual-bible-benchmark.test.mts`)
**What it is:** an original story with these elements, over 6 scenes from morning to night:
- Pip, a small fox with a striped teal scarf and a notched ear;
- Moss, a hedgehog;
- Wren, a bird with **no** picture;
- Bramble Cottage, Buttercup Meadow and Pebble Creek;
- the Glow Lantern, lit from page 4;
- an approved exception (muddy paws on page 3) and an **unapproved** one (Pip without his scarf on page 5).

The prompts and manifests are in `docs/pagewright-2/benchmark/phase-1c/`: `manifests.json` and `scene-N-draft-prompt.txt`. The whole set has the digest `bac7f1d9ce5994f3`, identical on every run.

| Page | Characters | Place | Objects | References sent (draft) | Reported |
|---|---|---|---|---|---|
| 1 | pip | cottage | — | pip:sheet, pip:scarf, cottage:front, cottage:night | — |
| 2 | pip, moss | meadow | kite | pip:sheet, pip:scarf, moss:turnaround, meadow:wide | — |
| 3 | pip | creek | — | pip:sheet, pip:scarf | approved exception "muddy paws" |
| 4 | moss, pip | — | lantern | moss, pip:sheet, pip:scarf, lantern | lantern "lit" from page 4 |
| 5 | pip | meadow | lantern | pip:sheet, pip:scarf, meadow, lantern | lantern "lit"; the unapproved exception **not** used |
| 6 | pip, moss, wren | cottage | lantern | 5 (the draft limit) | 1 dropped (cottage:night); **wren missing**, nothing substituted |

**Checked (19 assertions, all pass):**
- Pip's description line is byte-identical on all 6 pages, and his sheet goes with every page he is on.
- Every reference belongs to the entity it is sent for. Pip's rejected picture is never sent. Wren is reported missing, with no stand-in.
- The cottage and the lantern lines are identical wherever they appear. The "lit" state starts at page 4.
- Irrelevant pictures are absent. The limits hold.
- Editing the reusable Bible (v2) leaves the frozen v1 prompts unchanged. Only an explicitly applied v2 changes them, with a new version and fingerprint.
- A resumed session gives byte-identical prompts.

**What it is not:**
- These are **deterministic prompt and reference consistency** checks. No picture was drawn (0 paid calls).
- Whether a model actually draws Pip the same on every page — **visually verified AI consistency** — has **not** been measured. That needs a paid, human-reviewed run, which was not authorized.

**Found by the benchmark and fixed:**
- The Bible's general typography rule ("keep the top quarter calm for the title") contradicted a page whose words go at the bottom.
- It now applies to the cover only.

### Example: page 4, the start of section 4 (full text in `benchmark/phase-1c/scene-4-draft-prompt.txt`)
```
4. In this picture:
- [moss] Moss (friend): round hedgehog, age older; … wears a yellow raincoat; with a tiny satchel; …
- [pip] Pip (hero): small red fox, age young; … wears a teal knitted scarf with three cream stripes; … never changes: the notched left ear; the striped teal scarf. …
- Object — [lantern] Glow Lantern (magical): a small brass lantern with a round glass belly and a curled handle. …
5. Approved variations for this page:
- [lantern] Glow Lantern from page 4: lit, glowing warm amber
…
References:
- Attached pictures, in this order: image 1 — Moss [moss], reference: turnaround; image 2 — Pip [pip], model sheet; image 3 — Pip [pip], reference: scarf close-up; image 4 — Glow Lantern [lantern], prop reference: unlit.
- Use each attached picture only for the one character, place or object it names; never copy its layout, background or pose.
```

### Conflict resolution (deterministic)
- **Order:** sections are emitted in fixed order, and the prompt says the earlier one wins. For example, the style's medium (watercolor) wins over a Bible "Medium: gouache".
- **Unapproved items:** an unapproved state, exception or reference is never emitted.
- **Excluded entities:** a book's `exclude` removes the entry from that book only. The character is then drawn from its cast look.
- **Coloring:** with the `coloring` category, colors, palette, lighting and texture are removed, and the coloring rules come first and last.

## Security and privacy validation
| Check | Where | Result |
|---|---|---|
| Another user's Bible version (id + version + content) | staging route | 400, no provider call, no charge |
| Content edited after approval (fingerprint ≠ the stored version's) | staging route | 400 |
| Unapproved or local Bible | staging route | 400 |
| A Bible pointing at another user's picture, in either direction | staging route | 400 **before anything is fetched** |
| A model sheet from another user's folder | staging route | 400 |
| URLs or signed links as references | unit | refused by cleaning; only storage ids are kept; no URL is stored in a Bible (E2E) |
| A private Bible picture | staging route | private result, signed link only; public link fails; bob can't download it |
| Approved versions: update, delete or direct insert | SQL (PGlite) and staging PostgREST | refused; version 1 unchanged |
| 5 simultaneous approvals | staging Postgres | versions 1–5, none lost or duplicated |
| Linking a Bible to another user's series | SQL and staging | refused |
| Bibles, versions and sessions of other users | SQL and staging | invisible (RLS) |
| A child photo with a Bible | staging route | refused; the photo feature stays **off** |
| Share links and PDF export | — | **not affected**: a Bible lives in `visual_bibles` and in the session, never in `books`, so `get_shared_book` and export never see it. The outstanding **private PDF export and share-link validation remain production deployment blockers** until verified, as before. |

## Database changes
- One new migration, `sql/19_visual_bibles.sql`: additive, re-runnable, RLS on both tables.
- No existing table, policy or function was changed, and no historical migration was rewritten.
- Applied **only** to the native local staging (`pagewright-staging-native`, loopback). **Never production.**

## Limitations
- **Visual consistency of real pictures is unmeasured** (no paid calls). Only prompt and reference determinism is proved.
- **Only picture books are wired.**
  - The coloring-category composer exists and is unit-tested, but the coloring and line-art routes don't use Bibles yet.
  - The style-library "fix pictures" route (`/api/edit-picture`) doesn't use Bibles.
- **The planner path** gives the Bible's characters to the story planner as its known cast (stable ids).
  - Places and objects are matched from each page's scene text: whole words of their names or of the words given for them.
  - Pages have no explicit place/object picker yet; the route accepts `page.location` and `page.props`, but the UI doesn't set them.
- **Editing scope:**
  - The Bible can be edited from the studio's first step only. During a book, a newer version can be **applied**, not edited.
  - A Bible can't be duplicated into a new one yet.
- **Model limits** are Google's documented figures as of 2026-12-18. Flash's "best with ≤3" is a recommendation: the app keeps its existing 5-sheet ceiling and flags more than 3.
- **Pre-existing, not changed:** on a 390 px phone the library page behind the studio is 806 px wide (measured before the studio opens). The studio and the Bible editor themselves fit.

## Non-regression (final run, sequential, bounded timeouts)

The run script is `nr-1c.sh`. Free disk stayed at about 14 GB throughout, above the 10 GB stop line.

| Check | Result |
|---|---|
| `tsc --noEmit` | rc=0 |
| `npx eslint src tests scripts` (project scope) | 0 errors, 2 pre-existing warnings |
| i18n coverage | 0 missing Greek strings (1656 keys) |
| Unit (`npm test`, egress guard preloaded) | 44/44 files, **968 PASS**; the guard loaded in 129 processes, 0 blocked |
| SQL static checks (`tests/sql.test.mjs`) | ALL PASSED (170) |
| Staging: `integration-bible` | **47/47** |
| Staging: `integration-routes` | **54/54** (first attempt hit the 10/min image rate limit right after int-bible; rerun clean) |
| Staging: `integration-api` | **85/85**, run twice |
| E2E (all files, paid-API guard on) | 57/57 files, **728 PASS, 0 FAIL** |
| `next build` | rc=0, 37/37 static pages |

Notes:
- A bare `npx eslint` also lints the git-ignored `ds-bundle/`, `ds-dist/` and `.ds-sync/`. Those have 14 errors from 1 Oct, unrelated to this work.
- **Two `integration-api` checks were made rerun-safe. They were not weakened.**
  - "bob sees none of alice's styles" now asserts that every row bob sees is bob's own, and that alice has rows.
  - The favourites section first removes alice's own two favourites, as alice.
  - Before these fixes, the checks failed only on a second run against the same staging data.
- **Egress log** (staging Next and the tests):
  - 69 calls were sent to the local mock: 62 Vertex, 4 TTS, 3 OAuth.
  - 2 `registry.npmjs.org` fetches by Next itself were **blocked**.
  - No real outbound AI traffic.

## Screenshots (`tests/e2e/.output/`)
- `visual-bible-editor.png`: the editor, light, desktop.
- `visual-bible-references-dark.png`: the references tab, dark.
- `visual-bible-setup-el-dark-mobile.png`: studio setup with a Bible, Greek, dark, 390 px.
- `visual-bible-editor-el-dark-mobile.png`: the editor, Greek, dark, 390 px.

## Files changed in 1C

**New files:**
- Code:
  - `src/lib/visualBible.ts`
  - `src/lib/visualBibles.ts`
  - `src/services/bibleArt.ts`
  - `src/components/studio/screens/VisualBibleEditor.tsx`
- Database: `sql/19_visual_bibles.sql`
- Tests:
  - `tests/unit/visual-bible.test.mts`
  - `tests/unit/visual-bible-benchmark.test.mts`
  - `tests/unit/fixtures/fox-bible.ts`
  - `tests/unit/fixtures/legacy-prompts-before-1c.json`
  - `tests/staging/integration-bible.test.mts`
  - `tests/e2e/visual-bible.test.mjs`
- Docs:
  - `docs/pagewright-2/phase-1c-plan.md`
  - this report
  - `docs/pagewright-2/benchmark/phase-1c/`

**Modified:**
- Code and data:
  - `src/app/api/picture-book-art/route.ts`
  - `src/services/pictureBook.ts` (exports only; output unchanged)
  - `src/components/studio/screens/PictureBookDialog.tsx`
  - `src/lib/imageAsset.ts`
  - `src/utils/pictureBookSession.ts`
  - `src/lib/bookSeries.ts`
  - `src/lib/pictureBookArt.ts`
  - `src/types/database.ts`
  - `src/lib/i18n-el.ts` (121 strings added, none removed)
  - `sql/00_ALL.sql`
  - `sql/README.md`
- Tests:
  - `tests/sql.test.mjs`
  - `tests/e2e/mockSupabase.mjs`
  - `tests/staging/mock-providers.mjs`
  - `tests/staging/integration-api.test.mjs`
  - `tests/unit/production-reliability.test.mts`
- 1C.0 test-only mocks and guards:
  - `tests/e2e/harness.mjs`
  - `tests/run-unit.mjs`
  - the E2E tests `kid-groups`, `kids-coloring`, `ai-studio`, `book-from-description`, `story-niche` and `story-library`

**Not changed:**
- Production TTS and image behaviour
- Environment files
- Feature flags (child photo stays **off**)

## Remaining production deployment blockers
1. **Private PDF export and share-link validation:** still outstanding, carried over from 1B. Must be verified before any deployment.
2. **`sql/17`–`sql/19` are not on production.** They were applied only to the local native staging.
3. **Bold & Easy (R15)** is still open from earlier phases.
4. **Historical TTS billing observation (1C.0)** is unresolved. Google Cloud billing was not queried, as the brief required.
5. **Visual consistency is unmeasured.** It needs an explicitly authorised, budgeted paid benchmark before it can be claimed.

## Recommendations for 1D (not started)
- **Authorised paid benchmark:** run the 6 fox scenes once, with a fixed count and budget, and score character, place and object consistency by eye and with a rubric.
- **Places and objects per page:** add an explicit picker to the page editor. The route already accepts `location` and `props`.
- **Extend Bibles beyond picture books:**
  - wire them into the coloring and line-art routes, using the existing `category: "coloring"` composer;
  - wire them into `/api/edit-picture`.
- **Editing:**
  - allow a Bible to be duplicated or forked;
  - add a diff view between versions.

## Stop condition — verified
- **Staging stopped with its data kept** (`down.sh`).
  - All 15 staging ports are closed (API, DB, auth, storage, staging Next :3001, mock :4599 and the rest), and no stack processes remain.
  - Free disk: 14 GB.
- **The user's dev server is back** on :3000 (`npm run dev`) and answers HTTP 200.
- **Repository:**
  - Branch `pagewright-phase1a`, HEAD `4963d68`; `main` is still `a76f4df`.
  - No commit, push, merge, PR or deploy. No stash.
  - The tracked diff fingerprint is now `365634da175607bb`. It was `b5ad4f98954e2270` before 1C; the change is the 1C edits listed above.
- **Environment files are unchanged** (hashes computed without printing values): `.env.local` `b9407e21af60786a`, `.env.local.example` `7d1d1a96f6d93543`.
- **Child photo is off:** `photoHero` defaults to `false`, and `.env.local` doesn't set it.
- **Zero paid AI calls.**
