# Pagewright 2.0 — Local staging: environment and migration plan

Status (2026-12-18):
- The isolated local Supabase stack is **prepared and verified, and is currently stopped**.
- **No project migration has been run.**
- Everything in "Migration execution plan" waits for your explicit approval.

> NO COMMIT · NO PUSH · NO MERGE · NO DEPLOYMENT · NO PRODUCTION DATABASE CHANGES · NO PROJECT MIGRATIONS EXECUTED · NO PAID AI CALLS · CHILD-PHOTO FEATURE REMAINS DISABLED

## 1. The isolated environment

| | |
|---|---|
| Location | `~/pagewright-staging/`, **outside the repository**. The repo's `.env.local` and other environment files were not changed. |
| Supabase CLI | 3.7.0, the official Homebrew tap (`brew install supabase/tap/supabase`, as in the Supabase docs) |
| Runtime | Docker Desktop 29.8.2: 10 CPUs and 7.75 GiB of memory for its VM |
| Project id | `pagewright-staging` (containers are named `supabase_*_pagewright-staging`) |
| Services started | Postgres 17.12, Auth (GoTrue 2.199), PostgREST 16.8, Storage API 1.112.4, Kong gateway, and Mailpit (local email) |
| Services excluded | `studio`, `postgres-meta`, `realtime`, `imgproxy`, `edge-runtime`, `logflare`, `vector` and `supavisor` |
| Endpoints | **API** `http://127.0.0.1:54321` · **DB** `127.0.0.1:54322` (database `postgres`) · **Storage** `http://127.0.0.1:54321/storage/v1` · **Auth** `http://127.0.0.1:54321/auth/v1` · **Mailpit** `http://127.0.0.1:54324` |
| Credentials | The CLI's own local defaults. They are not production keys and not secrets of any hosted project. They are **not stored** in any file: `bin/staging-env.sh` reads them from `supabase status` when needed. |
| Remote association | **None.** There is no `supabase/.temp/project-ref`, the CLI has no access token (no file, nothing in the keychain), and `supabase link` and `login` were never run. |
| Auth redirect | `site_url` is `http://127.0.0.1:3001`, the port for the staging app |

The services were excluded to save disk and memory. The app uses no realtime channels, no storage image transforms, no edge functions and no GraphQL; this was checked in `src/`. Studio, the database browser UI, can be added later with about 1 GB more disk.

### Guards
- **`~/pagewright-staging/bin/staging-env.sh`**, which you load with `source`:
  - **It refuses** if the stack isn't running, if the folder is linked to a hosted project, or if the API or DB URL is not `127.0.0.1` or `localhost`.
  - **It exports** the local Supabase URL and keys.
  - **It blanks every production credential:** Google (Vertex), OpenAI, Fal, Anthropic, Stripe and the Vercel token.
  - **It sets** the photo feature off (`NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO=0`).
  - **Why blanking works:** a variable set to an empty string in the shell is not overridden by the repo's `.env.local` (this was checked in `@next/env`). So the staging app cannot authenticate to any paid AI provider. There are also no gcloud default credentials on this machine.
- **`~/pagewright-staging/bin/check-isolation.sh`** is read-only and prints no secrets. It shows the link state, the token presence, the containers and the host ports.
- **Automated AI tests** keep using mocked responses (Playwright route mocks, fake providers in the unit and integration tests).

### Verification performed
With the stack running (6 containers, all healthy):
- **DB:** Postgres 17.12, with 0 tables in `public`, 0 users and 0 buckets. It is empty and no project migration was run.
- **Auth:** `/auth/v1/health` returned 200 (GoTrue v2.199.0).
- **REST:** `/rest/v1/` returned 200.
- **Storage:** `/storage/v1/bucket` returned 200 with an empty list.
- **Mailpit:** returned 200.
- **The guard script:** it loaded the local URL, left the Google and OpenAI keys empty and the photo flag off, and refused to load while the stack was stopped.

Afterwards the stack was **stopped** (`supabase stop`, data kept) because of blocker B1.

## 2. Resources

| | Before | After |
|---|---|---|
| Free disk (Data volume) | 23 GB | **14 GB** |
| Docker images | 9 (4.3 GB, all from other projects, untouched) | 16 (9.2 GB): the 7 Supabase images take about 5.1 GB; Postgres alone is 2.95 GB |
| Docker.raw on disk | 5.0 GB | 9.8 GB |
| Swap in use | — | about 4.1–4.5 GB of 5 GB |

**Ports:** 54321–54324 and 54320/54329 were free beforehand. Only `:3000` (the dev server) was listening.

**Nothing was deleted or pruned:** no image, container, volume or file of any other project.

About 4 GB of the 9 GB disk drop is outside Docker. It is mostly macOS swap (the swap volume is 5 GB): the Docker VM takes about 8 of 16 GB, and the dev server and browsers were running too.

**About 14 GB remain**: enough for the migration tests (the data is tiny). Pulling Studio (+1 GB) or other services should wait until space is freed.

## 3. Outstanding blockers

- **B1 — the ports are reachable from the local network.**
  - **Update 2026-12-18 (round 3):** no project-scoped fix works with the allowed means. The CLI rejects loopback-only binding for Docker stacks, and Docker Desktop 29.8.2 ignores a network's loopback default. Migrations stay blocked; see `local-staging-validation-report.md` §2 and §17 for the options.
  - Docker publishes the stack's ports on `0.0.0.0`, and **the macOS firewall is off**. The local Postgres (port 54322, the CLI's well-known default password) was reachable through the Mac's LAN address (verified).
  - It holds no real data, but it is not isolated, so the stack is stopped whenever it isn't in use.
  - The Supabase CLI has no bind-address option. Fixes, each needing your approval:
    - **(a)** Turn on the macOS firewall: System Settings → Network → Firewall (the simplest).
    - **(b)** Docker Desktop → Settings → Docker Engine: add `"ip": "127.0.0.1"`, so ports publish on localhost only. This affects every Docker project on this machine.
    - **(c)** Keep the current practice: start the stack only for a test session on a trusted network, and stop it right after.
- **B2 — the disk margin.** 14 GB free (93% used). This is enough for the planned tests, but not much more.
- **B3 — memory.** Docker takes about 8 GB, and swap is almost full while the dev server and test browsers also run. Run the staging app and tests with the other heavy apps closed. Lowering Docker's memory to 6 GB is possible: Postgres, Auth, Storage and Kong need well under that.
- **B4 — a second dev server.** The staging app must run from a **copy of the working tree**, not the repo itself. A second `next dev` in the same folder would collide with the one on `:3000`, which I did not start and won't stop.
  - The copy goes to `~/pagewright-staging/app` via `rsync`, excluding `.env*`, `.next`, `.git` and `tests/e2e/.output`, with `node_modules` linked.
  - With no `.env.local` in the copy, there is nothing production-related to load.
  - Whether Turbopack accepts the linked `node_modules` is untested. The fallback is `npm ci` in the copy, about 1 GB of disk.

## 4. Migration execution plan (NOT executed; waits for approval)

All steps run only against `127.0.0.1:54322` through `docker exec -i supabase_db_pagewright-staging psql -v ON_ERROR_STOP=1 -U postgres -d postgres`. Before every step a guard checks that the container is the `pagewright-staging` one and that the target is local. Each step's output is saved to `~/pagewright-staging/logs/`, and the results go into a staging report.

### Step 0 — Snapshot points
- After each stage, take a dump: `pg_dump` inside the container, saved to `~/pagewright-staging/snapshots/NN.sql`. This gives a restore point (see Recovery).

### Step 1 — The previous application baseline (00–16)
- Apply `sql/00_books.sql`, then `01_…` to `16_…` **one file at a time**, in order, stopping at the first error.
  - `00_ALL.sql` is not used for this, because it also contains 17 and 18.
- **Check:**
  - every table, function, policy and bucket of 00–16 exists;
  - RLS is enabled on every public table;
  - the buckets `book-images` and `book-audio` exist with their policies.
- **Seed synthetic data only:**
  - two users, **A** and **B**, plus a supervisor **S**, created through the local Auth admin API with `@example.test` emails;
  - A's books: a plain coloring book, a picture book with `book-images` pictures (synthetic PNGs drawn by a script), a book shared by link, and a book with B as a collaborator;
  - a kid group;
  - usage and credit rows.

  No production data and no children's photos.
- **Snapshot:** `16-baseline`.

### Step 2 — Migration 17 against the baseline
- **Apply** `17_picture_book_sessions.sql`; it must succeed.
- **Check:**
  - the tables `picture_book_sessions` and `ai_image_jobs` exist, with their indexes, and RLS is on;
  - the policies are owner-only;
  - the bucket `book-private` exists with **`public = false`**, plus its storage policies;
  - nothing in the 00–16 objects changed: compare `pg_dump --schema-only` of those objects before and after.
- **Snapshot:** `17`.

### Step 3 — Migration 18 against 17
- **Apply** `18_style_library.sql`.
- **Check:**
  - `user_styles` and `style_favorites` exist, with their indexes, and RLS is on;
  - the policies are owner-only;
  - nothing else changed.
- **Snapshot:** `18`.

### Step 4 — Repeatability
- Apply 17 and then 18 **a second and a third time**. They must succeed with an **identical** schema dump and unchanged data. Both use `if not exists` and `drop policy if exists`.
- Also apply the full `00_ALL.sql` once on top. It must succeed and change nothing.
- **Fresh path:** restore `16-baseline` into a second database, `pw_fresh`, then apply 17 and 18 in one go. Its schema must equal the step-by-step result.

### Step 5 — Existing-book compatibility
- **Through PostgREST as A:** read, update and save every seeded book after the migrations. Their content (`pages` JSON) must be byte-identical before saving.
- **On the staging app** (`:3001`, mocked AI): open each of A's books in the editor, the coloring view, the share link (signed out), the kid group and B's collaborator view.
  - There must be no errors, and the pictures must load.
  - The picture-book studio opens without a session (as before 17), and with one.

### Step 6 — Authentication and RLS
For every new table, as A, B, anonymous and service role:

| Who | Expected |
|---|---|
| A | select, insert, update and delete of A's own rows |
| B | 0 rows visible; insert, update or delete of A's rows rejected; a row with A's `user_id` rejected |
| anon | nothing |

- The same matrix for the existing tables touched indirectly: `books` and `book_series`.
- Run with real JWTs from local Auth, through PostgREST, which is the path the app uses.

### Step 7 — Secure private storage
- As A, upload `book-private/<A>/test.png` (a synthetic image), then create a signed URL. The fetch works, and stops working after the expiry.
- As B: list, download, sign, overwrite or delete A's object are all **rejected**.
- As anon: everything is rejected.
- The public URL form `/object/public/book-private/...` must **not** serve it.
- Uploading to another user's folder is rejected.
- **App level:** the private-picture stand-in shows for B (share link, collaborator), and the owner sees the real picture through a signed link.

### Step 8 — Generation sessions and idempotency
On the staging app with **mocked AI**: the provider is replaced by a local fake through the test harness, and the real keys are blank.
- **Sessions:** a session is created; closing the studio and reopening it offers to continue; it resumes at the same step with the same plan and pictures; finishing closes the session.
- **Ledger** (`ai_image_jobs`, the `edit-picture` route):
  - first request → one mocked provider call and one credit;
  - same key → replay with no call and no credit;
  - same key with a different payload → 412;
  - two concurrent calls with one key → one 200 and one 409;
  - a provider failure → credit refunded, and a retry with the same key draws once.
- **Re-run `tests/unit/edit-route-integration.test.mts`** against the local Postgres instead of PGlite, changing only the connection, and compare: 19/19 expected.

### Step 9 — Custom styles and style versions
- **As A:**
  - create a style (version 1), edit it (version 2), then edit it again (version 3);
  - favorite a library preset and the custom style;
  - start a book with version 2, then edit the style to version 3. The book's snapshot stays at version 2.
- **As B:** A's styles and favorites are invisible and can't be changed.
- **Fallback:** with 18 not yet applied (on the `17` snapshot), the gallery says "kept on this device only" and still works.

### Recovery (local only)
- A failing step stops at the first error (`ON_ERROR_STOP`). Nothing after it runs.
- **Roll back** by restoring the previous snapshot into a fresh database: `dropdb` and `createdb` inside the local container, then `psql < snapshots/NN.sql`.
- **Or reset the whole stack:** `supabase stop --no-backup && supabase start` in `~/pagewright-staging`. This affects only this project's two volumes (`supabase_db_pagewright-staging`, `supabase_storage_pagewright-staging`) and no other Docker project.
- **Never:** `supabase db reset --linked`, `db push`, `link`, `login`, or `docker system prune`.
- Every failure is recorded with its SQL error and the fix proposed in the staging report. **No production change** follows from staging without a separate approval.

### Teardown (when you decide)
- `supabase stop --no-backup` removes the containers and this project's volumes.
- Removing the 7 Supabase images (about 5.1 GB) and `~/pagewright-staging/` is a separate, explicit step.
- `brew uninstall supabase` removes the CLI.

## 5. What happens next (each needs your approval)
1. Resolve **B1** (option a, b or c).
2. Approve this migration plan and its target, the local `pagewright-staging` stack. Then steps 0–9 run, and a staging report follows.
3. Phase 1C has not been started.
