# Pagewright 2.0 — Phase 1A.1 & Phase 1B report

> Follow-up: the validation round and the 3-image paid benchmark are in `phase-1b-validation-report.md`. It supersedes this report on previews (3 now generated), the edit-route test and private-picture display.

Status: **ready for review**. Everything is local and uncommitted on `pagewright-phase1a`. Phase 1C has not been started.

> NO COMMIT · NO PUSH · NO MERGE · NO DEPLOYMENT · NO PRODUCTION DATABASE CHANGES · NO PAID AI CALLS
>
> - PR #4 and `main` were not touched.
> - No `git stash`, reset, clean or branch switch was used in this phase.
> - The SQL ran only on in-process PGlite.
> - All AI endpoints in the tests are mocked.
> - The preview script was run only in dry-run mode, which never loads the Google client.

## 1. Current Git branch

`pagewright-phase1a`, created locally from `editor-features`. Not pushed.

## 2. Initial Git state (start of this phase)

The branch `pagewright-phase1a` held the uncommitted Phase 1A work:
- 14 modified files: `sql/00_ALL.sql`, `sql/README.md`, the picture-book art route, `PictureBookDialog`, `bookSeries`, `i18n-el`, `pictureBookArt`, `aiGenerator`, `googleImage`, `pictureBook` and four test files;
- 8 untracked: `docs/`, `sql/17`, `imageAsset`, `imageJobs`, `pictureBookSessions`, `serverAssets`, `pictureBookSession`, `production-reliability.test.mts`.

None of that work was discarded. Phase 1A.1 builds on it.

## 3. Phase 1A review results

Nine findings, R1–R9 (three of them high severity). The full table is in `phase-1-plan.md` under "1A review":

- **R1:** a job key could be reused for a different request.
- **R2:** taking over a failed job had a race.
- **R3:** "Change it with words" wasn't in the ledger.
- **R4:** pages drawn from a private sheet went to the public bucket.
- **R5:** signed links were saved into books and expired.
- **R6:** a replay handed back stale signed links.
- **R7:** the MIME type came from the label, not the bytes.
- **R8:** the photo feature had no product switch.
- **R9:** the Stop wording overstated what it cancels.

## 4. Phase 1A.1 completed fixes

- **Privacy:**
  - A picture is private when there is a photo or any private reference (`picture-book-art` route).
  - Edits of private pictures stay private.
  - Books store `pw-private:` tokens, which only the owner signs on load (`utils/privateAssets.ts`, `utils/storage.ts`).
  - The photo hero sits behind `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO`, default **off**. The server refuses a photo with 403 while it's off; guardian consent is still required when it's on.
- **Idempotency:**
  - `request_hash` on every claim; a different request with a used key gets 412.
  - Compare-and-set takeover of failed or stale jobs.
  - A ledgered `/api/edit-picture` path, using `:edit:` keys.
  - The client retries with the same key only on a network error or 409, and moves to a new attempt after any answered outcome.
- **Credits vs provider charges:**
  - A credit is reserved per drawing and refunded on any failure.
  - The provider cost is recorded separately (Google's usage figures; `null` when unknown, never 0).
  - A replay costs neither.
  - A picture that finishes after Stop has used its credit and was billed by the provider. The UI says so.
- **Cancellation and recovery:**
  - Stop aborts the requests still in flight.
  - Running jobs are saved as `queued`, so a resume asks again with the same key: a finished picture is replayed, an unfinished one is drawn.
- **Storage:**
  - MIME type and size come from the bytes.
  - Private links are re-signed on every answer, on resume (`freshLink`) and on book load.
  - The inline fallback is never used for private art; on Vercel it is used only under 3.5 MB, otherwise the answer is 507 with a refund.
- **Migrations:** reviewed, and `docs/pagewright-2/migration-guide.md` written. No database was touched.

## 5. Remaining reliability and privacy limitations

- Private pictures show only to their owner. Shared links, classroom views and `/listen` don't show them, and those pages don't yet explain why.
- Signed links last 24 h. A PDF export from a book left open for more than 24 h would need a reload.
- Personalised pictures created before 1A.1 may still be in the public bucket under unguessable names. They are **not moved**; the strategy is in the migration guide.
- A storage file deleted out of band isn't detected when a session resumes. It shows broken and can be redrawn.
- The ledgered edit **route** is verified by `tsc`, the build and unit tests of every part it uses (`claimJob`, `requestHash`, `loadReference`, `storePicture`, `pictureAnswer`). There is no executed test of the route itself, because it needs a real Supabase session. The E2E tests mock routes in the browser.
- The ledger keeps rows indefinitely; a clean-up can come later.
- The photo hero stays off until there is a product and legal decision.

## 6. Phase 1B completed functionality

**Registry** (`src/lib/styleLibrary.ts`):
- the 12 presets, with every field of §3.2;
- ids that are stable and unique;
- a `schema` and a `version` per style;
- EL/EN names and descriptions;
- preview reference plus optional extras;
- categories, audiences, `output` (color or line art), master prompt, negatives, palettes (EL/EN names, hex colors, prompt), lighting, texture, rendering, detail level, composition, text-safe area, aspect ratios, quality, references;
- `commercialNotes: null` everywhere, because nothing was verified, so nothing is claimed.

The registry is a flat list that is filtered and searched, so 50 or more styles need only new entries. The 8 original styles are wrapped as `classic` presets under their old ids, and give byte-identical prompts.

**Originality:**
- no preset names an artist, studio, book or character (unit-tested against a list of names);
- every preset tells the model not to imitate anyone.

**Snapshots:**
- `snapshotOf` freezes the id, version, palette and prompt fields, plus the per-book overrides.
- `cleanSnapshot` bounds everything that arrives from a browser.
- The server composes prompts only from cleaned snapshots, and rejects a snapshot whose output doesn't match the request (a color style for line art, or the reverse).

**Gallery** (`StyleGallery.tsx`):
- large 4:3 cards and a square detail preview;
- search in EL and EN; a book-type filter; family chips; a Favorites view;
- a "Recommended" badge for the current kind of book, a "Best in Pro" badge, and the version badge on custom styles;
- a detail panel: palettes, book types, quality, light, texture, composition, room for words, references and preview status;
- Duplicate, Edit and Delete;
- the custom-style editor.

**Previews:**
- None were generated. Every card carries a "Placeholder" label, and the details say: "Not generated yet — the colors are a placeholder, not a result of the model".
- A preview drawn for an older style version is shown as a placeholder too.

**Custom styles and favorites:**
- `user_styles` (versioned: every save adds 1) and `style_favorites`, in `sql/18`, with RLS on the user's own rows.
- Before `sql/18` runs, both are kept in the browser, and the gallery says so.
- Deleting or editing a style never changes a book, because books hold their own snapshot.
- **Existing tables reviewed first:** `book_series.look` is one look per series, and `books` holds pages. Neither fits a reusable user library, so the new tables were justified.

**Per-book overrides:** "Adjust this style for this book only" covers the art direction, avoid list, light and texture.

**Integration:**
- **Picture Book Studio:**
  - the gallery replaces the style buttons;
  - the classic shared colors appear only for classic styles;
  - the snapshot is frozen when the story is written and sent with every sheet, draft, final and edit;
  - sessions and series store it, so a resume or the next book of a series keeps the same look.
- **Coloring flows** (book from a description, Story Book, the AI Studio page series): a compact "Drawing style" picker. It offers only line-art styles for coloring pages, and color styles for Story Book in color. The style is **added** to the line-art rules, never replacing them (unit-tested), and is remembered on the device.

**Feature flag:** `NEXT_PUBLIC_PAGEWRIGHT_STYLE_LIBRARY`, default on. Off restores the old buttons.

**Accessibility:**
- the cards are a radio group, operable with the keyboard;
- favorites are toggle buttons with names;
- focus rings throughout;
- light and dark themes;
- the gallery fits a 390 px phone without sideways scrolling.

**i18n:** 54 new Greek strings; `check:i18n` reports none missing.

## 7. New and modified files

**New:**

| File | Lines |
|---|---|
| `src/lib/styleLibrary.ts` | 688 |
| `src/lib/stylePreviewPlan.ts` | 80 |
| `src/lib/styleStore.ts` | 89 |
| `src/lib/features.ts` | 22 |
| `src/utils/privateAssets.ts` | 65 |
| `src/components/studio/screens/StyleGallery.tsx` | 345 |
| `scripts/style-previews.mts` | 97 |
| `public/style-previews/manifest.json` | 1 (`{}`) |
| `sql/18_style_library.sql` | 52 |
| `tests/unit/style-library.test.mts` | — |
| `tests/unit/phase-1a1.test.mts` | — |
| `tests/e2e/style-gallery.test.mjs` | — |
| `docs/pagewright-2/migration-guide.md` | — |
| this report | — |

The new files from Phase 1A are still untracked as well: `imageAsset`, `imageJobs`, `pictureBookSessions`, `serverAssets`, `pictureBookSession`, `sql/17`, `production-reliability.test.mts`.

**Modified in this phase:**
- `api/edit-picture`, `api/generate-line-art`, `api/picture-book-art`;
- `PictureBookDialog`, `ArtOptions`, `BookFromDescriptionDialog`, `StoryBookDialog`, `AiStudioPanel`;
- `lineArt`, `pictureBookArt`, `bookSeries`, `pictureBookSession`, `pictureBook`, `aiGenerator`, `storage`, `i18n-el`;
- `sql/00_ALL.sql` (regenerated: 19 files), `sql/README.md`;
- tests: `mockSupabase`, `picture-book` (E2E), `sql.test`, `pro-books`, `production-reliability`.

## 8. Database migration requirements

- Run `sql/17_picture_book_sessions.sql`. It is idempotent, and adds `request_hash` if 17 was already applied.
- Then run `sql/18_style_library.sql`.
- Staging first. Backup, validation queries and rollback are in `migration-guide.md`.
- The app works before either is run, with graceful fallbacks.
- **Not run anywhere real.**

## 9. Test results (this machine, final state of the code)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint src tests scripts` | 0 errors, 2 warnings (pre-existing) |
| `npm run lint` | 14 errors / 1211 warnings, all in generated design-system files (`ds-bundle/`, `ds-dist/`, `.ds-sync/`); identical before this phase — see §10 |
| `npm run check:i18n` | 0 missing |
| `npm run test:unit` | **40/40 files** pass, including the new `style-library` (≈50 checks) and `phase-1a1` (≈26 checks) |
| `npm run test:sql` | **ALL PASSED**: 00_ALL runs on a fresh database and again on top of itself; new RLS checks for `user_styles`, `style_favorites` and `request_hash` |
| `npm run test:e2e` (full suite) | **54/54 files, 629 checks passed, 0 failed**, including `style-gallery` (40 checks), `picture-book`, `ai-studio`, `book-from-description`, the editor suites, `security`, `share-links` and `collaborators` |
| `npm run build` | succeeded (37/37 pages) |

**Test changes that were not new tests** (none weakens an assertion):
- `picture-book` E2E: `getByRole("radio", { name: "Gouache", exact: true })`, because the gallery adds "Gouache Storybook". Two new assertions check the frozen style in the requests and the series.
- `pro-books` unit: the OpenAI mock now returns a real 1024×1536 PNG header, because a returned picture is now measured instead of assumed. The "portrait" assertion is unchanged.
- `production-reliability` unit: the session fixture gained the two new setup fields.

## 10. Pre-existing issues versus new issues

**Pre-existing, not touched:**
- the `npm run lint` errors in generated design-system bundles;
- 2 lint warnings in tests;
- the studio's top bar is wider than a 390 px phone (it overflows by about 3 px before any dialog opens). The gallery E2E checks the gallery itself, and notes this.

**New issues found and fixed during this phase:**
- The custom-style editor was a `<form>` nested inside the studio's form, and its Save button never submitted (the shared `Button` is `type="button"`). It is now a `role="form"` region with an explicit save.
- The cards scrolled inside the scrolling dialog on phones. The inner scroll now applies only from `sm` up.

**Open new issues:** none known.

## 11. Gallery screenshots

In `tests/e2e/.output/` (git-ignored; regenerate them with `npm run test:e2e -- style-gallery`). All were reviewed.

| File | What it shows |
|---|---|
| `style-gallery-desktop-light.png` | the full studio setup: the gallery with labelled placeholders and badges |
| `style-gallery-desktop-dark.png` | the same in dark mode, with Cinematic Fantasy selected |
| `style-gallery-mobile-light.png`, `style-gallery-mobile-dark.png` | 390×844: chips wrap and there are two columns of cards |
| `style-gallery-details.png` | the detail panel: palettes, rules and the preview status |
| `style-gallery-editor.png` | the custom-style editor |
| `style-gallery-coloring.png` | the line-art picker in "New book from a description" |

## 12. Preview-generation prompts

The complete dry-run output is in the appendix below, with all 12 prompts verbatim. Each prompt is built from the same composer the app uses (`composeStylePrompt`), plus a benchmark subject:

| Styles | Benchmark subject |
|---|---|
| storybook styles | a woodland fox |
| fantasy and editorial styles | an ancient archway portal |
| coloring styles | a Greek village café (line art: "black outlines on pure white only") |
| culinary | an original Mediterranean dish |

## 13. Proposed generation models and settings

- **Recommended:** `gemini-2.5-flash-image` (Flash) through the existing Google Cloud integration (`generateGoogleImage`, Vertex AI, already billed to the trial credit). Ratio 4:3, about 1024×768, saved as WebP (quality 86) at `public/style-previews/<id>@v<version>.webp`.
  - The manifest records the model, the measured width and height, the style version, the date and a hash of the prompt.
  - One retry for each failure. An existing file is never overwritten; a new style version gets a new file name.
- **Optional:** `--tier pro-2k` (`gemini-3-pro-image`, 2K) for the presets marked "Best in Pro", if Flash previews under-represent them.
- **Command, after approval only:** `npx tsx --tsconfig tsconfig.json scripts/style-previews.mts --execute --i-approve-cost [--tier flash] [--only id,id]`. Without both flags it refuses to call anything.

## 14. Estimated preview-generation costs

All 12 previews; list prices from `src/lib/googleCost.ts`. Assumptions: about 250 input tokens per picture, and the typical output tokens of each tier.

| Tier | Model | Per picture | 12 pictures | Worst case (one retry each) |
|---|---|---|---|---|
| Flash | gemini-2.5-flash-image | ~$0.039 | **~$0.47** | ~$0.93 |
| Pro 2K | gemini-3-pro-image | ~$0.135 | ~$1.62 | ~$3.24 |
| Pro 4K | gemini-3-pro-image | ~$0.241 | ~$2.89 | ~$5.77 |

## 15. Regression review

- **Existing projects:**
  - Old books load unchanged. A book without private pictures is saved byte-identical (unit-tested).
  - Old sessions without a style snapshot open (unit-tested).
  - Old series use their style id.
- **Existing styles:** the 8 ids resolve, and the default ("Watercolor", with "As the style") is still preselected. A classic style produces exactly the same prompt as before, for every style and palette combination (unit-tested).
- **Existing flows:** the editor's plain "Change it with words" path is unchanged, and so are the AI Studio and the coloring flows when no style is chosen ("Default").
- **The full E2E suite passes.** With `NEXT_PUBLIC_PAGEWRIGHT_STYLE_LIBRARY=false` the old UI returns.
- **Behavior changes, intentional:**
  - a picture from a provider that can't be measured is now an error, never a 1024×1024 guess;
  - a photo is refused unless the photo-hero flag is on.

## 16. Final Git diff summary

- Tracked files: 23 changed, +1241 / −179.
- Untracked: 20 entries, listed in §7 (Phase 1A plus 1A.1/1B files, `docs/`, `public/style-previews/`).
- Nothing staged. Nothing committed.

## 17. Recommended next steps

1. Review this report and the screenshots.
2. Approve (or not) the preview run, for example Flash at ~$0.47 for 12 pictures. The pictures should then be reviewed by eye before they replace the placeholders.
3. Apply `sql/17` and `sql/18` on **staging** following the migration guide, then smoke-test sessions, the ledger and custom styles against real RLS.
4. Decide on the photo hero (keep it off, or turn it on with the legal and consent copy), and on the strategy for older personalised pictures.
5. After that: commit, push and PR, only on your explicit instruction.
6. Phase 1C (Style Bible) only after approval.

---

## Appendix — preview dry-run output (`scripts/style-previews.mts`, no API calls)

```
Style previews — DRY RUN (no API calls)
Provider: Google Cloud (Vertex AI) · model gemini-2.5-flash-image · Flash, ~1024×768 · ratio 4:3
Requests: 12 (+ at most one retry each)
Estimated cost: ~$0.465 ($0.0388 a picture; worst case with retries $0.931)
Assumptions: list prices in src/lib/googleCost.ts; ~250 input tokens and the typical output tokens of the tier per picture.

• magical-watercolor v1 (missing) → public/style-previews/magical-watercolor@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Children's picture-book illustration in luminous traditional watercolor: transparent layered washes, soft wet-in-wet blooms at the edges of shapes, delicate fine ink or pencil linework only where it helps, gentle sparkle of light, rounded friendly characters with expressive eyes, a sense of quiet magic.
  Color palette: warm golden light against soft rose, powder blue and twilight indigo.
  Lighting: Soft glowing light from one warm source, with luminous highlights left as bare paper.
  Texture: Visible cold-press watercolor paper grain and natural pigment granulation.
  Rendering: Hand-painted look; transparent layers; edges soft and occasionally lost.
  Composition: one clear focal point; generous breathing room around the characters; background dissolving softly toward the edges.
  Avoid: no hard digital gradients or airbrush; no 3D rendering; no heavy black outlines; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• cinematic-3d v1 (missing) → public/style-previews/cinematic-3d@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Original stylized 3D children's book illustration: appealing rounded characters with slightly oversized heads and expressive eyes, soft subsurface skin and fur, believable small-scale materials, a cinematic camera with gentle depth of field, rich but friendly color and a warm, emotional mood.
  Color palette: golden-hour oranges and peach with cool blue shadows.
  Lighting: Three-point cinematic light: a warm key light, soft fill and a rim light separating characters from the background.
  Texture: Fine, believable material texture (felt, fur, wood, fabric) at a friendly, simplified scale.
  Rendering: Polished stylized 3D render with soft global illumination and gentle depth of field.
  Composition: a strong silhouette for the main character; depth: foreground, middle ground, background; eye-level or slightly low camera.
  Avoid: no photorealistic humans; no uncanny or plastic-looking faces; no harsh specular highlights; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• gouache-storybook v1 (missing) → public/style-previews/gouache-storybook@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Children's picture-book illustration in opaque gouache: flat matte areas of color with subtle dry-brush texture, simplified stylized shapes and characters, a limited harmonious palette, shapes defined by color rather than outlines, cosy and timeless.
  Color palette: terracotta, sand, sage and deep slate.
  Lighting: Even, gentle daylight; shadows as simple flat shapes of a darker tone.
  Texture: Matte paint with dry-brush edges and slight paper tooth.
  Rendering: Flat graphic shapes, layered like cut paint; little to no gradients.
  Composition: bold simple silhouettes; pattern used for foliage and fabrics; clear figure–ground separation.
  Avoid: no outlines around every shape; no glossy or 3D look; no photographic detail; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• colored-pencil v1 (missing) → public/style-previews/colored-pencil@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Children's book illustration in colored pencil over light graphite: visible directional strokes, soft layered hatching, gentle color blending, slightly sketchy lively contour lines, warm and intimate.
  Color palette: warm apricot, dusty pink, soft green and graphite gray.
  Lighting: Soft side light; shading built from denser hatching.
  Texture: Strong paper grain showing through the pencil layers.
  Rendering: Traditional pencil, strokes visible everywhere, white paper left around shapes.
  Composition: vignette edges that fade into the paper; characters drawn large; simple suggested backgrounds.
  Avoid: no smooth digital fills; no airbrushed gradients; no 3D render; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• paper-craft v1 (missing) → public/style-previews/paper-craft@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Children's book illustration made of layered cut and torn paper: matte colored papers with subtle fiber texture, crisp cut edges and soft torn edges, real depth from soft drop shadows between layers, simple bold shapes, photographed flat from the front like a handmade diorama.
  Color palette: coral, apricot, teal and mustard papers.
  Lighting: Soft studio light from the upper left, casting short shadows between paper layers.
  Texture: Paper fibers, slight deckle on torn edges.
  Rendering: Physical paper diorama, shallow depth, everything made of paper.
  Composition: stacked layers from back to front; big readable shapes; a few small paper details for charm.
  Avoid: no drawn outlines; no glossy plastic; no painterly brush strokes; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• clay-illustration v1 (missing) → public/style-previews/clay-illustration@v1.webp
  A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
  Children's book illustration of hand-modelled plasticine clay characters and a miniature clay set: soft rounded forms, visible fingerprints and tool marks, slightly imperfect handmade charm, photographed like a tabletop miniature.
  Color palette: soft pink, pistachio, lemon and sky-blue clay.
  Lighting: Soft studio key light with a gentle bounce; small contact shadows under every object.
  Texture: Matte clay with fingerprints, tiny tool marks and slight dust.
  Rendering: Miniature photography look, shallow depth of field.
  Composition: a small stage-like set; characters large in frame; slightly high tabletop camera.
  Avoid: no smooth CGI plastic; no realistic human skin; no drawn outlines; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• cinematic-fantasy v1 (missing) → public/style-previews/cinematic-fantasy@v1.webp
  A preview illustration showing this visual style. The subject: An ancient stone archway standing alone on a hillside, its opening glowing with soft light that reveals a different landscape on the other side; a lone traveller with a lantern approaching.
  Original painterly fantasy illustration: an epic sense of scale, atmospheric perspective with mist and light shafts, rich detailed environments and architecture, dramatic but readable lighting, a painted digital finish with visible brushwork.
  Color palette: deep blue twilight, teal haze and golden magical light.
  Lighting: Dramatic directional light with volumetric shafts and glowing magical sources.
  Texture: Painterly brushwork, softer in the distance.
  Rendering: Concept-art quality painting with atmospheric depth.
  Composition: strong leading lines toward the focal point; a small figure against a vast setting for scale; layered depth with haze.
  Avoid: no gore or frightening horror; no photographic look; no recognisable game or film franchise elements; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• vintage-encyclopedia v1 (missing) → public/style-previews/vintage-encyclopedia@v1.webp
  A preview illustration showing this visual style. The subject: An ancient stone archway standing alone on a hillside, its opening glowing with soft light that reveals a different landscape on the other side; a lone traveller with a lantern approaching.
  Original educational plate in the manner of a classic natural-history illustration: precise fine engraved linework and cross-hatching, gentle transparent hand-tinted color, the subject shown clearly and accurately on a plain aged-paper background, calm and scholarly.
  Color palette: muted earth tones, faded greens and ochres on warm cream paper.
  Lighting: Even, diffuse light that shows form and detail.
  Texture: Aged off-white paper with faint foxing; engraved line texture.
  Rendering: Copperplate-like line art with light watercolor tinting.
  Composition: the subject isolated and centered; clear silhouette and accurate proportions; generous plain margins.
  Avoid: no modern digital gloss; no cartoon exaggeration; no labels, captions or numbers drawn in; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• historical-illustration v1 (missing) → public/style-previews/historical-illustration@v1.webp
  A preview illustration showing this visual style. The subject: An ancient stone archway standing alone on a hillside, its opening glowing with soft light that reveals a different landscape on the other side; a lone traveller with a lantern approaching.
  Original detailed historical illustration: a lively, well-researched scene of everyday life in the past, accurate clothing, tools and architecture for the period described, natural poses, painted with traditional oil-and-gouache richness and clear storytelling.
  Color palette: natural earth pigments — ochre, umber, olive and stone gray.
  Lighting: Natural daylight appropriate to the place and season.
  Texture: Traditional painted surface, subtle canvas texture.
  Rendering: Narrative realism, slightly stylized for clarity.
  Composition: a readable main action; secondary figures showing daily life; architecture that sets time and place.
  Avoid: no anachronisms (no modern objects, clothes or buildings); no violence shown graphically; no fantasy creatures unless asked; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.

• bold-easy-coloring v1 (missing) → public/style-previews/bold-easy-coloring@v1.webp
  A preview illustration showing this visual style. The subject: A small Greek village café: a whitewashed building with a blue door and shutters, two little tables with chairs under a vine-covered pergola, flower pots and a cat on the step.
  Bold and easy coloring page: very thick, smooth, uniform black outlines, big simple closed shapes with large areas to color, a single clear subject with only a few supporting elements, friendly and uncluttered.
  Lighting: None — flat outlines only.
  Texture: None — clean vector-like lines.
  Rendering: Clean black line art on pure white.
  Composition: the subject large and centered; everything inside the page with a white margin; closed shapes only.
  Avoid: no shading, gray, gradients or fills; no tiny details or thin lines; no color; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.
  Black outlines on pure white only.

• detailed-coloring v1 (missing) → public/style-previews/detailed-coloring@v1.webp
  A preview illustration showing this visual style. The subject: A small Greek village café: a whitewashed building with a blue door and shutters, two little tables with chairs under a vine-covered pergola, flower pots and a cat on the step.
  Detailed coloring page: clean fine-to-medium black outlines, intricate decorative patterns inside shapes (leaves, waves, florals, tiles), a full scene with foreground and background, every area closed so it can be colored.
  Lighting: None — flat outlines only.
  Texture: Pattern instead of texture: decorative line motifs.
  Rendering: Crisp black line art on pure white.
  Composition: a full, balanced scene; patterns that vary between areas; a white margin around the edge.
  Avoid: no shading, gray, gradients or solid black fills; no color; no broken or open outlines; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.
  Black outlines on pure white only.

• culinary-editorial v1 (missing) → public/style-previews/culinary-editorial@v1.webp
  A preview illustration showing this visual style. The subject: An original Mediterranean dish: a rustic baked vegetable casserole with tomatoes, aubergine and herbs in a clay dish, with olive oil, lemon and fresh oregano around it on linen.
  Original editorial food illustration: appetising, accurate dishes and ingredients painted in rich gouache-and-watercolor, natural window light, fresh textures (crisp, glossy, flaky), simple props and linen, an elegant magazine-quality composition.
  Color palette: warm cream, tomato red, olive green and deep blue ceramics.
  Lighting: Soft natural window light from the side, gentle shadows.
  Texture: Food textures rendered lovingly; matte paper underneath.
  Rendering: Painted editorial illustration, realistic proportions, slightly stylized.
  Composition: overhead or 45° view; the dish as the hero with ingredients around it; negative space for the recipe title.
  Avoid: no plastic-looking or oversaturated food; no brand names or packaging logos; no hands or faces unless asked; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.


Nothing was drawn. To draw these (paid), run again with --execute --i-approve-cost.
```
