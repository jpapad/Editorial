# Pagewright 2.0 — Phase 1 migration guide (sql/17 and sql/18)

For whoever applies the database changes of phases 1A, 1A.1 and 1B to a real Supabase project. **Nothing here has been run against staging or production.** Both files were only tested on PGlite (`npm run test:sql`), twice in a row: on a fresh database, and again on top of itself.

## What changes

| File | Adds | Changes existing data? |
|---|---|---|
| `sql/17_picture_book_sessions.sql` | `picture_book_sessions` (unfinished studio books) and `ai_image_jobs` (the job ledger, with the `request_hash` column from 1A.1). Each has RLS "own rows only". Also the **private** Storage bucket `book-private` (10 MB, PNG/JPEG/WebP; re-running forces `public = false`), with insert, select and delete policies on the user's own folder only. | No. Only new tables, a new bucket and new policies. |
| `sql/18_style_library.sql` | `user_styles` (custom styles, versioned) and `style_favorites`, each with RLS "own rows only". | No. |

Both files are idempotent (`if not exists`, `drop policy if exists`, `on conflict … do update`). Run 17 before 18. Neither depends on the other at the SQL level, but the app expects both.

## Staging status (December 2026)

- No isolated staging exists. The Vercel Preview environment uses the same Supabase project as local development.
- Before step 2 below, set up one of:
  - a local Supabase stack in Docker (free, fully isolated);
  - a separate Supabase project with its own keys.
- Seed only synthetic users and books: never copy production data or children's photos.

See `phase-1b-validation-report.md` §8.

## Prerequisites

- Migrations `00`–`16` already applied (the app currently in production needs them).
- A Supabase role that can create tables, policies and storage buckets: the SQL editor's default `postgres` role.
- If the project has no `storage` schema (rare), 17 skips the bucket and prints a notice. Private pictures then can't be stored: the studio refuses photo-based pictures with a clear message, and the photo feature is off by default anyway.

## Steps

1. **Back up.** Supabase → Database → Backups: confirm that a recent backup exists, or take one (`pg_dump` of `public` is enough; no existing table is changed).
2. **Staging first.** Apply to a staging project (or a branch database) that has the same migrations 00–16.
3. Open SQL Editor → paste `sql/17_picture_book_sessions.sql` → Run.
4. Paste `sql/18_style_library.sql` → Run.
   (Alternatively, run `sql/00_ALL.sql`, which contains every file in order and is safe to re-run.)
5. Run the validation queries below.
6. On staging, check the app end to end:
   - start a picture book, close the studio, reopen it: "Continue where you left off" appears;
   - in the gallery, star a style and save a style of your own: the line "kept on this device only" must **not** appear.
7. Only then repeat steps 1, 3–5 on production, in a quiet hour.

## Validation queries

```sql
-- tables and RLS
select relname, relrowsecurity from pg_class
 where relname in ('picture_book_sessions','ai_image_jobs','user_styles','style_favorites');
-- expect 4 rows, relrowsecurity = true

select tablename, policyname from pg_policies
 where tablename in ('picture_book_sessions','ai_image_jobs','user_styles','style_favorites')
 order by 1;
-- expect: "Own picture book sessions", "Own image jobs", "Own styles", "Own favorite styles"

select column_name from information_schema.columns
 where table_name = 'ai_image_jobs' and column_name = 'request_hash';
-- expect 1 row

-- the private bucket is private
select id, public, file_size_limit from storage.buckets where id = 'book-private';
-- expect public = false

select policyname from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like '%private pictures%';
-- expect 3 rows (add, read, delete — own folder only)
```

A quick RLS smoke test, as two signed-in test users: user A inserts into `user_styles`; user B's `select` returns nothing, and B's `update`/`delete` affect 0 rows. `tests/sql.test.mjs` runs exactly these checks.

## Rollback

Both migrations only add things, so a rollback drops what they added. **Dropping loses** unfinished studio sessions, the job ledger, and users' custom styles and favorites. Books are not affected: a book keeps its own frozen style snapshot.

```sql
drop table if exists public.style_favorites;
drop table if exists public.user_styles;
drop table if exists public.ai_image_jobs;
drop table if exists public.picture_book_sessions;
-- the bucket only if it is empty (private pictures would be lost):
-- delete from storage.buckets where id = 'book-private';
```

Without the tables, the app falls back as it did before:
- the studio runs without sessions or a ledger;
- the gallery keeps custom styles and favorites in the browser.

## Behaviour before the migrations run

The new code is safe to deploy **before** the migrations:
- with `ai_image_jobs` missing, pictures are drawn without the ledger, as before;
- with `picture_book_sessions` missing, there's no resume;
- with `user_styles` / `style_favorites` missing, the gallery says "kept on this device only";
- with `book-private` missing, photo-based pictures are refused (and the photo feature flag is off by default).

## Existing personalised pictures (strategy — not executed)

Before 1A.1, pages and finals drawn *from a private sheet* (a child drawn from a photo) could have been stored in the **public** `book-images` bucket, under unguessable content-hash names. They aren't listed anywhere public, but anyone holding the URL can open them.

Proposed, owner-driven, reversible:

1. **Inventory (read-only).** Find books whose pages reference `book-images/<uid>/…` pictures made in a session that had a photo. Sessions record `heroOn` and the private sheet ids; series record private sheets. Produce a list per user, without opening any picture.
2. **Re-store.** For each listed picture, the owner's own session copies the bytes into `book-private/<uid>/<same sha>.<ext>`. The name is the content hash, so the copy is idempotent. The book's reference is then replaced by the `pw-private:` token (the same function, `toStable`, that saving uses).
3. **Verify.** The owner opens the book: every page shows (signed link), and the PDF export works.
4. **Remove the public copy.** Delete only after verification, and only files no other book references (check `books.pages` for the path first).
5. **Communicate.** Tell affected users, in-app, that their personalised pictures are now private, and that shared links will no longer show those pages.

This should run as a small admin tool with a dry-run list first, on staging, then for a few consenting users. **No asset was moved or deleted in this phase.**

## Limitations

- Private pictures are visible only to their owner (signed links, valid for 24 h, renewed on every load). Shared/read-only links, classroom views and the `/listen` page don't show them. This is deliberate; the UI doesn't yet explain it on those pages (a 1C/1E follow-up).
- A stored file deleted out of band isn't detected when a session resumes. It shows as a broken picture and can be redrawn.
- The ledger keeps rows indefinitely. A clean-up of `done`/`failed` rows older than 30 days can be added later. It isn't needed for correctness.
