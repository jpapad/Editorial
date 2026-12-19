# Pagewright 2.0 — Phase 1C: Visual Style Bible — architecture plan

Date: 2026-12-18. Branch `pagewright-phase1a`. Nothing is committed.

1C is **additive**:
- It changes no existing table, route contract or prompt for books that don't use a Bible.
- It builds on the 1A/1B pipeline: `/api/picture-book-art`, `PictureBookDialog`, the session, series, the style snapshot, the job ledger and `serverAssets`.
- No parallel book model, style engine, character engine or image pipeline is introduced.

## 0. 1C.0 pre-flight safety patch (done first)

| Item | Change |
|---|---|
| TTS in `kid-groups` / `kids-coloring` E2E | `/api/tts` is mocked as "not set up" (503), which is the app's existing fallback to the browser voice. Production TTS code is unchanged. |
| Paid-API guard for **every** E2E | `tests/e2e/harness.mjs` `launch()`: every browser context answers the 18 paid AI routes and the 2 Stripe routes with 503 unless the test mocks them. An unmocked call **fails the test** and never reaches the dev server (which may hold real credentials). |
| Network guard for unit tests | `tests/run-unit.mjs` preloads `tests/staging/egress-guard.cjs` into every unit file: only loopback connections are allowed. A blocked attempt fails the run. |
| Historical observation | The earlier rounds' E2E runs against `npm run dev` most likely made a few real Google TTS calls. This is recorded as an **unresolved historical billing observation**. Google Cloud billing is not queried. |

## 1. What already exists and is reused

| Need | Existing piece | How 1C uses it |
|---|---|---|
| Artistic identity | `StyleSnapshot` (1B, `styleLibrary.ts`): id, version, master prompt, palette, lighting, texture, composition, negatives | The Bible's `identity.style` **is** a `StyleSnapshot`. The Bible adds only the rules a style doesn't have: medium, color rules, atmosphere, line weight, detail, must/avoid, negative space, typography area. |
| Characters | `CastMember {id, name, look}` and per-cast-id model sheets (`SessionState.sheets`) | A Bible character has the **same stable id** as the cast member. Its structured fields compose the cast `look` deterministically. The planner's existing series-cast path (`/api/plan-picture-book` `cast`) keeps the ids, names and looks. The model sheet stays the character's first reference. |
| Series | `book_series.look` (`SeriesLook`, jsonb) | Gains an optional `bible: {id, version}`. No migration needed. |
| Book freezing / resume | `SessionSetup.styleSnapshot` (frozen per book) | `SessionSetup.bible` (a frozen Bible snapshot) and `bibleOverrides` are added. Old sessions parse to `null`. |
| References and ownership | `serverAssets.loadReference` / `ownAssetPath`: content-addressed ids only, own folder only; private bucket by signed link | Bible references are storage **ids** (never URLs), validated by the same functions. |
| Private propagation | `isPrivateId` gives a private output | Unchanged. Any private Bible reference makes the picture private. |
| Idempotency | `ai_image_jobs` plus `requestHash([kind, prompt, ratio, quality, refIds])` | The Bible prompt and its reference ids feed the same hash. Legacy requests hash exactly as before. |
| Provenance | `ImageMeta` (`promptVersion`, `referenceIds`) | Gains optional `bible: {id, version, fingerprint}`, `missingReferences`, `droppedReferences`. |

## 2. Data model (`src/lib/visualBible.ts`, pure, client- and server-safe)

```ts
BibleRef        { asset: string /* "<bucket>/<uid>/<sha256>.<ext>" */, label: string, approved: boolean }
ArtisticIdentity{ style: StyleSnapshot | null, medium, palette, colorRules[], lighting, texture, composition[],
                  atmosphere, lineWeight, detailLevel, must[], avoid[], negativeSpace, typography }
CharacterEntry  { id, name, role, kind, age, proportions, face, surface, clothing, accessories, colors[],
                  personality, expressions, fixed[], mayVary[], references: BibleRef[] }
LocationEntry   { id, name, description, architecture, landscape, landmarks[], colors[], details[],
                  mayVary[], tags[], references: BibleRef[] }
PropEntry       { id, name, kind: toy|magical|accessory|vehicle|furniture|story-item|other,
                  description, colors[], mayVary[], tags[], references: BibleRef[] }
ContinuityRules { identity, proportions, costume, style, environment: boolean,
                  rules[], exceptions: SceneException[], states: StateChange[] }
SceneException  { id, pages: number[], entityId, note, approved }
StateChange     { id, entityId, fromPage, state, approved }   // e.g. lantern lit from page 4
BibleContent    { schema: 1, name, identity, characters[], locations[], props[], continuity }
BibleSnapshot   { bibleId, version, fingerprint, content }    // frozen, immutable
BibleOverrides  { identity?: Partial<text fields>, extraRules?: string[], exclude?: string[], exceptions?: SceneException[] }
```

- **Stable ids:** `^[a-z0-9][a-z0-9-]{0,39}$`, unique across all entities of a Bible. They are kept on rename, never derived from position.
- **Cleaning:** `cleanBibleContent` bounds every field and drops malformed entries. References are accepted only as content-addressed storage ids; URLs (including signed URLs) are rejected.
- **Fingerprint:** a deterministic 64-bit hash of the canonical JSON of the cleaned content (`bibleFingerprint`), the same in the browser and on the server.

## 3. Persistence: `sql/19_visual_bibles.sql` (new, additive)

A reusable Bible needs drafts and **immutable** numbered versions, owned per user and linkable to a series. `book_series.look` alone can't give immutability or version history, so a migration is justified.

- `visual_bibles`: `id`, `user_id` (default `auth.uid()`), `series_id` → `book_series` (`on delete set null`), `name`, `draft` (jsonb object < 256 KB), `latest_version`, timestamps. RLS: owner only, all actions.
- `visual_bible_versions`: `(bible_id, version)` primary key, `user_id`, `content` (jsonb object < 256 KB), `fingerprint`, `approved_at`. RLS: owner select, insert and delete. **No update policy and no update grant**, so an approved version is immutable.
- `approve_visual_bible(target uuid, content jsonb, content_fingerprint text)`:
  - `security definer`, `search_path = ''`;
  - checks ownership, locks the Bible row, inserts `latest_version + 1` and bumps `latest_version`;
  - free of races and returns the new version.
- Re-runnable (`if not exists`, `drop policy if exists`). Applied **only** to the verified native staging, never to production. `00_ALL.sql` is regenerated with `npm run sql:all`.
- **Backward compatibility:** no existing table changes. Without the migration the UI shows "Visual Bibles aren't set up yet (sql/19)" and books work as before.

## 4. Versioning behaviour

- **Draft:** editable (`visual_bibles.draft`). **Approve** gives an immutable version N.
- **A book** freezes a `BibleSnapshot` (content + id + version + fingerprint) in its session at story time, exactly like `styleSnapshot`. Resume uses the frozen copy, so it is identical.
- **Editing or approving** a newer version never changes a book. The dialog shows "Bible v2 — v3 available" and **Apply v3** is an explicit action that re-freezes. Pictures already drawn keep their provenance in `meta.bible`.
- **Series:** `book_series.look.bible = {id, version}`. The next book of the series starts with that version. Book-level `bibleOverrides` (identity text, extra rules, excluded entities, extra approved exceptions) apply to that book only.
- **Legacy books and sessions without a Bible:** `setup.bible = null`, and every prompt is byte-identical to before (golden test over 8,200 prompts captured before any 1C change).

## 5. Deterministic prompt composition (`composeBible*` in `src/services/pictureBook.ts`)

Hierarchy, emitted in this order, with an explicit precedence line ("if anything conflicts, the earlier section wins"):

1. **Mandatory**: no text in the picture; children's-book safety; for the `coloring` category the coloring constraints (black outlines on white, no fills, no shading), restated at the end.
2. **Approved style snapshot**: `composeStylePrompt(identity.style)`, or the classic style and palette.
3. **Canonical identity rules**: medium, color rules, lighting, texture, atmosphere, line weight, detail, must/avoid, negative space and typography area, global continuity switches and rules. For `coloring`, the color, palette, lighting and texture lines are dropped.
4. **Relevant entities**: the characters in the page's cast (by id, in cast order); one location; up to 4 props. Each has its canonical description, "never change" traits, "may vary" traits and the current approved state.
5. **Approved scene variations**: approved exceptions for this page and these entities. Unapproved ones are never included.
6. **Page**: scene, shot, layout, text space, and "an earlier attempt went wrong" notes.

Then the **reference map** ("image 1 — Fenn, model sheet; image 2 — Willow Cottage, location reference").

- **Entity selection:** explicit `page.location` / `page.props` ids first; otherwise a whole-word, case-insensitive match of an entity's name or tags in the scene, with ties broken by Bible order. Cast members not in the Bible are drawn from their `look` as today.
- **Reference selection:**
  - order: characters (cast order; model sheet, then approved references), then location, then props;
  - only `approved` references; duplicates removed;
  - capped by `MODEL_CAPS` (draft/Flash 5, final/Pro 14 including the draft — the figures from the Phase 1 plan, to be re-verified against Google's current documentation before production), with priority dropping props, then location, never a character before a prop;
  - dropped and missing references are listed in the answer and in `meta`.
- **Missing references:** a character with no sheet and no approved reference is drawn from words and named in `missingReferences`. **Never** another entity's image.
- **Determinism:** no time, randomness or object-key order dependence. Sorting is by Bible order and ids. Identical inputs give identical prompt and reference lists (unit-tested).
- **Prompt version:** `PICTURE_BOOK_PROMPT_VERSION` is unchanged for legacy prompts. Bible prompts are tagged `pb-bible-2026.12.1`.
- **No new model calls:** the Bible changes only what one existing call contains.

## 6. Server entry points

`/api/picture-book-art` takes the optional `bible` (snapshot, cleaned server-side) and `bibleOverrides`, plus `page.location` / `page.props`.

- **Without `bible`:** the code path, prompt and hash are unchanged.
- **With `bible`:**
  - the sheet uses the Bible character entry;
  - pages and finals use the composer;
  - Bible references are loaded with `loadReference` (ownership enforced).
  - A reference **outside the user's own folder** gives **400** (never fetched).
  - An own reference that can't be read (deleted) is **reported** as unavailable and not substituted.
  - A private reference gives a private output.
  - The request hash covers the prompt (which contains the Bible text and version) and the selected reference ids.

## 7. UI

A **Visual Bible** section in the picture-book setup step (optional; off by default):

- choose none / an approved Bible version / **New Bible**;
- **Edit** opens `VisualBibleEditor` (a dialog using existing components and tokens) with tabs: Identity · Characters · Locations · Objects · Continuity · References;
- add/remove entries with stable ids; assign references from the book's model sheets or by upload (the existing `uploadBookImage`, stored as ids);
- each entity lists its references;
- **Preview** shows the composed prompt and reference map for a sample page. It is deterministic and makes no AI call;
- **Approve as version N**;
- the dialog header shows "Visual Bible: ‹name› v2" and, when newer, "v3 available — Apply".

English and Greek, light and dark, desktop and mobile, keyboard accessible.

## 8. Risks

- The real model-level consistency is **not** measurable without paid calls. 1C proves **deterministic prompt and reference consistency** only.
- The MODEL_CAPS figures need re-verification against Google's documentation.
- The Bible text adds prompt length (bounded fields; there is a total-length test).
- Children's-photo flow: stays disabled. A Bible cannot attach a photo; references are images already in the user's storage.
- UI surface in a large dialog: kept in a separate component, and the dialog only gains a small section.

## 9. Acceptance criteria

1. Legacy prompts are byte-identical (golden, 8,200 cases).
2. The Bible is cleaned, has stable ids and a deterministic fingerprint; approved versions are immutable (RLS + no update grant); version numbering is race-free.
3. Book freeze, explicit apply of a newer version, series reuse, book overrides and session resume all work.
4. Composition follows the documented hierarchy and is deterministic; coloring constraints always remain.
5. Only relevant, approved, owned references are used; the cap is respected; missing and dropped references are reported, never substituted.
6. Cross-user and unauthorized references are refused; private references give private outputs.
7. The idempotency ledger works with Bibles (replay, conflict on a Bible change, concurrency).
8. The synthetic fox benchmark shows the properties of §9 of the brief, from prompt manifests.
9. The full non-regression suite is green: tsc, eslint, i18n, unit, SQL, E2E, build.

## 10. Implementation notes (added after building; where it differs from §1–§9)

- **The composer is a new module, not functions in `services/pictureBook.ts`.**
  - It lives in `src/services/bibleArt.ts`.
  - `pictureBook.ts` only *exports* helpers it already had: `NO_TEXT`, `SHOT_HOW`, `TEXT_SPACE`, `lookClauses` (with an optional `colorless` flag) and `layoutLine`, which was extracted from `buildPagePrompt`.
  - The legacy output is byte-identical, proved by the golden test (8,200 prompts).
- **`approve_visual_bible` is `security definer`.**
  - It has `search_path = ''` and an explicit `auth.uid()` ownership check. It numbers versions under a row lock.
  - Users have **no** insert, update, delete or truncate on `visual_bible_versions`, only select.
  - `revoke all … from anon, authenticated` removes Supabase's default extra grants (truncate, trigger, references).
- **Provenance is verified on the server.**
  - A Bible request must name an approved version (a UUID id and version ≥ 1).
  - The server re-computes the fingerprint from the cleaned content and compares it with `visual_bible_versions` (RLS: own only).
  - Another user's Bible, or content edited after approval, is refused with 400.
- **With a Bible, model sheets must be storage ids** in the user's own folder; inline sheets are not accepted.
- **A planner-added character outside the Bible** is drawn from its own words under the Bible's rules, not refused.
- **The Bible's typography rule is used on the cover only** (title space). A story page uses its own place for the words, so the two never contradict. The fox benchmark found this.
- **Style versus Bible "Medium":** the approved style snapshot (section 2) wins over the Bible's identity lines (section 3) by the documented precedence. The editor says the Bible's rules *add to* the style.
- **Job keys** carry `-b<version>` only when a Bible is used, so applying a newer version never collides with pictures drawn under the old one. Legacy keys are unchanged.
- **`pageNumber`** is sent only with a Bible: 1-based, 0 for the cover.
- **Coloring category:** `composeBibleArt` supports `category: "coloring"`. It drops palette, lighting, texture and colors, and states the coloring rules first and last. Only picture books are wired in 1C, because the art route accepts full-color styles only.
