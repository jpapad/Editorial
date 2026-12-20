# Pagewright 2.0 Digital Edition: release plan

Status: **prepared, not executed.** Nothing has been committed, pushed, migrated or deployed. Every step below needs the owner's go-ahead. Branch `pagewright-phase1a`, HEAD `4963d68`.

## 1. Review of the uncommitted work

**The change set:**
- 48 modified files: +3731 / −287.
- 92 untracked paths:
  - application code;
  - SQL 17–23;
  - tests and staging harness;
  - docs;
  - `public/style-previews/`.
- No changes to `package.json`, `package-lock.json`, `next.config.ts`, `AGENTS.md` or `CLAUDE.md`. No new dependencies.

**Secrets scan** (the whole diff plus every untracked text file, about 2.9 MB):
- No API keys, JWTs, service-role keys, private keys, tokens or personal paths.
- The only match is a key pair a mock test generates at runtime (`tests/staging/integration-api.test.mjs`, `generateKeyPairSync`): disposable, not a credential.
- The benchmark ledgers (`*.jsonl`) hold call metadata only (model, tokens, cost, sha) from local staging.

**Leftovers:**
- No `console.log` or `debugger` statements, `.only` tests, TODOs, staging URLs or debug scripts in `src/`.
- Temporary test files were already removed.

**Generated files:**
- `sql/00_ALL.sql` is byte-identical to what `npm run sql:all` produces from the 24 numbered files.
- `.next/`, `tests/e2e/.output/` and `.DS_Store` are ignored already.

**Should not enter the repository: the benchmark renders.**
- `docs/pagewright-2/` is **464 MB**, almost all of it PNG renders and PDFs under `benchmark/`. No single file is over 24 MB.
- Keep them in an archive outside git: a local zip, or an attachment to the PR or a release.
- Add to `.gitignore` (tested with a temporary excludes file; the untracked set drops to 223 files, 8.3 MB):

  ```gitignore
  # Pagewright 2.0 benchmark renders and PDFs: archived outside the repository
  /docs/pagewright-2/benchmark/**/*.png
  /docs/pagewright-2/benchmark/**/*.pdf
  !/docs/pagewright-2/benchmark/bold-easy-coloring@v1.png
  !/docs/pagewright-2/benchmark/bold-easy-coloring@v1-r2.png
  !/docs/pagewright-2/benchmark/magical-watercolor@v1.png
  !/docs/pagewright-2/benchmark/cinematic-3d@v1.png
  ```

  The four kept PNGs are:
  - `bold-easy-*`: unit tests read them (`coloring-check`, `quality-continuity-coloring`), and without them those checks are silently skipped;
  - the two approved originals, which `public/style-previews/manifest.json` points to.

  All text files under `benchmark/` (manifests, prompts, plans, ledgers; about 0.7 MB) stay in the repository: `tests/unit/rule-scoping` reads `phase-1c/manifests.json`.

**Kept on purpose:** `public/style-previews/` (0.4 MB) includes the two rejected Bold & Easy previews. The manifest marks them rejected, and an E2E test proves they are never shown. They are reachable only by their public URL and are not private data. Moving them is optional and not a blocker.

## 2. What the release contains (all accounted for)

| Area | Contents |
|---|---|
| Application | Phases 1A–1E: reliability, style library, Visual Bible, art direction, quality review, private pictures. Phases 2 and 2.1: editorial engine and themes. Phase 3: digital PDF. |
| SQL | 17–23, plus the `sql/README.md` entries and the regenerated `00_ALL.sql` |
| Tests | unit (57 files), SQL (219 checks), E2E (58 files), `tests/staging/` (run only on the local staging stack), `tests/tools/pdf-verify.swift`, `tests/fixtures/commissioner-greek.woff2` (OFL) |
| Docs | Every phase report, `migration-guide.md`, `private-share-security-release-plan.md`, this plan |

The last full validation (Phase 3, unchanged code since):

| Check | Result |
|---|---|
| tsc | 0 errors |
| ESLint | 0 errors |
| Unit | 57/57 |
| SQL | 219 |
| Build | OK |
| Staging | editorial 133, api 85, private-export 30, styles 15 |
| E2E | 58/58 |

Do not repeat the suites unless the merge with `origin/main` (step 2) changes code.

## 3. Migrations 17–23

All seven are **additive and idempotent** ("safe to re-run"). The current app (main) keeps working against the new schema, and the new app keeps working before they run (it falls back and says so). No existing row is changed or deleted.

| # | Adds | Depends on | Notes |
|---|---|---|---|
| 17 | `picture_book_sessions`, `ai_image_jobs`, the **private** bucket `book-private` with 3 own-folder policies on `storage.objects` | 00 (`books`) | The bucket is `public = false`. |
| 18 | `user_styles`, `style_favorites` | — | |
| 19 | `visual_bibles`, `visual_bible_versions`, `approve_visual_bible()` | **16** (`book_series`) | Versions are immutable (no update grant). |
| 20 | `art_direction_versions`, `approve_art_direction()` | **17** | Immutable. |
| 21 | `image_quality_reviews`, `image_review_decisions`, 2 trigger functions | **17** | Decisions are append-only. |
| 22 | `redact_private_refs()`, and **replaces** `get_shared_book` (04) and `kid_book` (10) | 04, 10 | **Privacy fix.** Same output shape; private references become one fixed all-zero token. |
| 23 | `books.design jsonb` (nullable) | 00 | Null means the book looks exactly as before. |

User-owned rows cascade on user deletion, the same as the existing tables.

**Run 17 → 23 one at a time, in order. Do not use `00_ALL.sql` on production:** it re-runs 00–16 too. That is harmless, but it isn't needed and makes failures harder to read.

### SQL 22 and private pictures
- **Production exposure today: none** (see `private-share-security-release-plan.md`):
  - main has no `book-private` bucket and no `pw-private:` tokens;
  - the only producer of private pictures, the photo-hero book, is **off** (`NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` unset).
- Rule: **22 must be live before any private picture can exist.** Running the database step before the app deploy guarantees this.
- The client fixes (no snapshots of private pages for collaborators or templates; owner-only signed links; no references in PDF metadata) ship with the app.
- The share link and the classroom view already strip thumbnails.

## 4. Execution order (each numbered step waits for authorization)

1. **Local preparation** (no remote access):
   - apply the `.gitignore` lines from §1;
   - archive the benchmark renders outside git, e.g. `tar czf ~/pagewright-2-benchmark-<date>.tgz docs/pagewright-2/benchmark`.
2. **Integrate main** (read-only remote step):
   - `git fetch origin`. My local `origin/main` is stale from 7 Nov; PR #4 is already merged on GitHub.
   - `git merge origin/main` into `pagewright-phase1a`, and resolve any conflicts.
   - If application code changed: tsc, ESLint, unit, SQL and build once. E2E only if the merge touched the editor, export or studio.
3. **Local commits.** Files are grouped by type, because shared files (`EditorShell.tsx`, `i18n-el.ts`, …) changed in several phases and can't be split by phase without partial staging:
   1. `Database: migrations 17–23 (sessions, styles, Visual Bible, art direction, quality reviews, private-share redaction, book design)`: `sql/*`, `tests/sql.test.mjs`.
   2. `Pagewright 2.0: studio reliability, style library, Visual Bible, art direction, quality review, private pictures, editorial themes and digital PDF`: `src/**`, `public/style-previews/**`, `scripts/**`.
   3. `Tests: unit, E2E and local-staging suites for Pagewright 2.0`: `tests/**`.
   4. `Docs: Pagewright 2.0 reports, migration guide, privacy and release plans`: `docs/**` (lean set) and `.gitignore`.

   Commits 1–2 build on their own; the suites pass at commit 3.
4. **Push and open the pull request:**
   - `git push -u origin pagewright-phase1a`;
   - open a pull request to `main`, review it, and wait for CI.
   - ⚠️ The Vercel **Preview uses the production Supabase project**. A preview build runs against the production database before the migrations, which is safe because the app falls back. Do not create test data there, and keep `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` unset in the Preview environment too.
5. **Back up production:**
   - Supabase backup or PITR snapshot, plus `pg_dump` of schema and data;
   - a listing (and ideally a copy) of the storage buckets;
   - save the current function definitions for the 22 rollback: `select pg_get_functiondef('public.get_shared_book(uuid)'::regprocedure); select pg_get_functiondef('public.kid_book(uuid,uuid)'::regprocedure);`.
6. **Verify the production schema before migrating.**
   - Expected present (00–16):
     ```sql
     select to_regclass('public.book_series')   is not null as has_16,
            to_regclass('public.page_library')  is not null as has_15,
            to_regproc('public.record_ai_text_spend') is not null as has_14,
            to_regproc('public.ai_credit_summary')    is not null as has_13,
            to_regproc('public.kid_book')        is not null as has_10,
            to_regproc('public.get_shared_book') is not null as has_04;
     ```
   - Expected absent (17–23):
     ```sql
     select to_regclass('public.picture_book_sessions'), to_regclass('public.user_styles'),
            to_regclass('public.visual_bibles'), to_regclass('public.art_direction_versions'),
            to_regclass('public.image_quality_reviews'), to_regproc('public.redact_private_refs'),
            (select count(*) from information_schema.columns where table_schema='public' and table_name='books' and column_name='design') as has_design,
            (select count(*) from storage.buckets where id='book-private') as has_private_bucket;
     ```
   - **Stop** if anything in 13–16 is missing (19 needs 16; the app needs 13–16): apply the missing ones first, in order.
7. **Run the migrations.** In the SQL editor, run 17, 18, 19, 20, 21, 22, 23 one at a time. After each, re-run the matching line of step 6 and expect it to be present. Then:
   - `select id, public from storage.buckets where id='book-private'` returns `false`;
   - there are 3 `%private pictures%` policies on `storage.objects`;
   - `select public.redact_private_refs('{"src":"pw-private:book-private/22222222-2222-4222-8222-222222222222/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png"}'::jsonb)` returns the all-zero token. It needs a real-shaped token (user UUID / 64-hex sha), not a short example;
   - `select relrowsecurity from pg_class where relname in ('picture_book_sessions','user_styles','visual_bibles','art_direction_versions','image_quality_reviews','image_review_decisions')` is true for all.
8. **Deploy the application:**
   - confirm the production env: `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` **unset or 0**, and no other new variables are required;
   - merge the pull request, so Vercel deploys production.
9. **Production smoke tests** (a test account; no paid AI calls unless separately authorized):
   - sign in and out; the library opens; an existing book opens and looks unchanged;
   - create a book and add text; autosave; reload; **apply a theme**, reload, and the design is kept (23);
   - **Export digital PDF** (EL): the count is the real page count, the progress shows, the file downloads, Greek text can be selected and found, and the size is a few MB;
   - a book with **bleed** still goes through print preflight;
   - a share link to a book opens for a signed-out viewer; a classroom view opens;
   - the style gallery shows the approved previews and never the rejected ones;
   - the picture-book studio opens and a saved session resumes (17), without generating;
   - the quality-review panel loads (21); the admin credit counter loads;
   - no console errors; a 390 px phone has no sideways scroll.
10. **Watch** the error log (`app_errors`, sql/12) and the AI spend counter for 24–48 h.

## 5. Rollback

- **Application (first choice):** promote the previous Vercel production deployment. The new schema is backward compatible, so the database stays as it is and nothing is lost.
- **Single migration, only if it misbehaves.** Reverse order; each step drops that feature's data:
  - **23:** `alter table public.books drop column if exists design;` (loses saved designs; the pages keep their resolved look).
  - **22:** re-run the definitions saved in step 5, then `drop function if exists public.redact_private_refs(jsonb);`. ⚠️ This re-opens the share-link disclosure, so do it only while no private picture exists (photo-hero off).
  - **21:**
    ```sql
    drop table if exists public.image_review_decisions, public.image_quality_reviews;
    drop function if exists public.image_review_decide(), public.image_quality_review_guard();
    ```
  - **20:**
    ```sql
    drop table if exists public.art_direction_versions;
    drop function if exists public.approve_art_direction(uuid, jsonb, text);
    ```
  - **19:**
    ```sql
    drop table if exists public.visual_bible_versions, public.visual_bibles;
    drop function if exists public.approve_visual_bible(uuid, jsonb, text);
    ```
  - **18 and 17:** see `migration-guide.md` §Rollback. Drop the `book-private` bucket only if it is empty.
- **Full restore** from the step-5 backup only as a last resort: it loses everything written after the backup.

## 6. Limitations and blockers

**Genuine blockers. Each is an authorization or verification step, not a code defect:**
1. Owner authorization for steps 1–10. Nothing may run without it.
2. **The local view of `origin/main` is stale.** PR #4 is merged on GitHub. Fetch, merge and re-check before the push (step 2).
3. **Production schema state is unverified.** Running 17–23 requires 13–16 to be present (step 6). It can only be checked with production access.
4. A **production backup**, including the saved definitions of `get_shared_book` and `kid_book`, must exist before step 7.

**Known limitations, not blockers. Documented and accepted in the phase reviews:**
- **Pictures:** character continuity and the Bold & Easy coloring style are unresolved; Bold & Easy is hidden, and its previews are rejected and never shown. F6 was not retried. Quality review relies on manual checklists (no vision reviewer).
- **Digital PDF:**
  - the fonts are fetched from Google at export time; offline, the text becomes pictures and the dialog says so;
  - legacy books set in system fonts export that text as pictures;
  - weights of one variable family share a font name in a reader's font list;
  - the side panel still lists print checks for a digital book, as information only.
- **Operations:**
  - photo-hero stays off (child-photo feature disabled);
  - Vercel Preview shares the production database (an operational caution, see step 4);
  - `/api/tts` is open to signed-out use by design (pre-existing; watch the spend).
- Passing tests show structure, privacy and layout rules, not artistic quality. That was covered by the human visual reviews.

## 7. How this plan was checked (locally, no remote access)
The step-6 pre-check, the step-7 post-checks, `pg_get_functiondef` for the 22 rollback, and the rollback SQL for 19, 20, 21 and 23 (followed by re-applying the migrations) were run on PGlite, the in-process Postgres the SQL suite uses, with a minimal `storage` stub:
- **With 00–16 only:** every "present" check is true and every 17–23 check is absent.
- **After 17–23:**
  - all objects exist;
  - `book-private` has `public = false`, with 3 policies;
  - a real-shaped private token is redacted to the all-zero token;
  - RLS is on in all 6 new tables.
- **After the rollback:** exactly 19–21 and 23 are gone, and re-running restores them.
