# Pagewright 2.0 — Phase 1A–1B: isolated staging & migration validation report

Date: 2026-12-18. Branch `pagewright-phase1a` (HEAD `4963d68`), with all work uncommitted.

> **Part A (§1–§18)** is the round-3 record: Docker staging **blocked at the isolation gate**.
> **Part B (at the end)** is the approved **native-runtime round**: a checkpoint log written after every milestone. **Part B is the current status: all safety gates passed, migrations 00–18 applied to native local staging only, 184 integration checks passed, non-regression green. See B13.**
>
> NO COMMIT · NO PUSH · NO MERGE · NO DEPLOYMENT · NO PRODUCTION DATABASE CHANGES · NO PAID AI CALLS · CHILD-PHOTO FEATURE REMAINS DISABLED
## 1. Executive summary

The brief allowed local migrations only once project-scoped loopback isolation was **guaranteed**, and said to stop otherwise. It **could not be guaranteed** with the means the brief allows:

- **Supabase's own setting:** the installed CLI 3.7.0 itself rejects loopback-only listening for Docker stacks.
- **A dedicated Docker network** with the documented loopback default: tested, and it is **not honoured** by Docker Desktop 29.8.2 on this Mac. Ports still opened on `0.0.0.0` and `[::]`.
- **The CLI's "native runtime"**, the only mode the CLI says can listen on 127.0.0.1 alone: it downloads and runs native service binaries outside containers. That is an additional software installation, which the brief excludes, and it is experimental.
- **Firewall, packet-filter or global Docker changes** are excluded by the brief.

As instructed, I **stopped before any migration**. Sections 5–6 of the brief (migrations, real Supabase integration tests) were **not executed**.

The project is **not ready to advance to Phase 1C on the basis of staging validation**, because the staging validation has not happened. See §17 and §18.

## 2. Isolation solutions investigated (and why each fails)

| # | Option (in the brief's order of preference) | Evidence | Result |
|---|---|---|---|
| 1 | Native project-specific Supabase setting | The installed CLI (`/opt/homebrew/Cellar/supabase/3.7.0`) contains the messages *"Listening on 127.0.0.1 only is not supported for Docker or Podman stacks, which always listen on every interface"* and *"Only the native runtime can listen on 127.0.0.1 alone."* (`[local] listen_address` / `SUPABASE_LOCAL_LISTEN_ADDRESS`). The public config reference has no bind setting at all. | **Not available for Docker stacks** |
| 2 | Dedicated Docker network with loopback-only default binding | Docker documents the bridge option `com.docker.network.bridge.host_binding_ipv4=127.0.0.1` ("Default IP when binding container ports"). The CLI documents `--network-id` ("use the specified docker network instead of a generated one"). I created a project-labelled network `pagewright-staging-loopback` with that option (verified in `docker network inspect`) and started the stack on it. **Docker still published `0.0.0.0` and `[::]`.** Control test without the CLI: `docker run --network pagewright-staging-loopback -p 54398:8025 …` (the stack's own Mailpit image) **also** published `0.0.0.0` and `[::]`, with `HostIp ""`. So Docker Desktop 29.8.2 does not apply the network default. | **Not honoured on this machine** (contrary to the documentation) |
| 2b | Explicit `-p 127.0.0.1:PORT:…` | The same control container with an explicit host IP: Docker Desktop (`com.docker.backend`) listened on **127.0.0.1 only**. It was reachable on 127.0.0.1, **not** reachable on the LAN address and **not** on `::1`. The Supabase CLI, however, offers no way to pass an explicit host IP for its containers. | Works for plain Docker, **but the CLI can't use it** |
| 3a | CLI native runtime (`supabase start --runtime native`, experimental) | Docs: "runs each service as a process on your machine, with no container engine"; "the CLI downloads service archives from the `supabase/slim-services` GitHub releases" into `~/.supabase/cache/stack`. The CLI code defaults it to 127.0.0.1. Size: Postgres 112 MB, Storage 43 MB, PostgREST 18 MB, Auth 10 MB (compressed, darwin-arm64). Versions differ from the Docker stack, e.g. PostgREST v17.2 against v16.8. | **Needs your approval** (a software download and install; experimental) |
| 3b | Supabase's self-hosting `docker compose` with ports edited to `127.0.0.1` | Documented by Supabase and would work with option 2b, but it pulls a different set of images (several GB). With 13 GB free and a 10 GB floor, that's not safe. | **Not viable on the current disk** |
| — | macOS firewall, a `pf` anchor, Docker's global `"ip"` | Explicitly excluded by the brief without approval | Not attempted |

**The fail-closed guard works.** `~/pagewright-staging/bin/start-staging.sh` inspects every published port after start-up and stops the stack if any is not on `127.0.0.1`.
- It caught the exposure in the option-2 attempt and stopped the stack.
- **During that test** (about 1 minute), the stack's ports were open on `0.0.0.0` and `[::]`. The database was **empty** (no migrations, no data), and the stack was stopped by the guard.

## 3. Evidence of network isolation

None can be claimed, because isolation was not achieved. What was measured:
- With the CLI's Docker stack, `docker ps` shows `0.0.0.0:5432x` and `[::]:5432x`. In the previous round, the local Postgres port 54322 was **reachable through the Mac's LAN address** (`nc` to the en0 address succeeded).
- The **explicit-loopback control container** (option 2b): the `lsof` listener was `127.0.0.1:54398` only; the LAN address and `::1` were refused; `127.0.0.1` connected.
- **Vantage point:** all checks were made from this Mac, through its own LAN address. No second device was available, so there is **no independent network verification**. The binding evidence and the same-host LAN-address test are the only evidence.

## 4. Database identity verification

Done before the stop:
- Containers `supabase_*_pagewright-staging`, Postgres 17.12, `public` schema empty (0 tables, 0 users, 0 buckets).
- No `supabase/.temp/project-ref` and no CLI access token, so the CLI is not linked to any hosted project.

No migration target was ever opened.

## 5. Environment protection verification (static; the app was not started)

- **Untouched:** `.env.local` (sha256 prefix `b9407e21af60786a`) and `.env.local.example` (`7d1d1a96f6d93543`), the same before and after.
- **`~/pagewright-staging/bin/staging-env.sh` was re-validated:**
  - it refuses non-local API or DB URLs, a linked folder, or a stopped stack (refusal verified);
  - it now also blanks `ANTHROPIC_AUTH_TOKEN`, `FAL_KEY_ID`, `FAL_KEY_SECRET`, `GOOGLE_API_KEY` and `GEMINI_API_KEY`, and sets `NEXT_TELEMETRY_DISABLED=1`;
  - an empty shell variable is not overridden by `.env.local` (checked in `@next/env`).
- **Implicit credential discovery (code review):**
  - `GoogleGenAI` (`googleClient.ts`) and `GoogleAuth` (`googleTts.ts`) are only constructed with **explicit** service-account credentials. Both throw before construction when the key is empty, so there is no Application Default Credentials lookup and no metadata-server probe.
  - There is no gcloud or AWS configuration on this machine.
  - Anthropic is used only when `realKey(ANTHROPIC_API_KEY)` is true; OpenAI, Fal and Stripe are behind explicit key checks.
- **Remaining gap:** blanking keys does **not** stop requests that need no credentials: `next/font/google` font downloads, telemetry, and an unforeseen SDK call. Before the app runs against staging it needs a **fail-closed egress guard**: a Node preload that allows only loopback and sends provider hosts to a local mock with call counters.
  - **Not built yet**, because the gate failed first.
  - The design must cover **both** `fetch` (used by `@google/genai`) and `https.request` (used by gaxios/node-fetch for Google's token endpoint).

## 6. Migration results for 00–18

**Not executed** (blocked at the isolation gate).

## 7. Actual Supabase integration results

**Not executed.**

## 8. Authentication and RLS test matrix

**Not executed.** Planned: A, B, anonymous, supervisor, collaborator, expired and tampered JWT; see `local-staging-plan.md` §4.

## 9. Private Storage test matrix

**Not executed.**

## 10. Session and idempotency test results

**Not executed against Supabase.** The earlier PGlite-based route-logic test (19/19, `tests/unit/edit-route-integration.test.mts`) remains the only evidence. It is **not** a substitute for the real Supabase stack.

## 11. Style compatibility results

**Not executed against Supabase.** The unit and E2E coverage from the previous round still applies.

## 12. Test counts and failures

| Kind | Executed | Result |
|---|---|---|
| Isolation checks: CLI binding, network default, explicit-loopback control, guard | yes | the network default is **not honoured**; the guard **works** (it stopped an exposed start) |
| Migrations 00–18 | **no** | blocked |
| Real Supabase integration tests | **no** | blocked |
| tsc, eslint, i18n, unit, SQL (PGlite), E2E, build | not re-run | No application, test, SQL or asset file changed since the last full run on 2026-12-18. The tracked-diff fingerprint `b5ad4f98954e2270` is unchanged, and no file under `src/`, `tests/`, `scripts/`, `sql/` or `public/` has changed since before this round. Only the two documents under `docs/` were added or changed, which is why the fingerprint of all untracked files moved. Results of that last run: tsc clean · eslint 0 errors · i18n 0 missing · unit 42/42 · SQL all passed · E2E 56/56 files, 690 passed · build 37/37. |

## 13. Mocked versus real integrations

- **Real in this round:** Docker, the Supabase CLI, and port binding.
- **Not exercised:** Supabase Auth, PostgREST, RLS and Storage (blocked).
- **Planned mocks:** the AI providers, through a local mock behind the egress guard; Stripe the same way.
- **Provider-side billing** behaviour can't be validated locally in any case.

## 14. Resource consumption

| | Start of this round | End |
|---|---|---|
| Free disk | 13 GB | 13 GB (no new images; the control test used the existing Mailpit image) |
| Docker images | 16 (9 from other projects, 7 Supabase) | 16 (unchanged) |
| Docker volumes | 9 (7 from other projects, 2 staging) | 9 (unchanged) |
| Docker networks | other projects' `cftest` | unchanged; my `pagewright-staging-loopback` was created and **removed** |
| Memory | about 74% free; swap 5.1 of 6 GB in use, historically | no change of note |

The existing dev server on `:3000` was **not** stopped, because it wasn't needed. No other process was touched.

## 15. Files modified

- **Repository:** this report (new); `local-staging-plan.md` (B1 updated). No application or test code changed.
- **Outside the repository** (`~/pagewright-staging/`):
  - `bin/start-staging.sh` (new; fail-closed start with a binding check);
  - `bin/stop-staging.sh` (new);
  - `bin/staging-env.sh` (more credentials blanked; telemetry off);
  - `logs/` (the start log, no secrets);
  - an empty `snapshots/`.

## 16. Outstanding risks

- **B1 (open):** any Docker-based local Supabase stack on this Mac exposes its ports to the LAN while it runs. The firewall is off.
- **The documentation/behaviour mismatch is unexplained.** Docker documents the network default binding, but Docker Desktop 29.8.2 ignores it. It may change with a Docker Desktop update, so it should be re-tested rather than assumed.
- **B2, disk:** 13 GB free. Option 3b doesn't fit; option 3a fits.
- **The egress guard is not built yet.** It is required before the app runs against staging.
- **Pre-existing:** the dev server on `:3000` also listens on all interfaces (`*:3000`).

## 17. Recommended next steps (each needs your decision)

1. **Choose a B1 resolution:**
   - **(a) Approve the native runtime** for this staging project only: about 180 MB download into `~/.supabase/cache/stack`, run with `--runtime native`.
     - Then verify the bindings with the same guard.
     - Experimental, and its service versions differ slightly from the hosted platform's. Recorded as a known difference.
   - **(b) Approve a project-scoped `pf` anchor** that blocks inbound 54321–54324 on non-loopback interfaces. This needs `sudo`, which you would run yourself. It is reversible by removing the anchor.
   - **(c) Turn on the macOS firewall** in "Block all incoming connections" mode, during staging sessions only.
   - **(d) Approve Docker Desktop's global** `"ip": "127.0.0.1"`. This affects all Docker projects (their containers are currently stopped).
2. Once B1 passes, the existing conditional authorization covers migrations 00–18 and the integration tests (brief §5–6). The egress guard and local provider mock are built first.

## 18. Ready for Phase 1C?

**No — not on the basis of staging validation**, because that validation hasn't run. The unit, PGlite and E2E evidence from earlier rounds stands, but it doesn't cover real Supabase Auth, RLS, Storage or the migrations. Nothing here should be read as production readiness.


---

# Part B — Native runtime round (checkpoint log)

Authorized: "Native Runtime Staging — Controlled Authorization" (option A), resumed by "Resume Native Staging Validation". Project: `~/pagewright-staging-native` (`project_id = pagewright-staging-native`). Supabase CLI 3.7.0, `--runtime native`, experimental stack mode (`SUPABASE_EXPERIMENTAL_STACK_ENABLED=1`). The Docker project `~/pagewright-staging` is preserved and stopped.

## B0. Status board

| Milestone | Status |
|---|---|
| CP1 Compatibility and resources | ✅ done |
| CP2 Native project created and configured | ✅ done |
| CP3 Native artifacts installed | ✅ done (deviation: all 12 artifacts downloaded, see B2) |
| CP4 First start + loopback isolation | ✅ done |
| CP4b Probe stall, recovery | ✅ resolved (B3) |
| CP5 Restart cycle + service health | ✅ done (B5) |
| CP6 Outbound guard + provider mocks + negative controls | ✅ done (B6); app loopback binding verified at launch (B10) |
| CP7 Migrations 00–16 baseline + synthetic seed + snapshot | ✅ done (B7) |
| CP8 Migration 17 | ✅ done (B8) |
| CP9 Migration 18 + clean-baseline reproducibility | ✅ done (B9) |
| CP10 Real integration tests | ✅ done (B10): 161 passed, 0 failed, 0 blocked |
| CP11 Non-regression suite | ✅ done (B11) |
| CP12 Stop, verify, final report | ✅ done (B12–B13) |

## B1. CP1–CP4: completed milestones

- **CP1:** macOS 26.5.2 arm64 (Apple M4, 16 GB). CLI 3.7.0 supports `--runtime native`. Free disk 13.98 GB before the download. Memory: 74 % free.
- **CP2:** `~/pagewright-staging-native` was created with `supabase init` in experimental stack mode. Disabled: realtime, studio, edge_runtime, analytics (and the pooler, which is off by default). `site_url` and the redirect URLs point to `http://127.0.0.1:3001`.
- **CP3:** `supabase stack install --runtime native`. Artifacts come from the CLI-verified `supabase/slim-services` releases (lockfile `supabase/supabase.lock`). Cache `~/.supabase/cache/stack`: **1.8 GB extracted**. Free disk dropped by about 0.86 GB, to 13.13 GB.
- **CP4:** `supabase start --runtime native --eager --preparation on-demand -x realtime,functions,studio,analytics,pooler` gave rc 0. **13 new TCP listeners, all `IPv4 127.0.0.1`.** No IPv6 or UDP listeners. The keys the CLI printed in `logs/start-1.log` were redacted on disk.

**Service versions (native and Docker are identical):** Postgres 17.12.0.009-r0 · PostgREST v16.8-r0 · Auth v2.199.0-r0 · Storage v1.112.4-r0 · Mailpit v1.31.3-r0. Part A §2 expected PostgREST v17.2 for native. The CLI lockfile pinned v16.8 instead, the same as Docker.

## B2. Deviation: artifact download scope

`supabase stack install` downloaded every locked service (12), not only the 5 required ones.

- **Required:** about 810 MB (postgres 500 MB, storage 171 MB, postgrest 78 MB, auth 36 MB, mailpit 25 MB).
- **Unused:** about 1 GB (studio 290, pgmeta 186, edge-runtime 161, analytics 142, imgproxy 100, pooler 61, realtime 50 MB).

The unused artifacts are kept, not deleted. Removing them is offered as a decision for you.

## B3. CP4b: probe stall and recovery

- **Symptom:** the background port probe (`probe-ports.sh`) ran for over 69 minutes with no output and was stopped by you.
- **Cause:** its `while read … done` loop had **no input redirect** (the intended `< <(lsof …)` was missing). So `read` blocked on the task's stdin, which never closes, and the probe never reached its first port. It was not a network hang.
- **Fix:**
  - added the redirect;
  - every `nc` now runs with `-G 1 -w 1 </dev/null`;
  - a 90 s self-kill watchdog was added (`MAX_SECS`).
  
  The faulty version is kept as `probe-ports.sh.bak-stalled`. macOS has no `timeout(1)`: bounds come from per-tool timeouts (`nc -w`, `curl -m`, `PGCONNECT_TIMEOUT`, `statement_timeout`) and from watchdogs.
- **Recovery check (stack still running):**
  - 13 listeners; 0 non-loopback; 13/13 reachable on 127.0.0.1; **0 reachable from the LAN IPv4 address; 0 via IPv6** (::1 and en0 link-local; no global IPv6 address); 0 UDP. Probe time under 1 s.
  - Auth health and Mailpit gave HTTP 200.
  - DB: 0 public tables, 0 users, 0 buckets. **No migration has been applied.**
  - The stack was then stopped with `supabase stop` (data kept, 75 MB). No stack process or port remained.
- **Project integrity after recovery:**
  - tracked diff `b5ad4f98954e2270` (27 files, +1253/−193);
  - untracked files excluding docs `a58db7848b6299db`;
  - `.env.local` / `.example` hashes unchanged;
  - branch `pagewright-phase1a`, HEAD `4963d68`.
- **Operating rule from now on:** every probe or diagnostic runs in the foreground, with stdin from `/dev/null` and an explicit bound. A stalled command is investigated, never silently repeated.

## B4. Outstanding requirements

None. All milestones CP1–CP12 are complete.

## B5. CP5: restart cycle and service health

- **Stop:** `supabase stop` (data kept), then **0 stack processes and 0 stack ports**.
- **Start:** the same explicit `--runtime native` flags, bounded by `perl alarm 240`. "Stack is ready" in 2 s. **No Docker or Podman fallback:** no container was created, and `docker ps -a` is still empty.
- **Ports are stable across the cycle.** Same 13 listeners: 0 non-loopback, 13/13 on 127.0.0.1, 0 from LAN IPv4, 0 via IPv6, 0 UDP.
- **Health (bounded, `curl -m 5`):**
  - Postgres 17.12 with `listen_addresses=127.0.0.1`;
  - Auth `/health` 200 and `/settings` 200;
  - REST root 200 (service and anon);
  - Storage `/bucket` 200 and `/status` 200;
  - Mailpit `/api/v1/info` 200.
- **On-demand and disabled services:** requests to `/realtime`, `/functions`, `/pg` (pg-meta), `/analytics` and `/studio` through the gateway all gave 404. A re-probe right after showed the **same 13 listeners and nothing new**.
- **Limitation in LAN testing:** exposure was tested from this Mac against its own LAN IPv4 and link-local IPv6 addresses (connection refused). No second device was used. A listener on 127.0.0.1 cannot be reached from another host by construction, and the lsof binding check is the primary evidence.
- **Docker staging untouched:** 0 containers; volumes `supabase_db_pagewright-staging` and `supabase_storage_pagewright-staging` present; `~/pagewright-staging` unchanged.
- **Credential note:** one `supabase status --env` call returned single-line JSON, which the redaction filter did not match, so the **local demo keys** appeared in the assistant's own tool output (not in any file, report or log). They are the stock local-development keys (`iss: supabase-demo`), identical on every local Supabase installation, and grant nothing outside this loopback stack. From then on, keys are loaded only through `bin/sb-env.sh`, which prints none.
- **New helpers** (outside the repository): `bin/sb-env.sh` (mode 600; loopback-guarded key loader) and `bin/health.sh`.

## B6. CP6: outbound request protection and provider mocks

**Mechanism.** The new test infrastructure sits in `tests/staging/` (untracked, test-only; the app code is unchanged):

- `egress-guard.cjs`, preloaded into every Node process of a staging run via `NODE_OPTIONS=--require …`:
  - **Socket layer:** patches `net.Socket.prototype.connect`, which every client uses: node:http and https, node-fetch and gaxios, undici and global `fetch`, `tls.connect`. A TCP connection may only go to 127.0.0.0/8, ::1 or `localhost`. Anything else is destroyed with `EPWBLOCKED` before connecting.
  - **DNS:** non-loopback lookups fail.
  - **HTTP layer:** the known provider hosts (Google OAuth, Vertex and Gemini, TTS, OpenAI, Fal, Anthropic, Stripe) are rewritten to the local mock, and fail if no mock is configured.
  - Every blocked or mocked attempt is logged (host and port only) to `~/pagewright-staging-native/logs/egress.jsonl`.
- `mock-providers.mjs`:
  - listens on 127.0.0.1 only;
  - serves the Google OAuth token exchange and Vertex `generateContent`, returning a synthetic PNG at the requested aspect ratio, or text;
  - has failure modes (500, 429, slow) and call counters;
  - answers **HTTP 418 (refused)** for every other provider call and counts it as unexpected.
- `~/pagewright-staging-native/bin/staging-env.sh` (mode 600, outside the repo):
  - loopback-guarded keys;
  - **blanks** every production credential and proxy variable (Google, OpenAI, Fal, Anthropic, Stripe, Vercel, ADC path, Gemini/Google API keys, `GOOGLE_*_BASE_URL`);
  - sets Google to a **throwaway service account** generated locally (`secrets/fake-google-sa.json`, mode 600, never registered with Google);
  - turns the photo feature off and the style library on.

**Negative-control results** (`node tests/staging/egress-guard.test.mjs`, a real network stack, bounded by a 90 s watchdog): **23 passed, 0 failed**.

| Control | Result |
|---|---|
| global `fetch` → example.com; → LAN router 192.168.1.1 | blocked (EPWBLOCKED) |
| `https.get` → api.github.com | blocked |
| `net.connect` → 1.1.1.1:443; → public IPv6; → this Mac's LAN IP; → metadata server 169.254.169.254 | blocked |
| `tls.connect` → 8.8.8.8:443 | blocked |
| `dns.lookup` / `dns.promises.lookup` of public names | fail (ENOTFOUND) |
| Google Fonts download (next/font) | blocked |
| Stripe, OpenAI, Fal and the **Anthropic SDK** | answered by the mock with 418, never reaching the provider; exactly 4 counted |
| **@google/genai + google-auth-library** with a throwaway key | token exchange and image request served by the mock (token=1, image=1) |
| **Implicit credential discovery** (GoogleAuth without credentials: ADC file or metadata server) | fails closed |
| Mock failure mode | the SDK call fails, as the routes' refund paths expect |
| Loopback: the mock and the staging Auth API | still reachable (200) |

Egress log of the run: 20 entries (8 socket, 3 fetch and 2 DNS blocks; 7 mocked).

**The .env.local override check** used Next's own `@next/env` loader on top of the staging env:
- none of the 8 variables in `.env.local` keeps its production value;
- the Supabase URL is the loopback stack; Google is the mock project; OpenAI, Fal and Vercel are empty;
- the only identical value is `GOOGLE_CLOUD_LOCATION = "global"`, which is not a secret.

**Not modified:** firewall, network, DNS or any system configuration. Everything is in-process.

**Limitations:**
- The guard protects Node processes started with the staging env. It does not cover child programs that are not Node (none are used by the routes under test).
- The browser side is controlled separately: the Playwright tests abort every non-loopback request.

## B7. CP7: baseline migrations 00_books + 01–16, synthetic seed, snapshot

- **Snapshot `00-pristine-before-migrations.dump`** (328 KB, `pg_dump -Fc` 17.12) taken first. It is the clean baseline for the reproducibility test.
- **Runner:** `~/pagewright-staging-native/bin/migrate.sh`. One file at a time, `psql -v ON_ERROR_STOP=1 --single-transaction`, `statement_timeout` 60 s, a 120 s bound per file, and a log per file in `logs/migrations/`. Not `00_ALL.sql`. The SQL was not modified.
- **Pre-scan for destructive statements:** only `drop function if exists` before re-creation (01, 05) and `delete` inside function bodies (01, 12). No `drop table`, `truncate`, schema drop or column drop.

| File | Result | Time | Notices |
|---|---|---|---|
| 00_books | ✅ rc 0 | 0.07 s | 4 |
| 01_admin_role | ✅ | 0.06 s | 3 |
| 02_page_comments | ✅ | 0.07 s | 5 |
| 03_book_print_settings | ✅ | 0.06 s | 0 |
| 04_book_shares | ✅ | 0.07 s | 3 |
| 05_usage_and_templates | ✅ | 0.07 s | 3 |
| 06_user_library | ✅ | 0.06 s | 2 |
| 07_image_storage | ✅ | 0.06 s | 2 |
| 08_user_media | ✅ | 0.07 s | 1 |
| 09_billing | ✅ | 0.07 s | 2 |
| 10_kid_groups | ✅ | 0.07 s | 5 |
| 11_book_members | ✅ | 0.07 s | 7 |
| 12_app_errors | ✅ | 0.06 s | 0 |
| 13_ai_spend | ✅ | 0.07 s | 0 |
| 14_ai_text_spend | ✅ | 0.06 s | 0 |
| 15_page_library | ✅ | 0.06 s | 3 |
| 16_picture_books | ✅ | 0.06 s | 5 |

- All 46 notices are first-run `drop policy if exists … does not exist, skipping`. 0 errors, 0 warnings.
- **Schema after 16:**
  - 23 public tables, **all with RLS enabled**;
  - 40 public functions; 36 public policies and 6 policies on `storage.objects`;
  - buckets `book-images` (public) and `book-audio` (public), as designed.
- **Synthetic seed** (`tests/staging/seed.mjs`, through the real Auth admin API and real REST under RLS):
  - 5 users `admin|alice|bob|carol|dave@pw-staging.test`, with random passwords kept only in `secrets/test-users.json` (0600);
  - `admin` is an app admin;
  - alice and bob each own one synthetic book;
  - carol is an editor and dave a viewer on alice's book.
  - No real or production data, and no photos.
- **Snapshot `01-baseline-00-16-seeded.dump`** taken.

## B8. CP8: migration 17 (`17_picture_book_sessions`)

- **Review:** no destructive operation. The only `drop`s are `drop policy if exists` immediately before re-creating the same policy. The bucket upsert forces `book-private` to `public = false`.
- **Applied:** rc 0, 0.07 s. The notices are first-run "does not exist, skipping".
- **Validated:**
  - `picture_book_sessions` and `ai_image_jobs` have RLS on, each with one owner-only policy (`ALL` to `authenticated`, `user_id = auth.uid()`);
  - bucket `book-private` is **private**, 10 MB, png/jpeg/webp;
  - 3 storage policies (insert/select/delete), owner folder only;
  - existing books, members and users intact.
- **Observation, not a defect of 17:** Supabase's default privileges give `anon` and `authenticated` table grants on every new public table (14 for `anon` here). The protection is RLS with no `anon` policy, verified with real requests in B10. PostgREST exposes no `TRUNCATE`.
- **Repeatability:**
  - the second and third runs gave rc 0;
  - the schema fingerprint (public DDL + storage policies + buckets + grants) was **identical** before and after a re-run (`8b73ccb85681e065`).
  - My first fingerprint script had a broken grants query. It was found, fixed, and the comparison repeated with a third run. Only the corrected result is reported.
- **Snapshot `02-after-17.dump`.**

## B9. CP9: migration 18 (`18_style_library`) and reproducibility

- **Review:** no destructive statements.
- **Applied:** rc 0, 0.07 s. A re-run gave rc 0 with an **identical** fingerprint (`9e6222d0e2fd9a61`).
- **Validated:**
  - `user_styles` and `style_favorites` have RLS on, with owner-only policies;
  - check constraints: custom id `^custom-[a-z0-9]{4,40}$`, name 1–80, version 1–100000, style JSON object < 16 KB, favorite id `^[a-z0-9-]{1,64}$`;
  - legacy data intact (books 2, users 5); 27 public tables.
- **Snapshot `03-after-18.dump`.**
- **Clean-baseline reproducibility:**
  - `pristine` was restored into a separate database `pw_repro` in the same loopback cluster. There were 29 expected restore errors, all about `supabase_admin`-owned default privileges or internal grants that the `postgres` role may not recreate; none concern app objects.
  - Applying 00_books and 01–18 in order: all rc 0.
  - Compared with the incrementally migrated main DB: **schema, policies, buckets and grants all identical** (374 grants to API roles each).
  - A **second full pass** of 00–18 on `pw_repro` also gave all rc 0 with unchanged fingerprints, so the set is re-runnable as the SQL README claims. That README claim is now **verified**, not assumed.
  - `pw_repro` is kept (synthetic, schema only).

## B10. CP10: real Supabase integration tests

### Launch of the staging app (prerequisite gates)

- **The user's dev server (`npm run dev`, PIDs 9935/9950/9951, :3000) was stopped gracefully (SIGINT)**, as the brief allows. A second `next dev` in the same folder collides on `.next/dev/lock`, and a production build was unsafe: an old build inlines the production Supabase URL, and a new one needs Google Fonts. It is restarted at the end (B12).
- **The staging server** is `next dev -H 127.0.0.1 -p 3001`, started with `bin/staging-env.sh`:
  - the listener (PID 47452) is on **127.0.0.1:3001 only**; its process tree has no other TCP or UDP listener;
  - the **guard was proven loaded** in all 3 Node processes of the server (a `guard-loaded` line per PID; the PID of the server that listens is among them).
- **Client bundle:**
  - 18–19 chunks of `/login` and `/studio` contain the staging API `127.0.0.1:25548`;
  - **0 chunks contain the production Supabase host.**
- **Outbound traffic of the app during all tests** (egress log):
  - 30 Vertex requests and 1 OAuth token request were **rewritten to the mock**;
  - **1 unexpected request blocked**: `next dev`'s own update check (`registry.npmjs.org/-/package/next/dist-tags`). This is a real-world negative control.
  - No other outbound attempt. The mock saw **0 unexpected provider calls**.
- **Browser:** every non-loopback request is aborted. 0 such requests were made.

### Results

| Suite (`tests/staging/…`) | What is real | What is mocked | Result |
|---|---|---|---|
| `egress-guard.test.mjs` | Node network stack, SDKs | providers (by design) | **23/23** |
| `integration-api.test.mjs` | GoTrue, PostgREST + RLS, Storage, credit and job ledgers, supabase-js | nothing | **85/85**, plus 1 blocked check replaced by the real-expiry test below |
| `integration-routes.test.mjs` | Next.js routes `/api/picture-book-art` and `/api/edit-picture`, @supabase/ssr cookie sessions, RLS, Storage, credit and job ledgers, the Google SDK path | **the AI provider only** (counted per test) | **54/54** |
| `browser-styles.test.mjs` | real login page, Chromium, `user_styles`/`style_favorites` under RLS | nothing (no AI call) | **15/15** |
| `expired-session.test.mjs` | real GoTrue expiry (`jwt_expiry` temporarily 20 s, then restored to 3600 byte-for-byte), PostgREST, the app route | nothing | **7/7** |

**Total: 184 passed, 0 failed.** That is 161 against Supabase and the app, plus 23 guard controls.

### Authentication and RLS matrix (real)

| Case | Result |
|---|---|
| Sign-in with password; wrong password; unknown user | ✅ / refused / refused |
| Anonymous: read books, insert book, sessions, jobs, styles, credits | none / refused / none / none / none / refused |
| Bob → alice's book: read, update, delete, create as alice | 0 rows / 0 / 0 / refused (with-check) |
| Carol (editor) → alice's book: read, update, delete | ✅ / ✅ / refused |
| Dave (viewer): read, update | ✅ / refused |
| Admin: all books, `admin_list_users`; non-admin `admin_list_users` | ✅ / ✅ / refused |
| Tampered JWT (sub switched), malformed token | 401 (REST), 403 (Auth), 401 |
| **Expired access token (real expiry)** | Auth rejects at once. REST rejects past PostgREST's documented **30 s clock-skew leeway** (`PGRST303 JWT expired`); 5 s after expiry it still answered 200. |
| Expired access + valid refresh, through the app | the route renews the session (designed `@supabase/ssr` behaviour) |
| Expired access + **revoked** refresh (signed out) | **401** |
| Sign-out | the refresh token can no longer be exchanged |
| `usage_events` direct read | refused (no grant) |

### Private Storage matrix (real)

| Case | Result |
|---|---|
| Owner upload / download in own `book-private` folder | ✅ |
| Cross-user upload, download, list, delete, signed-URL minting | all refused |
| Anonymous upload / download | refused |
| Non-image file into `book-private` | refused (mime allow-list) |
| Public URL of a private object | fails (no public fallback) |
| Signed URL: immediate / tampered / **after expiry (2 s TTL, checked at 4 s)** | 200 / fails / **fails** |
| Upload into another user's folder of the public bucket | refused |
| A picture drawn from a private reference (route) | stored **private**, signed link only, public URL fails, other user cannot download |
| Bucket stays private after all runs | ✅ |

### Picture-book sessions, idempotency and credits

- **Sessions** use the same client calls as `src/lib/pictureBookSessions.ts`:
  - create, autosave, list for resume, close all work;
  - cross-user read, update and spoofed insert are refused;
  - over-size state, non-object state and unknown status are refused by the DB;
  - **4 concurrent autosaves** all succeed, and the stored state is one complete write.
- **Routes**, with the AI provider mocked and counted:

| Case | Provider calls | Credits | Result |
|---|---|---|---|
| No session; tampered cookie | 0 | 0 | 401 |
| New sheet | 1 | 1 | stored in the user's folder; metadata = provider + measured 1248×832; reference, not base64; ledger `done`; cost counter row |
| Same key, same payload | 0 | 0 | replay |
| Same key, different payload | 0 | 0 | **412** |
| Bob with alice's key | 1 (his) | 1 (his) | his own picture; alice's result not leaked |
| Key still running | 0 | 0 | **409** |
| Provider failure | 1 (failed) | reserved, then **refunded** | **502** `refunded: 1`; ledger `failed` |
| Retry of the failed key | 1 | 1 | 200, ledger `done` (failed-page recovery) |
| **Interrupted request** (client aborts mid-draw) | 1 in total | 1 in total | the server finished; the retry is a replay |
| **3 simultaneous requests, one key** | 1 | 1 | one 200, two 409 |
| Page from own sheet reference | 1 | 1 | ✅ |
| Page using **another user's** sheet | 0 | 0 | 400 |
| Child photo (feature off) | 0 (and no photo check) | 0 | **403**, nothing stored |
| User at monthly limit (0) | 0 | 0 | 429; ledger `failed` |
| **Edit with Words** (`/api/edit-picture`): ledgered edit, replay, different change, other user's picture, provider failure, plain inline edit | 1 / 0 / 0 / 0 / 1 failed / 1 | 1 / 0 / 0 / 0 / refunded / 1 | 200 / replay / 412 / 400 / 502 / 200 |

**Provider-side charging is NOT validated:** the provider is a mock. Only the app's own credit ledger and spend counter are verified.

### Style library (real tables and browser)

- **API:**
  - custom style save (the exact `upsert … onConflict user_id,id` of `styleStore.ts`) creates version 1, and saving again gives **version 2 in place**;
  - a preset id or an oversize style is refused;
  - bob's same id creates his own row and leaves alice's untouched;
  - favorites: star, a duplicate star (23505, which the app tolerates), a custom style star, a malformed id refused, un-star; cross-user and anonymous see nothing.
- **Frozen snapshots (route + mock prompt capture):** a book's snapshot of **version 1** is drawn with v1's prompt after the account's style was edited to **version 2** (the v2 text is absent). A line-art snapshot for a color book gives 400.
- **Browser** (alice, real login):
  - the gallery shows **18 color library styles (10 new + 8 classic) + her 2 valid custom styles from the DB**;
  - no device-only notice (the account store is active);
  - **Bold & Easy is not offered and no Bold & Easy preview appears anywhere**;
  - **exactly the 2 approved previews** (Magical Watercolor, Cinematic 3D, 1184 px) load, labelled "AI preview";
  - "Recommended" badges are present;
  - starring through the UI writes a `style_favorites` row, the Favorites filter shows exactly it, and un-starring removes it;
  - **bob's** gallery shows the 18 library styles and none of alice's;
  - 0 page errors.
  - Screenshot: `~/pagewright-staging-native/logs/staging-style-gallery-favorites.png`.
- 8 legacy + 12 new = 20 presets. The 2 line-art presets (including Bold & Easy) are, correctly, not in the color picture-book gallery. The full catalogue is covered by the unit suite (`style-library.test.mts`), run in B11.

### Test-side corrections made during the run (no app code changed)

1. The route tests uploaded references under arbitrary names. The app accepts only content-addressed ids (`<uid>/<sha256>.<ext>`, `serverAssets.ownAssetPath`), so the tests now name them that way. The assertions are unchanged.
2. **The synthetic books had a page without `lines`, which crashed `/studio`** (`editorPreflight.ts:82` reads `p.lines.some`). The seed now writes pages in the app's real shape. **Observation (pre-existing, not 1A/1B):** the library screen does not tolerate a malformed page coming from the database (the column accepts any JSON).
3. The browser test needed the English UI (`pagewright-lang`, as the repo's E2E harness sets it) and the form's submit selector.
4. The expected card count is derived from the DB (18 + the user's valid custom styles), not hard-coded.
5. The first expiry run checked REST 5 s after expiry (inside PostgREST's leeway). It now also checks after the leeway; the 5 s observation is kept as INFO.

### Not executed (and why)

- **Book sharing links (`04_book_shares`), PDF export with private pictures, kid groups / supervisors (`10_kid_groups`):** no route-level test was written in this round. The existing E2E suite covers their UI against a mocked Supabase only.
- **Photo-from-child flow:** disabled by design. Only its refusal (403) was tested.
- **"Incomplete book" protection:** client logic (`checkBook`), covered by unit tests, not by integration.
- **Provider-side billing:** mocked; cannot be validated locally.

## B11. CP11: non-regression (run sequentially, each bounded)

| Step | Result |
|---|---|
| `tsc --noEmit` | ✅ 0 errors |
| `eslint` | 14 errors, **all in `ds-bundle/_vendor/react.js`** (vendored/generated, untracked; known exception from earlier rounds); 1211 warnings, pre-existing. The new `tests/staging/` files are **clean**: the CommonJS preload carries a documented `no-require-imports` exception, and 2 warnings were fixed. |
| `check:i18n` | ✅ 1562 keys scanned, 1628 translated |
| Unit (`test:unit`) | ✅ **42/42 files, 883 PASS** |
| SQL on PGlite (`test:sql`) | ✅ **149 PASS**, "ALL PASSED" |
| E2E (`tests/e2e/run.mjs`) | ✅ **56/56 files, 690 PASS, 0 FAIL**. This is the 3rd run; see below. |
| `next build` | ✅ rc 0 (repo's normal environment, as in earlier rounds, so `.next` is left in its normal state) |

**E2E runs, all reported.** The E2E suite mocks Supabase **in the browser**, against the staging server.

1. **Run 1** (`BASE_URL=http://127.0.0.1:3001`): 27/56 files.
   - Cause: `mockSupabase.mjs` takes the Supabase URL from the environment or `.env.local`. It was not given, so the mocks waited for the **production** URL while the app used staging.
2. **Run 2** (staging URL given): 29/56 files.
   - Cause: `mockSupabase.mjs` sets its session cookie with a hard-coded `domain: 'localhost'`, so it is not sent to `127.0.0.1`.
3. **Run 3** (`BASE_URL=http://localhost:3001`, which is still loopback): **56/56, 690 PASS**.

Both failures were harness configuration, not app regressions. No test was changed or weakened.

**E2E finding (important):**
- During the valid E2E run, the server made **4 Text-to-Speech calls** (`texttospeech.googleapis.com/v1/text:synthesize`). They came from the children's coloring pages (`/kids/<code>?book=…`, `/studio/color?book=…`) reading the page aloud, which most likely means `kid-groups.test.mjs` and `kids-coloring.test.mjs`; those tests do not mock `/api/tts`.
- Here the guard rewrote them to the mock, which refused them (418), and nothing reached Google.
- **Consequence for earlier rounds:** the E2E suite ran in rounds 1–2 against the user's `npm run dev` with the real Google credentials of `.env.local`. Those runs most likely made a few **real (paid, very small) Google TTS calls**. That cannot be verified retroactively from here; the Google Cloud billing report for project TTS usage on those dates would show it.
- **Recommendation:** mock `/api/tts` in those E2E tests (as `kids-pwa` and `picture-book` already do), or always run E2E behind the staging guard.

## B12. CP12: shutdown and verification

- **Staging app** (`next dev`, 127.0.0.1:3001) and **provider mock** (127.0.0.1:4599): stopped by their own PIDs.
- **The user's dev server was restarted** with `npm run dev` in the repo:
  - clean environment (no `NODE_OPTIONS`, no staging variables: 0 staging markers in its environment);
  - listening on `*:3000` exactly as before (now detached; log in `~/pagewright-staging-native/logs/user-dev-server-restarted.log`).
- **Native stack:** `supabase stop` (data **kept**: `~/.supabase/stacks` 95 MB). **0 stack processes. 0 of the 15 staging ports open** (13 stack ports, 3001, 4599).
- **Remaining non-loopback listeners on the Mac:** only the user's dev server (:3000) and Steam, the same as before the round.
- **Snapshots preserved** (`~/pagewright-staging-native/snapshots`):
  - `00-pristine-before-migrations.dump` 324 KB;
  - `01-baseline-00-16-seeded.dump` 462 KB;
  - `02-after-17.dump` 470 KB;
  - `03-after-18.dump` 475 KB.
  - The `pw_repro` database is kept inside the stack.
- **Docker untouched in this round:**
  - 0 containers;
  - volumes `supabase_db_pagewright-staging` and `supabase_storage_pagewright-staging` plus 7 other projects' volumes;
  - networks bridge/cftest/host/none; 16 images;
  - no prune, no deletion, no global change.
- **Repository:**
  - branch `pagewright-phase1a`, HEAD `4963d68`; `main` `a76f4df` untouched; 0 stash entries;
  - tracked diff `b5ad4f98954e2270` (27 files, +1253/−193), **identical to the start of the round**;
  - untracked files excluding `docs/` and `tests/staging/`: `a58db7848b6299db`, identical;
  - **new this round:** 9 test files in `tests/staging/` and this report;
  - `.env.local` / `.env.local.example`: `b9407e21af60786a` / `7d1d1a96f6d93543`, unchanged.
  - **No app source (`src/`, `sql/`, `scripts/`, `public/`) was changed.**
- **Resources at the end:**
  - free disk 13.17 GB (never below 13.1 GB; floor 10 GB);
  - memory 57 % free; swap 3.4 / 5 GB;
  - artifact cache 1.8 GB (about 1 GB of it unused services; B2).

## B13. Summary of the native round (the 18 report items)

1. **Executive summary:**
   - The Supabase CLI native runtime gives true loopback-only staging on this Mac.
   - Every safety gate passed: isolation, restart, outbound guard, environment.
   - Migrations 00_books and 01–18 were applied **only** to native local staging.
   - They are reproducible from a clean baseline and re-runnable.
   - 184 integration checks against real Supabase/Next passed, and the full non-regression suite is green.
2. **Isolation:** B1, B3, B5. All 13 listeners on 127.0.0.1; LAN/IPv6 refused; stable across restarts; the app on 127.0.0.1:3001.
3. **Network evidence:** lsof binding lists and bounded per-port probes (`probe-ports.sh`).
4. **Database identity:** `127.0.0.1:24197`, `listen_addresses=127.0.0.1`, Postgres 17.12, stack id `6d55b3fc…`; the folder is not linked to any hosted project (guarded in `sb-env.sh`).
5. **Environment protection:** B6. Production credentials blanked and verified with `@next/env`; egress guard; providers mocked; client bundle free of the production host.
6. **Migrations:** B7–B9. All rc 0, no SQL modified, re-runs identical, clean-baseline reproduction identical.
7. **Real integration results:** B10.
8. **Auth/RLS matrix:** B10.
9. **Storage matrix:** B10.
10. **Sessions and idempotency:** B10.
11. **Style compatibility:** B10.
12. **Test counts:**
    - integration 184/184;
    - unit 883 (42 files);
    - SQL 149;
    - E2E 690 (56 files);
    - tsc 0 errors;
    - eslint 14 errors, all in a vendored file;
    - i18n OK; build OK.
13. **Real versus mocked:**
    - Real: Supabase Auth/REST/Storage/Postgres, Next routes, the browser.
    - Mocked: AI providers only (Google Vertex/OAuth served, the others refused).
    - Not validated: provider-side billing.
    - The E2E suite mocks Supabase in the browser by design.
14. **Resources:** B2, B12.
15. **Files:**
    - `tests/staging/*` (9 new) and this report, inside the repository;
    - everything else under `~/pagewright-staging-native` (helpers, secrets 0600, logs, snapshots).
16. **Outstanding risks and limitations:**
    - The native runtime is **experimental** (CLI 3.7.0).
    - Unused artifacts take about 1 GB.
    - PostgREST's 30 s JWT leeway (by design).
    - `/studio` crashes on a malformed page from the DB (pre-existing).
    - **E2E tests that do not mock `/api/tts` likely made small real TTS calls in earlier rounds** (B11).
    - Sharing links, PDF export with private pictures and kid groups are untested at integration level.
    - The guard covers Node processes only (the browser is guarded by Playwright).
17. **Recommended next steps (each your decision):**
    - (a) mock `/api/tts` in `kid-groups`/`kids-coloring` E2E;
    - (b) optionally remove the unused native artifacts (about 1 GB);
    - (c) integration tests for sharing, PDF export and kid groups;
    - (d) harden the library screen against malformed pages;
    - (e) the Bold & Easy preview stays unresolved (R15).
18. **Ready for Phase 1C?** Staging validation of 1A–1B is complete and green, within the limits above. This is **not** a production-readiness claim, and Phase 1C has **not** been started; it awaits your approval.
