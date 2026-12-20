# Gates B and C: production backup and migrations 17–23 (runbook)

The owner runs everything here, in their own browser and terminal. Claude has no credentials and receives none.

- **Never paste anything secret into a chat:** passwords, connection strings, keys, env values, object names, the manifest, or anything in the backup folder except `VERIFY.txt`.
- The outputs of B1, B2, B3's hashes, B4, C-postcheck and C-final hold only sizes, counts and booleans, so they are safe to share.
- Production stays on **`874510c`** (the approved rollback baseline) throughout. Migrations 17–23 are additive and backward compatible with it.

Every `.sql` file in this folder is **read-only** (a single `SELECT` that returns one JSON result) except `B5`, which is a read-only listing.

They were rehearsed on PGlite against `sql/00–16`, with stand-ins for `auth` and `storage`:
- the pre-check says `ready`;
- 17→23 run wrapped in a transaction, and the progress check advances after each one;
- re-running them changes nothing;
- `C-final` is all true;
- rolling 22 back from the B3 definitions works, and re-applying it works too.

---

## Gate B: backup (no writes to production)

The production project is on the **Free plan**, which has no downloadable backup. This local backup is therefore **the only one**.

**Tools:** everything is already on this Mac, so nothing is installed or downloaded.
- Docker Desktop, with the local image `postgres:17`, which provides `pg_dump`, `pg_restore` and `psql` **17.12**. Supabase runs PostgreSQL ≤ 17, and the script refuses anything newer.
- macOS `hdiutil` (encryption), `shasum` and `/usr/bin/python3` (standard library only).
- `libpq` is **not needed**.

**Scripts:**
- [`pw-backup.sh`](pw-backup.sh): takes the backup, then verifies it.
- [`pw-verify.sh`](pw-verify.sh): verification only, offline, and can be re-run at any time.
- [`pw-storage.py`](pw-storage.py): downloads and checks the storage files.

**How they were rehearsed:** end to end, against a local stand-in for production (`postgres:17` with `sql/00–16`, `auth` and `storage` stand-ins, 3 objects, one of them with a Greek name and one with a space), into an encrypted test image. Results:
- 10/10 checks;
- a changed file → integrity and storage FAIL (expected);
- a wrong password → clean STOP, no folder left behind;
- the password appears in no file.

### B0. Preconditions
- [ ] The second privacy audit (`checkpoint-b-audit.sql`) is all zero.
- [ ] Production is on `874510c` (Vercel → Deployments → Production).
- [ ] Docker Desktop is running.
- [ ] **Free space:** about 11.5 GB on this Mac, with a 10 GB floor. The database on the Free plan is ≤ 500 MB and the storage is 16.83 MB, so a 1 GB encrypted image fits. The script checks again before it writes anything.

### B1. Size check in the SQL Editor (for comparison)
Supabase → SQL Editor → [`B1-sizing.sql`](B1-sizing.sql). Note:
- `database_pretty`;
- `storage_by_bucket`, which should total **64** objects, about **16.83 MB**.

Later, the script must report the **same** numbers. That proves it backed up the right project.

### B2. Encrypted folder, outside the repository (once)
```sh
mkdir -p ~/Backups/pagewright && chmod 700 ~/Backups/pagewright
hdiutil create -size 1g -fs APFS -encryption AES-256 -type SPARSEBUNDLE \
  -volname PW-BACKUP ~/Backups/pagewright/pw-backup.sparsebundle
#   ↑ asks for a NEW password twice. Put it in your password manager; it is never written anywhere else.
#     The image grows only as it is used, up to 1 GB.
hdiutil attach ~/Backups/pagewright/pw-backup.sparsebundle      # asks for the password → /Volumes/PW-BACKUP
```

### B3. Backup and verification (one run)
```sh
cd ~/Desktop/projects/Editorial/kids-coloring-app/docs/pagewright-2/gate-b
./pw-backup.sh
```
It asks for three things. Find them in Supabase → **Connect** → **Session pooler**: **not** "Direct", which is IPv6 only, and **not** the transaction pooler on 6543.
1. **host**, e.g. `aws-0-<region>.pooler.supabase.com`;
2. **user**: `postgres.<project-ref>`;
3. **password**: hidden while you type. If you don't remember it, Database → Settings → *Reset database password*. That is a production change: it needs its own decision, and the app doesn't use it, because the app uses API keys.

What the script does:
1. **Preflight:**
   - the target must be a mounted, **encrypted** image;
   - `postgres:17` must be present locally;
   - the free space must be enough.
2. **Size check** (read-only). It shows the server version, the database size and the storage (object count and MB), then asks **"Continue? [y/N]"**. Compare with B1 before you answer.
3. **Metadata** (read-only transaction):
   - exact row counts for every table in `public`, `auth` and `storage`;
   - **every** function in `public` with its definition (`functions-public.sql`);
   - **grants** for functions and tables;
   - RLS policies;
   - sha256 of `get_shared_book` and `kid_book`;
   - the storage manifest.
4. **`pg_dump`** in custom format:
   - `public`, `auth` and `storage` → `db/prod.dump`;
   - `db/schema-public.sql`;
   - `db/roles.sql` (no passwords).
5. **Storage:** all 64 objects, downloaded from their **public** URLs (GET, no key). Each one is checked for size and MD5 against the eTag; where the eTag isn't a plain MD5, size and SHA-256 are checked instead. If a bucket turns out to be private, the script reports it and fails, and the copy needs a separate decision.
6. **`SHA256SUMS`**, then **`pw-verify.sh`**.

Result: `/Volumes/PW-BACKUP/pw-backup-<UTC>/`. Earlier backups are never overwritten.

**If it stops:** send me only the line after `STOP:`, or the `pg_dump: error:` line (no passwords). Nothing has changed in production: everything runs read-only.

### B4. What the verification checks (`pw-verify.sh`, offline)
1. **Integrity:** every file matches `SHA256SUMS`.
2. **Readability:** `pg_restore --list` reads the dump. It contains table data, functions, grants (ACL) and policies, including `get_shared_book(uuid)` and `kid_book(uuid, uuid)` **with their grants**. The plain copies are not empty.
3. **Test restore** into a throwaway `postgres:17` container:
   - it has **no network**, and its data lives **only in memory** (tmpfs), so the restored personal data never touches a disk;
   - it is deleted at the end.
   - The checks:
     - **exact row counts equal** to production for every table;
     - `get_shared_book` and `kid_book` **byte-identical** (same sha256);
     - **grants** restored: anon can call the share functions but not `ai_credit_summary`.
   - The only expected restore error is "schema public already exists", and it is not counted.
4. **Storage:** 64/64 files, sizes, MD5 and SHA-256 all match.

At the end it prints `RESULT: N passed, 0 failed` and writes **`VERIFY.txt`**. That file holds only counts, booleans and object types, no row content or file names, so you can send it to me.

### B5. Schema pre-check
SQL Editor → [`B2-schema-precheck.sql`](B2-schema-precheck.sql):
- `verdict` = **`ready`** → OK;
- `STOP` or `PARTLY MIGRATED` → stop and send me the JSON.

### B6. Storage freeze
- No deletions, cleanup, lifecycle rules or bucket changes until Gate E plus 48 h.
- No deletion of historical deployments.
- Save [`B4-storage-summary.sql`](B4-storage-summary.sql) as the reference point.

### B7. Vercel env (look only, change nothing)
Vercel → Project → Settings → **Environment Variables**. Check **names and environments only**, not values.

| Check | Production | Preview | Development |
|---|---|---|---|
| `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is absent or `0` | ☐ | ☐ | ☐ |
| `NEXT_PUBLIC_PAGEWRIGHT_STYLE_LIBRARY` is absent (meaning on) or `1`. `0` brings back the old buttons. | ☐ | ☐ | ☐ |
| The existing variables are still there (Supabase URL/anon, service role, Google, OpenAI, Fal, Stripe, `NEXT_PUBLIC_SITE_URL`). **No new variable is needed.** | ☐ | — | — |
| Note **whether Preview has** the production Supabase and service-role key. This decides D1 or D2 in Gate D. | — | ☐ | — |

- [ ] Settings → Git → **Production Branch = `main`**.
- [ ] Deployment Protection: Vercel Authentication stays on.
- [ ] Production deployment = `874510c` (8690765378). This is the **only** acceptable rollback target.
- Don't change any setting, and don't run `vercel pull` or `vercel env pull`: they write secrets to disk.

### B8. Close and keep
```sh
hdiutil detach /Volumes/PW-BACKUP || hdiutil detach -force /Volumes/PW-BACKUP   # -force only if Spotlight is holding it
```
- Keep `~/Backups/pagewright/pw-backup.sparsebundle` and its password in your password manager.
- A second copy on an external drive is recommended: the bundle is already encrypted, so copy it as it is.
- Re-check any time: `hdiutil attach …` → `./pw-verify.sh /Volumes/PW-BACKUP/pw-backup-<UTC>`.

### B9. Restore procedure (**not** executed now; each item needs its own decision)
- **Test restore:** `pw-verify.sh`, already part of B4 (local, in memory).
- **One function** (the 22 rollback): from `meta/functions-public.sql`, run the `get_shared_book` and `kid_book` blocks, then `drop function if exists public.redact_private_refs(jsonb);`. The grants are in `meta/function-grants.tsv` and in the dump. Rehearsed on PGlite.
- **Disaster recovery:** only into a **new** Supabase project, never on top of production without a separate decision:
  1. new project, same region;
  2. `docker run --rm -it -e PGPASSWORD -v "<backup>:/backup:ro" postgres:17 pg_restore --no-owner --schema=public -d "<new project>" /backup/db/prod.dump`;
  3. `auth.users` with `--data-only --schema=auth --table=users`;
  4. the files back into `book-images` and `book-audio` (`storage/<bucket>/…`), through the Dashboard or `supabase storage cp`;
  5. check with `meta/counts.prod.tsv`.
  I will prepare the exact commands if it is ever needed.

**Gate B result to send** (no secrets):
- the contents of **`VERIFY.txt`**;
- the "2. Size check" line from the script;
- the B1 JSON;
- the B2 `verdict`;
- the B7 table ticked.

---

## Gate C: migrations 17 → 23 (needs separate authorization)

**Before you start:**
- [ ] Gate B is complete and the pre-check is `ready`.
- [ ] The repo is on `pagewright-phase1a` at `0327de2` or later.
- [ ] The files match these hashes (`shasum -a 256 sql/1[7-9]_*.sql sql/2[0-3]_*.sql | cut -c1-16`):

| File | sha256 (16) | Adds | Locks |
|---|---|---|---|
| `17_picture_book_sessions.sql` | `5da1e13c1612e23b` | 2 tables, private bucket `book-private`, 3 policies on `storage.objects` | brief, on `storage.objects` (policies) |
| `18_style_library.sql` | `86cc91f0a7594246` | `user_styles`, `style_favorites` | none (new tables) |
| `19_visual_bibles.sql` | `0d068b96a9f64d7e` | 2 tables + `approve_visual_bible()` | none |
| `20_art_directions.sql` | `4541c20bcde499e0` | 1 table + `approve_art_direction()` | none |
| `21_quality_reviews.sql` | `60ad7f44f5d7e47f` | 2 tables, 2 triggers | none |
| `22_private_share_redaction.sql` | `016333ccfe8e131f` | `redact_private_refs()`, **replaces** `get_shared_book` and `kid_book` | instant (function swap) |
| `23_book_design.sql` | `38ff0ebae700a333` | `books.design jsonb` + check constraint | **brief exclusive lock on `books`**, and the check scans the table |

**Automated (used on 2026-12-20, see `../gate-c-report.md`):** [`pw-migrate.sh`](pw-migrate.sh) does all of the below from the owner's terminal (password typed hidden):
- it re-checks the backup and the file hashes;
- it runs each file in its own transaction and C-postcheck after each;
- it stops at the first error or lock timeout, with no retry;
- then it runs C-final and compares rows and storage with the snapshot.

**Manual equivalent.** **Order:** first run [`C-postcheck.sql`](C-postcheck.sql) and expect `"next_to_run": "17"`. Then, for **each** file N = 17, 18, 19, 20, 21, 22, 23, **one at a time**:

1. In the SQL Editor, open a new query and paste the **whole** file between these lines:
   ```sql
   begin;
   set local lock_timeout = '5s';
   set local statement_timeout = '60s';
   -- ← contents of sql/N_….sql
   commit;
   ```
   Supabase will warn that the query has a destructive operation, because of the `drop policy if exists` / `drop trigger if exists` lines just before each `create`. That is expected for these files only.
2. Run it. Expect "Success. No rows returned". Notices are fine.
3. Run `C-postcheck.sql`. Expect `"mN": true` and `"next_to_run": "N+1"`, or `"done"` after 23.
4. **On any error:** the transaction is rolled back and nothing changed. **Stop.** Run `C-postcheck.sql` and send the error text and the JSON. Don't try something else.
   - `lock timeout` on 23 means `books` was busy. Repeat **the same file** a few minutes later.
- **Never** run `00_ALL.sql`, and never two files in one query.

**After 23:**
- [ ] [`C-final.sql`](C-final.sql): every value must be `true`. It checks:
  - `book-private` is private and has 3 policies;
  - the redact returns the all-zero token and leaves public URLs alone;
  - RLS is on for all 9 new tables;
  - anon can't call `redact_private_refs` but can still call the share functions;
  - `books.design` is still null everywhere.
- [ ] Run `B4-storage-summary.sql` again: same counts or more. `book-private` is new, `public:false`, with 0 objects.
- [ ] Quick check of production, still on `874510c`: an existing share link opens, the library opens. No new data.

**Rollback (only if a migration misbehaves).** Go in reverse order, per `release-plan.md` §5. For **22**:
- run the `get_shared_book` and `kid_book` blocks from `meta/functions-public.sql` in the backup (the script saves them; B3 in the SQL Editor is an optional cross-check of their sha256);
- then run `drop function if exists public.redact_private_refs(jsonb);`.

This was tested in the rehearsal. The app on `874510c` doesn't need a rollback: it works with or without 17–23.

Then stop for Gate D (push/PR without a production-connected Preview).
