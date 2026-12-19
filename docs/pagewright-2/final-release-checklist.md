# Pagewright 2.0: final release checklist

This checklist supersedes the order in `release-plan.md` §4 wherever the two differ. The SQL, smoke tests and rollback SQL in `release-plan.md` §4–5 still apply.

Each box is one step. Each lettered gate needs its own explicit owner approval before anything in it runs.

## 0. State now (2026-12-19)

- **Production:** `main` = `d9ea839`, the privacy hotfix, live on Vercel Production (deployment 8690357887).
  - A child's photo is refused with 403 by `/api/picture-book-art`.
  - The picture-book dialog has no photo picker.
- **Release branch:** `pagewright-phase1a`, local only, never pushed.
  - It is 7 commits ahead of `origin/main` and 0 behind.
  - `c0d38bb` merged the hotfix: the photo-hero guard runs first, whatever `FEATURES.photoHero` says.
  - The commit after it **turns off photo to coloring page**:
    - `/api/photo-to-line-art` returns 403 before reading the body;
    - the AI Studio panel is hidden;
    - the switch is a constant, not an env flag.
  - See `photo-features-restore-requirements.md` for what a restore needs.
- **Checks on `c0d38bb`** (they were run again on the new head; see the commit report):
  - tsc: 0 errors.
  - unit: 58/58.
  - SQL: 219/219.
  - ESLint `src tests`: 0 errors.
  - i18n: OK.
  - Production build: OK, built in a clean worktree with no `.env.local` and placeholder Supabase values.
  - Local `next start` smoke test: photo requests return 403 (also with `consent:true`), and pages return 200.
- **Privacy audit:** the owner ran the read-only audit and every count was zero. It will be repeated to cover the full exposure window, up to the hotfix deploy at about 2026-12-19 16:41 UTC.

## Gate A: before anything remote

- [ ] The second privacy audit is run and is still all zero. If it is not, stop and use the containment plan from Checkpoint B.
- [x] Photo-to-line-art decision: **switched off** in the release branch (section 6).
- [ ] Decide whether to also switch it off in production **before** Pagewright ships. That would be a second isolated hotfix on `main`, the same shape as `d9ea839`. Until then, production still allows it: the audit found zero uses, but the feature is live.
- [ ] Review the diff `origin/main...pagewright-phase1a`: 274 files, mostly new; `src/` and `sql/17–23` matter most.

## Gate B: production backup (the owner runs these; Claude gets no credentials)

- [ ] **Database backup:** take a Supabase backup or PITR restore point, and note its time.
- [ ] **`pg_dump`** of schema and data, made by the owner with their own connection string. Store it encrypted and outside the repo.
- [ ] **Function definitions** needed for the SQL 22 rollback:
  - `select pg_get_functiondef('public.get_shared_book(uuid)'::regprocedure);`
  - `select pg_get_functiondef('public.kid_book(uuid,uuid)'::regprocedure);`
- [ ] **Storage:** a metadata-only listing of the buckets (bucket, object count, total size), with `select bucket_id, count(*), sum((metadata->>'size')::bigint) from storage.objects group by 1;`. Copying the objects themselves isn't needed: the release changes no existing object.
- [ ] **Vercel env:** in both Production **and** Preview, `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is unset or `0`. The code guard makes the flag inert, but keep it off anyway. No new variables are needed.

## Gate C: schema check and migrations (production SQL, owner-approved)

- [ ] Run the pre-check from `release-plan.md` §4 step 6: 13–16 present, 17–23 absent. **Stop** if 13–16 are missing.
- [ ] Run `sql/17` → `sql/23` **one file at a time**, in order, never `00_ALL.sql`. After each file, run its post-check (§4 step 7).
- [ ] Final checks:
  - `book-private` exists with `public = false`, and has 3 policies;
  - `redact_private_refs` returns the all-zero token for the real-shaped test token;
  - RLS is on for the 6 new tables.
- Why this comes first: everything is additive, so production on `d9ea839` keeps working on the new schema. SQL 22 must be live before any private picture can exist.

## Gate D: push and review, avoiding a production-connected Preview

The Vercel GitHub integration builds a Preview for every pushed branch, and Preview uses the **production** Supabase project. Pick one option:

- [ ] **D1 (recommended).** First, on the branch, add a separate commit with `vercel.json` = `{"git":{"deploymentEnabled":{"pagewright-phase1a":false}}}`. Then push and open the PR.
  - The Vercel docs confirm per-branch rules and that unlisted branches (main) still deploy.
  - The docs do not state that the rule is read from the pushed commit. So after the push, check `gh api repos/jpapad/Editorial/deployments?ref=pagewright-phase1a`, which should return no deployment.
  - Even if a Preview does appear: photo-hero is hard-off, the app falls back without 17–23, and no test data may be created there.
- [ ] **D2.** The owner turns off Preview deployments (or removes production env vars from Preview) in the Vercel dashboard before the push. This is a Vercel settings change that needs separate approval.
- Do **not** rely on the Ignored Build Step: it still creates a (cancelled) deployment, and the build starts with the env vars.
- [ ] CI and review pass on the PR.

## Gate E: deploy

- [ ] `origin/main` is still `d9ea839`, or contains it. Re-merge and re-test if `main` moved.
- [ ] Merge the PR with a normal merge, so Vercel deploys Production.
- [ ] Check with `gh api` that the Production deployment of the merge commit is `success`.
- [ ] **Privacy re-check on production,** with synthetic payloads only:
  - both photo requests (`sheet` and `page`, with and without `consent`) return **403** `photoDisabled`;
  - `/api/photo-to-line-art` returns **403** `photoDisabled` for any body;
  - the dialog chunk has no photo picker, and the AI Studio has no "Photo to coloring page" panel.
- [ ] Smoke tests from `release-plan.md` §4 step 9, with no paid AI calls unless separately approved.
- [ ] Watch `app_errors` and the AI spend counter for 24–48 h.

## Rollback (changed by the hotfix)

- **Promote the `d9ea839` deployment (8690357887), never an older one.**
  - `c4ea624` and every deployment before `d9ea839` still contain the photo-hero feature.
  - They are behind Vercel Authentication (401 on their URLs), but promoting one would re-expose the feature publicly.
  - Instant Rollback lists them, so pick carefully.
- ⚠️ **`d9ea839` still allows photo to coloring page.** Its panel is visible and `/api/photo-to-line-art` works, storing results in the public `book-images` bucket. Rolling back to it re-enables that feature until a fix ships. If a rollback is needed and time allows, prefer one of these:
  - a revert commit on `main` that keeps both photo guards;
  - a production hotfix that switches off photo-to-line-art first (see Gate A), which then becomes the safe rollback target.
- The schema stays as it is: 17–23 are backward compatible with `d9ea839`.
- The SQL rollback of individual migrations is unchanged (`release-plan.md` §5).
- Re-running the old 22 definitions re-opens the share-link disclosure. Do it only while no private picture exists.

## 6. Photo to line art: switched off in the release

- **Release branch:** off. The server returns 403 for every request, before it reads the body, charges a credit, runs the safety check, calls a provider or touches storage. Old clients get the same 403.
  - The AI Studio panel is hidden.
  - The implementation and existing user assets are untouched.
  - Text-to-coloring, sketch cleanup, change picture, series and every other tool are unchanged.
  - Tests: `tests/unit/photo-to-line-art-off.test.mts`. It fails if the switch is turned on.
- **Production (`d9ea839`) and the rollback target:** still **on** (see Rollback and Gate A).
- **Why it is off:**
  - the UI invites family pictures (children);
  - there is no guardian consent;
  - the notice names only OpenAI, although Google is tried first;
  - the safety check is skipped silently when it can't run;
  - results go to the public bucket.
- **Restoring it:** follow `photo-features-restore-requirements.md`: private storage, server-enforced consent, accurate provider disclosure, fail-closed safety, and access-control tests.
