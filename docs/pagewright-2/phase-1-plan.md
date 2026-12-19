# Pagewright 2.0 — Phase 1: Visual Intelligence Engine — plan

This plan builds on the existing picture-book pipeline. That pipeline consists of:

- `/api/plan-picture-book` (the story plan);
- `/api/picture-book-art` (sheets, drafts and finals, built by `pictureBookArtWithFallback`);
- `PictureBookDialog`;
- `assemblePictureBook`.

Nothing is rewritten in parallel. Each phase changes the existing files listed under it.

## What the code does today (found while inspecting)

| # | Problem | Where |
|---|---|---|
| 1 | The route returns the picture as a base64 data URL. A 4K PNG is 8–15 MB, which is over Vercel's 4.5 MB response limit. | `api/picture-book-art/route.ts` |
| 2 | The image size is read only from PNG headers. A JPEG or WebP answer falls back to a **made-up 1024×1024**. OpenAI sizes are assumed from the size that was requested. | `googleImage.ts` `pngSize`, `aiGenerator.ts` |
| 3 | A final is labelled "HD" whenever the call succeeded, even when the fallback (OpenAI, 1024–1536 px) drew it. | `PictureBookDialog.tsx` |
| 4 | The plan, sheets, drafts and finals exist only in React state. Closing the dialog loses paid work. | `PictureBookDialog.tsx` |
| 5 | A retry after a dropped connection charges again, even if the server already finished the picture. | route + dialog |
| 6 | `build()` silently skips story pages that have no picture. | `PictureBookDialog.build` |
| 7 | Sheets are matched to characters **by position**. With a sheet missing, the route names character A while attaching B's sheet (`cast.slice(0, images.length)`). | `sheetsFor` + route |
| 8 | The photo safety check **fails open**: it is skipped when Google is off or the check errors, and the photo is still used. The sheet drawn from the photo then lands in the public `book-images` bucket when it is saved to a series. | route, `bookSeries.saveSeries` |
| 9 | The page check returns `null` both for "couldn't run" and when parsing failed. A garbled answer reads as "no problems". | `pageCheck.ts`, `lineArt.checkPicture` |

## 1A — Production reliability (implemented in this round)

**Data structures** (`src/lib/imageAsset.ts`, pure and client-safe):

- `ImageMeta` has these fields:
  - `provider`, `model`;
  - `width`, `height`, measured from the bytes;
  - `requestedQuality`, `requestedSize`;
  - `deliveredSize`, one of `"4K" | "2K" | "1K" | "small"`, taken from the measured pixels;
  - `costUsd`, which is `null` when not known and never `0`;
  - `promptVersion`, `referenceIds[]`, `createdAt`.
- `ImageAsset = { id: "<bucket>/<uid>/<sha256>.<ext>", url, private, meta }`.
- Helpers: `sizeTier()`, `meetsRequest()`, `printDpi()`. The "HD/4K" label is computed only from `deliveredSize`.

**Server-side storage** (`src/lib/serverAssets.ts`, Node only):

- The route measures the picture (`imageDimensions`: PNG, JPEG, WebP) and uploads it with the user's own cookie client into `book-images/<uid>/<sha>.png`. A picture drawn from a child's photo goes to the new **private** bucket `book-private` and gets a signed URL.
- The response is `{ asset, meta }`, a few hundred bytes.
- When storage isn't set up:
  - locally, the picture comes back inline, marked as such;
  - on Vercel, anything over 3.5 MB is refused with a clear message, and the credit is refunded.
- References (sheets, the draft) go *in* as asset ids, which the server downloads from the user's own folder only. They are no longer sent as base64 bodies. A data URL is still accepted, for compatibility and for a project without storage.

**Sessions and idempotent jobs** (`sql/17_picture_book_sessions.sql`):

- `picture_book_sessions(id, user_id, title, status active|done|cancelled, state jsonb ≤ 512 KB, updated_at)`, with RLS limited to the user's own rows. The state holds:
  - the setup choices, the plan, and the sheet, draft and final asset refs with their meta;
  - job states and attempt counters.
  - It never holds the child's photo or inline images.
- `ai_image_jobs(user_id, job_key, status running|done|failed, result jsonb, updated_at)`, with primary key `(user_id, job_key)` and RLS limited to the user's own rows. Each picture request carries `jobKey = session:kind:target:attempt`.
  - **done**: the stored result is returned with **no new charge**.
  - **running**, started less than 5 minutes ago: the response is 409, "still being drawn".
  - **Redraw** (a deliberate new picture) raises the attempt number, which makes a new key and a new charge.
  - A retry, a resume, or "draw the rest" reuses the key, so a picture that completed is never paid twice.
- **Cancel** aborts the in-flight fetches with an `AbortController`. Whatever the server finishes is kept under its key and picked up on resume.
- The dialog autosaves the session (debounced). On open it offers "Continue where you left off" for active sessions, showing the title and the pictures done out of the total.

**Validation and mapping:**

- `validateBookPlan()` (`utils/pictureBookSession.ts`) lists every story page without a picture, and the cover. "Make the book" is disabled until the whole approved plan has art, and the missing pages are named.
- Characters are matched by **stable id**:
  - the browser sends `sheets: [{ castId, asset | src }]`;
  - the server pairs each sheet with its own cast member;
  - `buildPagePrompt` numbers only the characters whose sheets are attached, and describes the others in words.
- Photo safety **fails closed**: if Google is off, or the check errors, the photo is refused, with "describe the child in words" offered instead. The photo also needs a guardian-consent tick (checked by the server).
- The sheet drawn from a photo lives only in the private bucket. A series stores its asset id, and re-signs it when the series is opened.

**Acceptance:**

1. A 4K final never passes through a function response as base64 (when storage is set up).
2. A picture is labelled 4K only when the measured pixels are 4K. A fallback picture shows its real size, with a "4K asked" note.
3. Closing and reopening the studio restores the plan, sheets, drafts, finals and job states.
4. Replaying a finished job key costs no credit.
5. The book can't be made while a page lacks a picture.
6. With a sheet missing, no prompt names the wrong character for an attached image.
7. With the safety check unavailable, a photo is refused.

**Risks:**

- Before `sql/17` runs, the studio works as today (no sessions, no ledger), and the UI says so.
- Signed URLs expire, so they are re-signed on load.
- `sharp` is used only to shrink an oversize reference, through a dynamic import, with a fallback.
- ~~Pages that *depict* a personalised child are still book art in the public bucket.~~ Resolved in 1A.1, below.

## 1A review (December 2026)

The 1A code was reviewed before 1A.1. Findings, and what was done:

| # | Finding | Severity | Resolution (1A.1) |
|---|---|---|---|
| R1 | A job key could be reused for a *different* request (another page, prompt or style) and would replay the first picture. | High | Each claim stores `request_hash`. A different request with a used key gets **412 conflict**; nothing is charged or replayed. A failed key may be taken over by a changed request. |
| R2 | Taking over a failed or stale job was a plain update, so two retries racing could both draw (and charge). | High | Compare-and-set: the update matches the `updated_at` that was read and `status in (failed, running)`. Only the request whose update returns a row draws; the other one answers "busy". |
| R3 | "Change it with words" in the studio wasn't in the ledger: a double click or a retry charged twice. | High | `/api/edit-picture` has a ledgered path (a `jobKey` containing `:edit:`), with a request hash, storage, metadata and a replay. The plain path (editor, AI Studio) is unchanged. |
| R4 | Pages drawn from a private sheet (a child from a photo) were stored in the **public** bucket. | High | A picture is private when there is a photo **or any reference is private**. Pages, finals and edits of private art stay in `book-private`. |
| R5 | Signed links were saved into books and expire after 24 h. | Medium | Books store a stable token `pw-private:book-private/<uid>/<sha>.<ext>`. The owner's `listBooks`/`getBook`/`createBook` sign tokens on load. Others can't sign them: the picture doesn't show, and is never made public. |
| R6 | A replayed private result handed back the old (possibly expired) signed link. | Medium | `pictureAnswer` re-signs private links on every answer, only for the owner's folder. |
| R7 | The MIME type of a stored picture came from the data-URL label. | Low | `storePicture` takes the type and extension from the bytes (`imageDimensions`); bytes that aren't a picture aren't stored. |
| R8 | The photo-to-character feature could be used without an explicit product decision. | Policy | Behind `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` (default **off**). The server refuses a photo with 403 while it is off; "describe in words" is always offered. |
| R9 | "Stop" read as if it cancelled everything. | UX/accuracy | An honest note: Stop cancels pictures not started yet. One already being drawn may finish; it is kept for the book (no new credit to draw it again), and the provider may still bill for it. |

## 1A.1 — Hardening (implemented)

- **Privacy (2.1).** Rules R4–R6 and R8 above. Existing personalised pictures are **not moved**; see `migration-guide.md` for the strategy (an owner-run re-store into the private bucket, then the public copy removed after verification — not executed).
- **Idempotency (2.2).** Rules R1–R3. Per key: replay → no credit, no provider call. Busy → 409. Conflict → 412. Failure → the credit is refunded and the job is marked failed, so a retry with the same key draws again. Authorization: every ledger row and asset path is tied to `auth.uid()` (RLS plus the own-folder check in `ownAssetPath`).
  - **Internal credits vs provider charges.** A credit is reserved before drawing and refunded on any failure. The provider's cost is recorded separately (`recordGoogleSpend`), from Google's usage figures; for OpenAI it is `null` (unknown), never `0`. A picture finished after the user pressed Stop has consumed its credit **and** was billed by the provider; replaying its key afterwards costs neither.
- **Cancellation and recovery (2.3).** `AbortController` stops client requests. Job states saved in a session are `queued` (never `running`) so a resume asks again with the same key: a picture the server finished is replayed, an unfinished one is drawn. The client retries with the same key only on a network error or 409.
- **Storage reliability (2.4).** MIME and dimensions from the bytes; signed links re-signed on load, on resume (`freshLink`) and on replay; inline fallback only for non-private pictures, and on Vercel only under 3.5 MB (else 507 with a refund).
  - *Gap:* a stored file deleted out of band isn't detected when a session resumes. The picture shows as broken and can be redrawn. A cheap existence check is proposed for 1E.
- **Migrations (2.5).** Reviewed `sql/17` (adds `request_hash` idempotently) and the new `sql/18`. Guide: `docs/pagewright-2/migration-guide.md`. Nothing was run against any real database; SQL is tested on PGlite only.

## 1B validation (December 2026) — see `phase-1b-validation-report.md`

- **Paid benchmark:** 3 authorized Flash previews, about $0.116. Watercolor and Cinematic 3D meet the brief. Bold & Easy doesn't (blue fill, medium lines); its preview subject has since been corrected, and a redraw awaits approval.
- **Edit route:** its ledgered flow is now `lib/editJob.ts`, integration-tested against PGlite with real RLS and credit functions (19 checks).
- **Private pictures:** others see a localized stand-in and a note, never a gap. The private file is never requested.
- **Staging:** none exists. Migrations wait for an approved isolated environment.

## 1B — Visual Style Library (implemented — see `phase-1b-report.md`)

What was built differs from the first sketch below in these ways:

- The registry is `src/lib/styleLibrary.ts` (not `pictureBookStyles.ts`, which is kept unchanged). The 8 original styles are wrapped as `classic` presets under their **old ids**, so books, sessions and series resolve, and a classic style gives byte-identical prompts (unit-tested).
- Custom styles are `user_styles` (not `custom_styles`) plus `style_favorites`, in `sql/18`.
- Previews are static files in `public/style-previews/<id>@v<version>.webp` with a `manifest.json`, written by `scripts/style-previews.mts` (dry run by default). None were generated: every card shows a labelled placeholder.
- A book freezes a **snapshot** of its style (id, version, palette, prompt fields and per-book overrides). Sessions and series store it; later library or custom-style edits never change a book in progress.

Original sketch:

- `pictureBookStyles.ts`: `ArtStyle` gains these fields:
  - `version`, `name {el, en}`, `preview` (a storage asset);
  - `categories[]`;
  - `masterPrompt`, `palette`, `lighting`, `texture`, `composition[]`, `negative[]`;
  - `quality: "draft" | "print"`.
- The 7 existing ids are kept, as aliases mapped to the new presets, so series and saved sessions still resolve.
- 12 curated presets, in a registry keyed by `id@version`.
- Custom project styles go in a `custom_styles` table (`sql/18`), with RLS for the user's own rows.
- Preview images: a one-off admin script generates them with the configured generator (a paid run, so it needs approval) and stores them in a public `style-previews` bucket. No artist or studio names appear in any prompt (a unit test enforces it).
- UI: the gallery replaces the swatch buttons in the dialog's setup step (`ArtOptions` and `AiStudioPanel` reuse it).
- **Acceptance:** old ids resolve; every preset has every field; the gallery shows real previews.

## 1C — Visual Style Bible

- `book_series.look` grows into a bible: `{ style: id@version, masterPrompt, palette, composition, references: { characters[], environments[], objects[] } with priority }`. It stays backward-compatible, and a missing field falls back to today's look.
- A selector picks the references for each scene:
  - characters by cast id, environments and objects by tag match against the scene;
  - capped by the model's limits: Google documents up to 14 reference images for Gemini 3 Pro Image (up to 5 of people), and Flash 2.5 works best with 3 or fewer. These figures are re-checked against the current docs when 1C is built, and kept in one `MODEL_CAPS` table.
- **Acceptance:** the reference count never exceeds the cap; priorities decide what's dropped; old series still load.

## 1D — Art Director

- `buildPagePrompt` and the others are refactored into `composeArtRequest(bible, category, cast, refs, scene, shot, layout, safeArea, modelCaps, constraints)`, which returns `{ sections[], prompt, images[], model params }`. The current builders become thin wrappers, so the output stays identical for existing callers (golden tests).
- The dialog gets a "View / edit prompt" panel. An edited prompt is stored on the job, so a resume or replay uses the same text.
- Pro mode: sheets and pages marked "key illustration" go to `gemini-3-pro-image` with references attached. The cost estimate is shown first.

## 1E — Visual Quality Review

- `pageCheck` gains a reference-aware mode:
  - the picture and the cast sheets are sent together;
  - the codes `identity`, `style_drift`, `costume`, `palette_drift`, `anatomy`, `text`, `safe_area` are added;
  - a local check of the measured resolution runs with no AI.
- The result is `{ status: "passed" | "failed" | "unavailable", problems[], checkedAt, model }`. A check that didn't run is shown as "unavailable", never as "looks good". The parse-failure path becomes "unavailable".
- **Commercially ready** = all checks passed, plus an explicit human approval (stored per page in the session, with who approved it and when). The book's "print-ready" badge needs every page approved.

## Testing per phase

- `npm run lint`, `check:i18n`, `test:unit`;
- `test:sql` when there is a migration;
- the picture-book E2E, the AI Studio E2E, `npm run build`.

No live paid API calls without approval.
