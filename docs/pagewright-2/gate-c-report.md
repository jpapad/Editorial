# Gate C report: migrations 17–23 on production (2026-12-20)

**Result: done, every check passed.** The Supabase project is the expected one (its ref matches the app's `NEXT_PUBLIC_SUPABASE_URL`). The application is unchanged: production is still `874510c`.

## Before
- **Backup** `pw-backup-20261220T180428Z`, in the encrypted image `~/Backups/pagewright/pw-backup.sparsebundle`:
  - re-checked just before the run: VERIFY 10/0, 80/80 files match `SHA256SUMS`;
  - dump sha256 `0ed87a4eef4e967a…`.
- **Migration files:**
  - every sha256 matches the runbook;
  - each file is identical to git HEAD `0327de2`.
- **Production state:**
  - B2 verdict `ready`, and C-postcheck `next_to_run = 17`;
  - 60 tables, 553 rows;
  - 64 storage objects.

## Execution

Tool: `gate-b/pw-migrate.sh`. How each migration ran:
- **one file per transaction**, with `lock_timeout 5s` and `statement_timeout 60s`;
- `ON_ERROR_STOP`, so the run stops at the first error;
- C-postcheck after each file;
- no retry.

`00_ALL.sql` was not used.

| Migration | Started (UTC) | Committed (UTC) | C-postcheck |
|---|---|---|---|
| 17_picture_book_sessions | 18:12:50 | 18:12:52 | m17 ✓ → 18 |
| 18_style_library | 18:12:52 | 18:12:54 | m18 ✓ → 19 |
| 19_visual_bibles | 18:12:55 | 18:12:56 | m19 ✓ → 20 |
| 20_art_directions | 18:12:57 | 18:12:58 | m20 ✓ → 21 |
| 21_quality_reviews | 18:12:59 | 18:13:01 | m21 ✓ → 22 |
| 22_private_share_redaction | 18:13:02 | 18:13:04 | m22 ✓ → 23 |
| 23_book_design | 18:13:05 | 18:13:06 | m23 ✓ → done |

Every migration ran without an SQL error or a lock timeout. The only messages were the expected "does not exist, skipping" notices.

## After

**C-final: all true.**
- `book-private` exists, is private and has 3 policies;
- the redaction returns the all-zero token and leaves public URLs alone;
- RLS is on in all 9 new tables;
- anon can't call `redact_private_refs` but can call `get_shared_book` and `kid_book`;
- `books.design` is null everywhere.

**Existing data:**
- all 60 tables are still there, and 59 have exactly the same rows;
- the only change is `storage.buckets` 2 → 3: the new `book-private`, which is expected;
- the app made no changes in the meantime;
- the 9 new tables are empty.

**Storage:**
- `book-images` 64 → 64, `book-audio` 0 → 0;
- `book-private` is new, with 0 objects.

**Photo features in production: still off.**

| Request | Response |
|---|---|
| `/api/photo-to-line-art` (empty body, or with an image) | **403** `photoDisabled` |
| `/api/picture-book-art` with a photo (`sheet` + consent, and `page`) | **403** `photoDisabled` |
| `/`, `/studio`, `/studio/editor`, `/login`, manifest | 200 |

## Logs
- The full run, without credentials, was copied into the encrypted image at `gate-c/gate-c-20261220T181236Z/`.
- That copy holds every per-migration output, C-postcheck before and after each file, C-final, the row counts and storage before and after, and `integrity.json`.

## Rollback (only if a migration misbehaves)
- **The application doesn't need it.** `874510c` works on the new schema. The approved app rollback baseline stays `874510c`.
- **Per migration, in reverse order:** follow `release-plan.md` §5. Each step drops that feature's tables, which are empty today.
- **Rolling back 22:**
  1. run the `get_shared_book` and `kid_book` blocks from `meta/functions-public.sql` in the backup;
  2. then `drop function if exists public.redact_private_refs(jsonb);`.
  - This re-opens the share-link disclosure, so do it only while no private picture exists. Today `book-private` has 0 objects.
- **17:** drop the `book-private` bucket only while it is empty.
- **Full restore:** only into a **new** project, from the backup (README §B9), and only with a separate decision.

## Next
Gate D: push and PR without a production-connected Preview. Preview has the production Supabase keys and the paid AI keys, so D1 or D2 is required.
