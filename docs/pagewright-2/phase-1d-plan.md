# Pagewright 2.0 — Phase 1D plan: Art Director engine

Branch `pagewright-phase1a`. Nothing committed, pushed, merged or deployed. **No paid calls:** every provider is mocked locally.

This plan was written before any 1D code. It builds on 1A–1C and is additive: there is no second pipeline, story engine, character engine or style system.

## 0. Pre-flight findings

### Test safety (carried over from 1C.0)
- The two previously unmocked read-aloud calls now answer **503 "not set up"**:
  - `kid-groups` mocks `/api/tts` on both of its pages;
  - `kids-coloring` mocks it once.
- `story-library` mocks it as well.
- The E2E harness blocks every paid `/api/*` route a test hasn't mocked (`PAID_API` in `tests/e2e/harness.mjs`), and that fails the test.
- The unit runner preloads the outbound-network guard.
- 1D adds a new paid route, `/api/art-direction`, to `PAID_API`.

### Privacy behaviour introduced in 1C (clarified)
- **The rule:** a picture is stored private when **any picture actually sent to the model** is private.
  - The route computes `privateArt = photo || images.some(isPrivateId)`.
  - A private picture is one in the `book-private` bucket: a child's photo sheet, anything drawn from it, or a Bible reference the user keeps private.
  - Private results get signed links only and never go into the shared media library.
- **What 1C changed:** it only added *Bible* references to `images`.
  - A private Bible reference therefore makes its derivatives private.
  - A public one, or a private one that was dropped by the cap or was unreadable (never sent), leaves the result public, exactly as before.
- **Legacy public workflows are unchanged:** no Bible means no extra images, and the decision is the same as before.
- **1D keeps the rule:** art direction adds **no new pictures**, only text. Privacy is still decided by what is sent.
  - The 1D Edit with Words guard sends no extra pictures either. It changes a picture that is private only when that picture already was.

### What exists and is reused
| Need | Existing piece reused |
|---|---|
| Story structure, pages, shot, layout, text place, cast | `PictureBookPlan` / `PictureBookPage` (`services/pictureBook.ts`) |
| Canonical characters, places, objects, approved variations | Visual Bible (`lib/visualBible.ts`): `selectForPage`, states, exceptions |
| Prompt hierarchy and reference plan | `composeBibleArt` (`services/bibleArt.ts`), extended rather than duplicated |
| Page geometry | `artRatio`, `getTrimSize`, `interiorSpace` (`utils/pictureBookAssemble.ts`, `utils/pageGeometry.ts`) |
| Versioning pattern | `sql/19`: a draft plus immutable versions through a security-definer approve function; the fingerprint is re-checked on read |
| Session resume | `picture_book_sessions` (`sql/17`), `parseSession` / `serializeSession` |
| Ledger, credits, idempotency | `imageJobs` (`claimJob` / `finishJob` / `requestHash`), `reserveCredits`; job keys get a version suffix like 1C's `-b<n>` |
| Text provider abstraction | `services/textAi.ts` `runText` (Google → Anthropic → OpenAI), `recordGoogleTextSpend`, `rateLimit` `aiText` |
| Edit with Words | `lib/editJob.ts` `runLedgeredEdit`, `buildEditPrompt` |

## 1. Data model (`lib/artDirection.ts`, pure)

**The storyboard:** a `Storyboard` holds one `SceneDirection` per story page, in page order.

Each scene direction holds:
- **Narrative:**
  - `purpose`: opening, setup, problem, rising, turning, climax, resolution, closing or transition;
  - `summary`: a short description;
  - `tone`: the emotional direction.
- **Entities, by stable id only:**
  - `characters[]` = `{ id, pose, expression }`, with ids from the cast or the Bible;
  - `interaction`;
  - `location`: a Bible location id, or null;
  - `props[]`: Bible prop ids;
  - `variations[]`: ids of the Bible's **approved** states and exceptions that apply.
  - Canonical descriptions are **never copied in**: the prompt takes them from the Bible.
- **Scene and camera:**
  - `time` (dawn … night) and `weather`;
  - `kind` (the shot type: establishing, medium, close-up, portrait, over-the-shoulder, interaction, action, detail, transition, quiet, climax, closing);
  - `camera` (eye-level, low, high, bird's-eye);
  - `composition` (rule of thirds, centred, diagonal, symmetrical, frame within a frame, leading lines);
  - `focal`;
  - `foreground` / `middleground` / `background`;
  - `lighting`;
  - `depth` (shallow, medium, deep).
- **Page and control:**
  - `restrictions[]`;
  - `repeatOk`: a deliberate repetition;
  - `status`: draft, approved or rejected;
  - `frame` = `{ shot, layout, textPlace, cast }`: the page's own fields, captured so an approved plan is self-contained.
- **The page's text place and layout stay the single source of truth** in the plan. The storyboard writes them through to the page, and the frame is a copy taken at approval.

**Versions and the book's snapshot:**
- A `StoryboardSnapshot` is `{ sessionId, version, fingerprint, content }`, frozen and immutable once approved.
- The storyboard also carries `bible: {id, version, fingerprint}`, the Bible version it was approved against, and `category`.
- The fingerprint reuses 1C's `hash64`, now exported as `fingerprint64`.

**Composition geometry (pure, derived; for phases 2 and 3):** `compositionGeometry(trimId, layout, textPlace)` returns:
- `ratio`, `orientation`;
- `safe` (the inset as a share of the page: trim plus bleed);
- `textZone` (the rectangle kept calm);
- `subjectZone` (the opposite side, where the focal sits);
- `fold` (for spreads: the centre band to keep clear).

It is recorded in every manifest. Phases 2 and 3 will consume it; nothing renders typography.

## 2. Scene-direction engine (deterministic, free)

**`proposeStoryboard(plan, bible|null, {category, age, trimId})`:**
- **Purpose from the arc:**
  - page 1 is the opening, the last page the closing;
  - about 75 % of the way through is the climax, with the turning page just before it;
  - the rest is setup, problem or rising, with keyword hints from the scene.
- **Kind from purpose, layout, cast size and keywords:**
  - hug, together or give → interaction;
  - run, jump, fly or chase → action;
  - tears, smile or a feeling → portrait;
  - spot → quiet or detail;
  - spread → establishing or climax.
- **Sequence pass:** no three consecutive pages share a kind or camera unless `repeatOk` is set. The pass changes the later page's kind or camera to the nearest suitable alternative.
- **Time and weather:** keywords in the scene, carried forward across consecutive pages at the same place.
- **Lighting:** derived from time and tone.
- **Location and objects:** from the Bible's own `selectForPage`, by explicit id or a whole-word match.
- **Text space and focal placement:** from the page's text place and the geometry.
- **Age 3–5:** eye-level or high camera only, simple compositions, no over-the-shoulder.
- **Coloring:** no cinematic rules — eye-level, no lighting, no depth of field, no atmosphere; large simple shapes and clear separation; kinds limited to establishing, medium, close-up and detail. Educational worksheets are not wired to the picture-book studio, so they are untouched.

**`sequenceAdvice`:** non-blocking notes, for example the same kind three times, no establishing shot, or a closing scene that isn't quiet.

## 3. Continuity checks (`continuityReport`, deterministic)

| Code | Rule | Severity |
|---|---|---|
| `unknown-entity` | A character, location, prop or variation id not in the Bible or cast | **blocks approval** |
| `unapproved-variation` | A variation id that exists but isn't approved | **blocks** |
| `missing-reference` | A Bible entity in the scene with no approved picture and no model sheet | warning (reported, never substituted) |
| `conflicting-description` | The scene's free text gives a canonical item another colour, for example "blue scarf" when the Bible says teal | **blocks** |
| `unapproved-change` | A change verb plus a canonical clothing or accessory word ("without the scarf", "takes off his raincoat") with no approved state or exception for that page | **blocks** |
| `time-conflict` | The scene's time against its own text ("night" with time = midday), or two times in one scene | **blocks** |
| `location-change` | The location differs from the previous scene | info (explicit and listed) |
| `implicit-location` | The scene text names a Bible place but `location` is unset | warning |
| `composition-conflict` | close-up or portrait with a wide shot; establishing with a close shot; interaction or over-the-shoulder with fewer than 2 characters; a spread with a centred portrait (the fold); a spot vignette with an establishing shot; coloring with shallow depth or dramatic lighting | **blocks** |
| `stale-scene` | The page's frame (shot, layout, text place, cast) changed since the approved version | warning; drawing with that page is refused until re-approved |

## 4. Prompt hierarchy (extended `composeBibleArt`)

Without a direction the output is **byte-identical to 1C**: the 1C benchmark digest `bac7f1d9ce5994f3` and the legacy golden test (8200 prompts) are re-checked.

With an approved direction, the sections are:
1. Mandatory (no text, safety, coloring, precedence);
2. Style (approved);
3. Visual Bible identity;
4. In this picture (entities, by the direction's explicit ids — no text matching);
5. Approved variations (the Bible's, as selected for the page);
6. **Art direction and page composition** (kind, camera, composition, focal and its placement, the three planes, lighting, depth, time and weather, poses and expressions, interaction, restrictions, the safe area, the text zone, the fold);
7. **This picture** (the narrative action: the page's scene).

Then come References. Coloring always restates the outline rule last. Typography is never requested.

A `final` (a repaint over its approved draft) keeps 1C's text: the draft already carries the composition. The direction is recorded in its provenance and hash.

## 5. Persistence (`sql/20_art_directions.sql`)

- **Draft:** inside the session's state (`state.storyboard.draft`), autosaved like the plan.
- **Approved versions:** a new table, `art_direction_versions (session_id → picture_book_sessions, version, user_id, content, fingerprint, approved_at)`.
  - RLS: select own only; no insert, update or delete grants.
  - Rows are added only through `approve_art_direction(target, content, fingerprint)`, a security definer with `search_path = ''`, which checks ownership and locks the session row so numbers don't collide.
  - A migration is needed because session JSON is editable by its owner, so it can't make an approved plan immutable or let the server verify provenance. The pattern is the same as 1C.
- **The book's state:** it keeps `state.storyboard.approved`, the snapshot in force. Approving again is the explicit act that applies a revision.
  - Pictures drawn earlier keep `meta.direction` and are shown as "drawn with v1"; they are never invalidated or redrawn on their own.
- **Without sql/17 (local session) or sql/20:** the storyboard still works as a free planning view, but approval says what to run and pictures are drawn as in 1C.
- **Series:** the series keeps its Bible (1C). The storyboard is per book; the book's overrides stay in `bibleOverrides`.

## 6. Generation route changes (`/api/picture-book-art`)

- **Optional `direction: {sessionId, version}`**, accepted only together with a Bible.
  - The server **loads the content itself** from `art_direction_versions` (RLS: own only), recomputes the fingerprint, and refuses on mismatch.
  - The page's direction is picked by `pageNumber`.
  - **Refused with 409** when the sent frame (shot, layout, text place, cast) differs from the approved one, or when the direction was approved against another Bible version. Nothing is drawn silently against a stale plan.
- **Hash, provenance and keys:**
  - the hash adds `direction:<session>:<v>:<fp>`;
  - `meta.direction = {id, version, fingerprint}`;
  - `meta.composition` holds the geometry;
  - the client adds `-a<v>` to the job key.
- **Credits and ledger:** unchanged — one credit per picture, replay free, conflict 412.

## 7. AI-assisted scene planning (`/api/art-direction`, opt-in)

- **Trigger:** an explicit "Suggest with AI" for **one** scene or for the storyboard. Never on load or on resume.
- **What the server does:**
  - verifies the Bible version (as 1C does);
  - asks through `runText` for a strict JSON schema;
  - validates every id against the Bible and cast. **Invented ids are dropped and listed** in `rejected`, and enums are clamped.
- **Accounting:**
  - the same accounting as the existing text routes: sign-in, the `aiText` rate limit, Google text spend recorded;
  - no image credits, like `/api/plan-picture-book`;
  - on failure, **the deterministic proposal stays** and the error is shown.
- **Tests:** the route is added to the E2E `PAID_API` guard. Tests use the local mock only, and **mocked suggestions say nothing about real model quality**.

## 8. Edit with Words

- **Optional guard:** the studio may send its frozen Bible and the page number with an edit. `runLedgeredEdit` verifies the Bible and appends: "apart from the requested change, keep each character's canonical identity …; keep the composition and the calm area for the words".
- **Unchanged:** the same ledger and credit, and no extra pictures.
- **Before sending:** a deterministic check warns when the instruction would change a canonical item (for example "make the scarf blue"). The user may still confirm, because it is their explicit request.
- **Legacy edits are byte-identical:** no guard is sent from the editor or the AI Studio.

## 9. User experience

- **Where it sits:** in the "Story" step, a **Pages | Storyboard** switch; no new modal.
- **Each storyboard card shows:**
  - the page number, summary, characters, place, objects, shot and composition, tone, lighting and text area;
  - a **layout sketch**: a schematic labelled "Layout sketch — not a picture", with the text zone and focal point;
  - the existing draft, when there is one, and its status, with the direction version it was drawn with;
  - the Bible version.
- **Card actions:**
  - edit inline: simple fields first, then an "Advanced" disclosure;
  - approve, reject;
  - re-propose (free) or suggest with AI (explicit);
  - move up or down, only while no pictures exist for the pages involved.
- **Storyboard actions:** approve all clean scenes, and approve the storyboard.
- **Not forced:** a book without a Bible, or one that ignores the storyboard, is made exactly as before.
- **Quality bar:** Greek and English, light and dark, 390 px phones, keyboard-reachable, `aria` labels and live status.

## 10. Benchmark (dry run) and live plan

The fox benchmark becomes 6 directed scenes:
1. establishing;
2. emotional close-up;
3. interaction;
4. adventure;
5. climax;
6. quiet closing.

Outputs go to `docs/pagewright-2/benchmark/phase-1d/`:
- `storyboard.json`
- `identity-manifest.json`
- `scene-N-prompt.txt`
- `references.json`
- `composition.json`
- `continuity-report.json`
- `live-benchmark-plan.md`: proposed only, **not run**.

## 11. Tests

- **Unit:** model cleaning and fingerprint; proposal; sequence; continuity codes; composition; legacy byte-identity; snapshots; session round trip; edit guard.
- **Staging integration (native, real DB, mock provider):**
  - migration 20, RLS and immutability, concurrent approval numbering;
  - route verification, 409 on a stale page, conflict and replay, exactly one credit;
  - a foreign session, a private reference staying private;
  - the AI suggestion route dropping invented ids;
  - the edit guard.
- **E2E:** storyboard flow, approval, resume, Greek, dark, phone, and the paid-API guard.
- **SQL static tests** for sql/20.
- **Then:** a full sequential non-regression run, with bounded timeouts and a 10 GB disk floor.

## 12. Out of scope

- Phase 1E: visual quality review.
- Phase 2: editorial layout.
- Phase 3: PDF.
- Any paid call, including the live benchmark.
- Production.
