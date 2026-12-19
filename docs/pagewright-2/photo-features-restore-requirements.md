# Photo-based features: requirements before restoring them

## Status

Both photo-based features are switched **off**, and their implementation is kept.

| Feature | Server | UI | Switch |
|---|---|---|---|
| Picture-book hero from a child's photo | `/api/picture-book-art` returns 403 for any `photo`, before auth, credits, safety check, provider or storage (`d9ea839`, in production) | no photo picker | the guard runs first; `FEATURES.photoHero` cannot override it |
| Photo to coloring page (AI Studio) | `/api/photo-to-line-art` returns 403 for every request, before the body is read | panel hidden | `PHOTO_TO_LINE_ART_ENABLED = false`, a constant and not an env flag |

Tests: `tests/unit/photo-hero-off.test.mts` and `tests/unit/photo-to-line-art-off.test.mts`. Both are mocked, make no network calls, and fail if a guard is removed.

**Restoring either feature takes a reviewed code change.** It must meet **all** of the requirements below, with tests. The production audit on 2026-12-19 found zero uses.

## 1. Private storage

- [ ] Every picture derived from a photo is stored **only** in the private bucket `book-private` (sql/17). This covers model sheets, pages, covers and line art. Nothing goes to `book-images`, and nothing is inlined in saved book JSON as a data URL.
- [ ] The owner gets short-lived signed URLs only. No `getPublicUrl` is ever used for these objects.
- [ ] SQL 22 (`redact_private_refs`) is live in production **before** the first private picture can exist.
- [ ] Share links, the classroom/kid view, collaborators, published templates, version snapshots, thumbnails and PDF/EPUB metadata never carry a private reference or a signed URL.
- [ ] Deleting a book or an account removes its private objects. This needs a job or trigger, because storage objects do not cascade on their own.
- [ ] The original photo is never stored or logged:
  - not in `app_errors`, server logs, AI job records, or cached responses;
  - it is downscaled in the browser before upload.

## 2. Consent

- [ ] Before the photo is sent, the user confirms that they are the child's parent or guardian, or have the guardian's permission. The checkbox is unticked by default.
- [ ] The **server** enforces the consent: missing consent returns 400 before credits, the safety check or any provider call.
- [ ] Each consent is recorded with the user, the feature, the notice version and the time. The photo is never part of the record.
- [ ] The existing age check applies: a child account cannot use photo features.
- [ ] A user can withdraw consent and delete everything derived from the photo in one place.
- [ ] A privacy/legal review (DPIA for children's data, GDPR Art. 8) is completed and signed off before launch.

## 3. Accurate provider disclosure

- [ ] The notice names **every** processor that can see the photo, in the real order:
  - the Google safety check (Gemini);
  - Google image generation (Vertex AI);
  - the OpenAI fallback, if kept.
- [ ] The current copy ("sent to OpenAI") is wrong and must be replaced.
- [ ] For each processor, the notice states retention, training use and region, consistent with the privacy policy.
- [ ] Decide whether the OpenAI (or any other) fallback is allowed for photos of children at all. If it is not, photo requests are Google-only and fail closed.
- [ ] Fail closed: if the safety check cannot run, the photo is refused (no silent skip, unlike today's photo-to-line-art).

## 4. Access-control and privacy tests (all required to pass)

- [ ] **RLS on `book-private`:** the owner can read; another signed-in user, an anonymous visitor and a kid-code viewer get no read and no list. Tested on local staging (PGlite or the local Supabase stack).
- [ ] **Signed URLs:** they expire, and an expired one fails.
- [ ] **Redaction:** share link, classroom view, collaborator view, template publish and version snapshot all return the all-zero token instead of a private reference (SQL 22 tests, extended).
- [ ] **Routes (mocked providers):**
  - the switch off returns 403;
  - missing consent returns 400;
  - an unsafe photo returns 422 with a refund;
  - in every one of these cases, there is no provider call, no charge and no stored object.
- [ ] **E2E:** a full photo flow stores no object in `book-images`, and the exported PDF contains no private reference.
- [ ] **Deletion:** deleting a book or an account removes its private objects.
- [ ] **No logging:** a test asserts that the photo bytes and data URL never reach logs or `app_errors`.

## 5. Rollout

- [ ] Restore behind a default-off **server-read** flag, set separately for Production and Preview.
- [ ] Turn it on first in an environment **without** production data. The Vercel Preview currently shares the production database, so it is not suitable.
- [ ] An aggregate-only monitoring query (as in the Checkpoint B audit) and an incident runbook are ready before launch.
- [ ] An owner approval names the exact commit, the environments and the start date.
