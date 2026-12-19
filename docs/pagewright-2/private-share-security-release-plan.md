# Private pictures: share-disclosure security release plan

> **Status:** release blocker. Nothing in this plan has been applied to production. No production data, share link or private record was read to write it.
> Prepared in Phase 2.0 (2026-12-19) on branch `pagewright-phase1a`, which is uncommitted.

## 1. Summary

Two disclosure paths were found. Both are now fixed on the branch and verified on the isolated native staging stack.

| # | Path | What leaves the owner | Found | Fix |
|---|---|---|---|---|
| A | Share link (`get_shared_book`, sql/04) and classroom (`kid_book`, sql/10) | The private picture's **reference**: `pw-private:book-private/<owner user id>/<sha256>.png`. The picture itself stays unreadable, because only the owner can sign it. | 1E.6 | `sql/22_private_share_redaction.sql` |
| B | The book row, which every collaborator reads (book_members, sql/11), and community templates (`book_templates`, sql/05), which every signed-in user reads | A **low-resolution copy of the private picture itself**. The page snapshot (`thumbnailDataUrl`, a raster of the page captured in the owner's editor) is stored with the page. Templates also carried the raw reference. | **2.0 (new)** | Client fix in `src/utils/privateAssets.ts`, `src/utils/storage.ts` and `src/utils/templates.ts` |

**Production exposure today: none, based on the code.**
- The private-picture feature is not in production:
  - main `a76f4df` has no `book-private` bucket, no `pw-private:` tokens and no `src/utils/privateAssets.ts` (checked with `git grep` against `main`);
  - sql/17, which creates the bucket, is not applied to any real database;
  - the only producer of private pictures (the personalised "photo hero" book) is off by default (`NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO`) and uncommitted.
- So this is a **release-ordering blocker**, not a live incident.
- *Caveat:* the production database was not inspected (the brief forbids remote connections). The statement rests on the code and on the migration record. The Phase 1E report said sql/22 fixed "a leak that exists in production today", and **that was wrong**. It is corrected there.

## 2. Root cause

- **A. The share and classroom functions return the stored pages.** A book stores a private picture as a stable token that names the owner and the file. `get_shared_book` and `kid_book` are `security definer` functions that return `pages` with only coloring progress and thumbnails removed, so the token went out unchanged. Signing was correctly refused, so the picture never left; the identifiers did.
- **B. A page snapshot is a raster of what the owner sees.** The owner's editor turns tokens into signed links and draws the real picture. `captureStage()` hides only editor overlays, so the snapshot (pixel ratio 0.2; 122×158 px for an 8.5×11 page) contains the picture.
  - **Collaborators:** `saveBook()` stored the snapshot in `books.pages`, which collaborators read under RLS.
  - **Community templates:** `publishTemplate()` published page snapshots, plus one as the template thumbnail, and the raw token, to every signed-in user.
  - **Not affected:** the share link and the classroom already strip `thumbnailDataUrl`, and versions (`versions.ts`) and volumes strip snapshots too.

## 3. Exactly what was disclosed (in staging; nothing in production)

- **A:** to anyone with a share link or a classroom token:
  - the owner's auth user id (UUID);
  - the SHA-256 of the private file and its storage path in `book-private`.
- **B:** to every collaborator of the book (editors and viewers):
  - a 0.2× raster of each private page;
  - measured in `tests/staging/browser-private-export.test.mts`, before the fix, 86% of the snapshot's pixels were the private test picture's own colours.

  If the owner published the book as a template, every signed-in user would get that raster plus the token.

## 4. Affected code paths

| Path | File | Status |
|---|---|---|
| Share link data | `sql/04_book_shares.sql` → `get_shared_book` | redefined by sql/22 (pages wrapped in `redact_private_refs`) |
| Classroom data | `sql/10_kid_groups.sql` → `kid_book` | redefined by sql/22 |
| Book save | `src/utils/storage.ts` (`saveBook`, `createBook`, cover) | `withoutPrivateSnapshots()` before `toStable()` |
| Template publishing | `src/utils/templates.ts` (`cleanPages`, thumbnail) | redacts references, drops private-page snapshots, previews only non-private pages |
| Signing | `src/utils/storage.ts` `openPrivate`, Storage RLS (sql/17) | unchanged and correct: owner-only |
| PDF export, collaborators' canvas | `CanvasEditor.tsx` placeholder | unchanged and correct (1E.6) |

## 5. Migration dependencies

- `sql/22` depends only on `sql/04` (`book_shares`, `get_shared_book`) and `sql/10` (`kid_book`). It uses `to_jsonb(b)->'bleed'`, which is safe without sql/03.
- It does **not** depend on sql/17–21. On data with no private tokens, `redact_private_refs` changes nothing.
- The client fix (B) has no database dependency. It ships with the branch's application code.
- **Ordering rule:** sql/22 and the client fix must be live **no later than** sql/17 plus any code that can write private pictures. The private-picture feature must never be released without both.

## 6. Is an isolated minimal hotfix possible?

**Yes, technically.**
- **sql/22 alone:** it can be applied to production on its own, because it is additive (`create or replace`, same signatures and grants) and idempotent.
- **The client fix:** it is three small functions in three files, and could be cherry-picked onto main without the rest of Pagewright 2.0.

**It is not needed as an emergency hotfix,** because production has no private pictures. The recommended path is to ship it **in the same release as**, or before, sql/17 and the private-picture code. That avoids a production change outside the normal release.

## 7. Compatibility risks

1. **Function-body drift.** sql/22 restates both functions; the diff against sql/04 and sql/10 is only the `redact_private_refs(...)` wrapper (checked in 2.0). If production's live definitions were ever edited by hand, the redefinition would overwrite those edits. Before applying, compare against `pg_get_functiondef` in production (read-only), which needs approval.
2. **Cost on large books.** The redaction converts the pages JSON to text and back, with two regexps, on every share or classroom read. Books with embedded data URLs can be megabytes. Measure on the largest real book (read-only) before release, or accept it (shares are low-traffic).
3. **Owner UX.** The owner's library cover and Assemble tiles no longer get a stored snapshot for private pages. They show the striped placeholder after reload; the in-session snapshot still works.
4. **Templates.** A template made from a private book shows the "private picture" placeholder on those pages. This is intended.
5. **Existing rows.** Rows saved before the fix keep their snapshot until the next save. In production none exist (§1). For staging or local data, run the clean-up query in §9.

## 8. Validation requirements (before any production release)

- [x] Unit: `tests/unit/private-snapshots.test.mts` (14 checks). Covers snapshot stripping, redaction, templates and immutability of the input.
- [x] SQL (PGlite): the sql/22 section of `tests/sql.test.mjs` (7 checks).
- [x] Staging browser: `tests/staging/browser-private-export.test.mts`.
  - Owner PDF, editor and viewer, non-member, share visitor, outbound requests.
  - **The new check:** no snapshot of a private page is stored after the owner's session. It failed before the fix (86% private pixels) and passes after (0 private-page snapshots, 3 ordinary ones).
- [ ] **Production preconditions, each needing approval:**
  - read-only `pg_get_functiondef` comparison;
  - a backup;
  - applying sql/17–22 in order;
  - a smoke test with a synthetic private picture on a throwaway account.

## 9. Production backup and rollback plan (not executed)

1. **Backup.** Take a Supabase backup or PITR point before the migration window. Save the current definitions:
   ```sql
   select pg_get_functiondef('public.get_shared_book(uuid)'::regprocedure);
   select pg_get_functiondef('public.kid_book(uuid,uuid)'::regprocedure);
   ```
2. **Apply** sql/22, after sql/17–21, in a single SQL Editor run.
3. **Verify:**
   - share a synthetic book that holds a private picture; the share JSON must hold only the all-zero token;
   - the share page shows the placeholder;
   - the owner still sees the picture.
4. **Roll back the database:** re-run the saved definitions from step 1 (or the bodies in sql/04 and sql/10), then `drop function public.redact_private_refs(jsonb);`. No data is changed by sql/22, so nothing else needs restoring.
5. **Roll back the client:** redeploy the previous build. The client fix only removes data from new writes, so rolling back loses nothing.
6. **Clean up existing rows** (only where private pictures were ever saved; never needed in production today):
   ```sql
   update public.books b set pages = (
     select jsonb_agg(case when p::text like '%pw-private:%' then p - 'thumbnailDataUrl' else p end order by ord)
     from jsonb_array_elements(b.pages) with ordinality e(p, ord))
   where b.pages::text like '%pw-private:%thumbnailDataUrl%' or b.pages::text like '%thumbnailDataUrl%pw-private:%';
   ```

## 10. Required user approvals

1. Approval of this plan and of the client fix (B).
2. Read-only production checks: `pg_get_functiondef`, and the size of the largest book.
3. A production backup and the migration window for sql/17–22.
4. The deployment that enables any private-picture producer. The photo hero must stay off until 1–3 are done.
5. Optionally, enabling the photo hero, which is a separate product decision.

**This remains an explicit production release blocker** until items 1–4 are approved and done.
