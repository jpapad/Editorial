# Pagewright 2.0 — Phase 1B validation & visual benchmark — report

Status (round 2, 2026-12-18; Phase 1B provisionally approved, Bold & Easy recorded as unresolved — R15; local staging prepared — see `local-staging-plan.md`):
- **Magical Watercolor and Cinematic 3D are APPROVED** as style previews (human review). The approval covers the style preview only, not print resolution or cross-page consistency.
- **Bold & Easy Coloring has no approved preview.**
  - v1 was rejected by a person.
  - The one authorized corrected redraw (r2) **failed the deterministic coloring check**.
  - Both are kept as benchmark failure examples, and neither is shown in the gallery.
- Phase 1C has **not** been started, and the remaining nine previews have **not** been generated.

> NO COMMIT · NO PUSH · NO MERGE · NO DEPLOYMENT · NO PRODUCTION DATABASE CHANGES · NO UNAUTHORIZED PAID API CALLS · CHILD-PHOTO FEATURE REMAINS DISABLED
>
> - Paid requests in total: **4**, all authorized: 3 in round 1, and exactly **1** in round 2 (≤ $0.06 authorized), with no retries.
> - PR #4 and `main` were not touched.
> - No stash, reset, rebase or branch switch was used.
> - No software was installed and no system setting was changed.
> - No migration was run on any database other than in-process PGlite.

[Round 2: final validation & human review](#round-2--final-validation--human-review) is at the end. Sections 1–13 below are round 1, kept as they were, with the outcome of round 2 noted where it changes them.

## 1. Current Git branch

`pagewright-phase1a`. All work is uncommitted.

## 2. Benchmark prompts (exactly as sent)

Every prompt is built by `previewPrompt()` in `src/lib/styleLibrary.ts`: the benchmark subject, then the style composed by the same `composeStylePrompt` the app uses. The prompt hashes are stored in `public/style-previews/manifest.json`.

**Magical Watercolor** (`promptSha` `ad91b89d22e22b01`)

```
A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
Children's picture-book illustration in luminous traditional watercolor: transparent layered washes, soft wet-in-wet blooms at the edges of shapes, delicate fine ink or pencil linework only where it helps, gentle sparkle of light, rounded friendly characters with expressive eyes, a sense of quiet magic.
Color palette: warm golden light against soft rose, powder blue and twilight indigo.
Lighting: Soft glowing light from one warm source, with luminous highlights left as bare paper.
Texture: Visible cold-press watercolor paper grain and natural pigment granulation.
Rendering: Hand-painted look; transparent layers; edges soft and occasionally lost.
Composition: one clear focal point; generous breathing room around the characters; background dissolving softly toward the edges.
Avoid: no hard digital gradients or airbrush; no 3D rendering; no heavy black outlines; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.
```

**Cinematic 3D** (the same fox concept)

```
A preview illustration showing this visual style. The subject: A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.
Original stylized 3D children's book illustration: appealing rounded characters with slightly oversized heads and expressive eyes, soft subsurface skin and fur, believable small-scale materials, a cinematic camera with gentle depth of field, rich but friendly color and a warm, emotional mood.
Color palette: golden-hour oranges and peach with cool blue shadows.
Lighting: Three-point cinematic light: a warm key light, soft fill and a rim light separating characters from the background.
Texture: Fine, believable material texture (felt, fur, wood, fabric) at a friendly, simplified scale.
Rendering: Polished stylized 3D render with soft global illumination and gentle depth of field.
Composition: a strong silhouette for the main character; depth: foreground, middle ground, background; eye-level or slightly low camera.
Avoid: no photorealistic humans; no uncanny or plastic-looking faces; no harsh specular highlights; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.
```

**Bold & Easy Coloring** (the Greek village café)

```
A preview illustration showing this visual style. The subject: A small Greek village café: a whitewashed building with a blue door and shutters, two little tables with chairs under a vine-covered pergola, flower pots and a cat on the step.
Bold and easy coloring page: very thick, smooth, uniform black outlines, big simple closed shapes with large areas to color, a single clear subject with only a few supporting elements, friendly and uncluttered.
Lighting: None — flat outlines only.
Texture: None — clean vector-like lines.
Rendering: Clean black line art on pure white.
Composition: the subject large and centered; everything inside the page with a white margin; closed shapes only.
Avoid: no shading, gray, gradients or fills; no tiny details or thin lines; no color; no text, letters, numbers, signatures or watermarks in the picture; no imitation of any named artist, studio, film, book or existing character.
Black outlines on pure white only.
```

**After the run (free, nothing generated):**
- The coloring subject named colors ("whitewashed", "blue door"), and the model filled the door blue.
- The subject was therefore rewritten with no colors and no paving stones, and the closing line now reads: "every area is left white for coloring — no color, gray or filled areas anywhere, no border around the page."
- This only affects a future, separately approved run. The stored preview was made with the prompt above.

## 3. The three generated images (originals, byte-for-byte as returned)

- `docs/pagewright-2/benchmark/magical-watercolor@v1.png`
- `docs/pagewright-2/benchmark/cinematic-3d@v1.png`
- `docs/pagewright-2/benchmark/bold-easy-coloring@v1.png`

The gallery uses WebP versions of the same pixels, not resized or cropped, at `public/style-previews/<id>@v1.webp`.

**My assessment** (for your visual approval):

| Style | Verdict | Notes |
|---|---|---|
| Magical Watercolor | **Meets the brief** | Transparent washes, visible paper grain, soft golden light, a balanced composition with breathing room, an expressive original fox, harmonious color. No text or signature. |
| Cinematic 3D | **Meets the brief** | Polished stylized 3D: appealing original character, knitted scarf texture, moss and bark, warm rim light with depth of field, natural depth. Generic in the good sense: no recognisable studio character. |
| Bold & Easy Coloring | **Does not meet the brief** | The door and shutters are **filled with blue** (the coloring rule says no color). The lines are medium, not bold. The paving is dense with small stones (not "easy"). There's a thin border around the page. It has no text or gray shading. The cause is our subject text, which is now fixed. |

The Bold & Easy preview is shown in the gallery as asked, labelled "AI preview". I recommend **not approving** it, and redrawing it with the corrected prompt (1 Flash request, about $0.04), on your approval.

> **Round 2:** You approved Watercolor and Cinematic 3D, and rejected Bold & Easy v1, which is kept as a failure example. The redraw failed the coloring check. See round 2.

## 4. Gallery screenshots

Copied to `docs/pagewright-2/benchmark/screenshots/` (the originals are in the git-ignored `tests/e2e/.output/`):

| File | View |
|---|---|
| `style-gallery-desktop-light.png` | desktop, light: two AI previews and the placeholder cards |
| `style-gallery-desktop-dark.png` | desktop, dark, Cinematic 3D selected |
| `style-gallery-mobile-light.png`, `style-gallery-mobile-details-light.png` | 390 px phone |
| `style-gallery-details.png`, `style-gallery-details-dark.png` | style detail view (Magical Watercolor, Cinematic 3D) |
| `style-gallery-coloring.png`, `style-gallery-details-coloring.png` | the coloring picker, with Bold & Easy's preview |
| `private-picture-share-en.png`, `private-picture-share-el.png` | private-picture behaviour, see §10 |

**Display:**
- Cards keep one shape, `aspect-[37/27]`, which is exactly Flash's 1184×864, and show the whole picture (`object-contain`).
- The detail view takes the picture's own shape.
- The E2E test asserts the natural size (1184×864), `object-fit: contain` and the rendered ratio, so there is no crop or stretch.
- The detail view used to be square and would have cropped the sides; that was fixed.
- The cards without a preview (16 of the 18 in the picture-book studio, and Detailed Coloring in the coloring picker) are labelled "Placeholder", and their details say "Not generated yet — the colors are a placeholder, not a result of the model". This is asserted by count.
- A generated preview's details read: "An example drawn by gemini-2.5-flash-image (1184×864) — one picture, not a promise of every page."

## 5. Actual model and delivered dimensions

| Style | Model | Delivered | Original format | Tokens in / out |
|---|---|---|---|---|
| Magical Watercolor | `gemini-2.5-flash-image` | 1184×864 | PNG (1.8 MB) | 246 / 1290 |
| Cinematic 3D | `gemini-2.5-flash-image` | 1184×864 | PNG (1.4 MB) | 263 / 1290 |
| Bold & Easy Coloring | `gemini-2.5-flash-image` | 1184×864 | PNG (0.9 MB) | 205 / 1290 |

- Provider: Google Cloud Vertex AI (`GOOGLE_CLOUD_LOCATION=global`), with the service-account credentials already configured.
- Before running, I checked that no `GOOGLE_IMAGE_MODEL` override is set, either in the shell or in `.env.local`. The script checks this again after loading the env file and stops if the model differs.
- Ratio requested: 4:3. Flash delivers 1184×864 for it (about 1.37:1, not exactly 4:3), as measured from the bytes.

## 6. Number of paid requests

**3** (`Paid requests sent: 3`, counted by the script).

The safeguards were:
- `--max-requests 3`;
- `--budget 0.20`;
- no retries: the script's retry was off by default, and the 429 back-off in `generateGoogleImage` was switched off for the run;
- the `@google/genai` SDK makes no retries unless `retryOptions` is set, which it isn't.

All three succeeded on the first request.

## 7. Cost

- **Estimated incurred cost:** about **$0.116** in total ($0.03877 each). This was computed from Google's own usage figures for each response and the list prices in `src/lib/googleCost.ts` ($0.30 per 1M input tokens, $30 per 1M image output tokens).
- **Limit:** within the $0.20 authorization.
- **Actual billing** shows in the Google Cloud console (project `coloring-app-images`), usually with a delay. It wasn't read from here.

## 8. Staging availability and migration readiness

**No isolated staging environment exists, and none could be verified.** Section 4 was stopped there, and no migration was run anywhere. What I found:
- `.env.local` holds a single Supabase project (`*.supabase.co`).
- The Vercel Preview environment uses the **same** Supabase anon key as `.env.local`, which was verified earlier in this project. Preview is not isolated.
- There is no Supabase CLI, no `supabase/` folder and no second set of credentials. Docker is installed.

The steps required, all needing your approval:
1. **Option A, free:** a local Supabase stack in Docker (`npx supabase init && npx supabase start`).
   - It is fully isolated (its own Postgres, Storage and Auth on localhost) and has synthetic users only.
   - Apply `sql/00_ALL.sql` (or 00 to 18 in order), then run the validation list below against it.
2. **Option B:** a separate Supabase project (free tier) named for staging, with its own keys in a separate `.env.staging.local`. Never reuse production keys. Copy no production data and no children's photos.
3. Point a local dev server at the staging keys only, and check the project reference in the URL before every step.

Validation to run once staging is approved:
- migrations 17 and 18 on a database at 16;
- existing books still open (seed synthetic books, including ones with `pw-private:` tokens);
- the `book-private` policies: only the owner can upload, read or sign;
- RLS on `picture_book_sessions`, `ai_image_jobs`, `user_styles` and `style_favorites`;
- session create, resume and close;
- custom styles with a version bump;
- ledger idempotency and recovery through the real routes.

The queries are listed in `migration-guide.md`.

## 9. Integration-test results (Section 5)

`tests/unit/edit-route-integration.test.mts`: **19/19 passed**.

To make the route testable, its ledgered flow moved, unchanged in behaviour, to `src/lib/editJob.ts` (`runLedgeredEdit`). The route passes the real cookie client and provider. `reserveCredits`, `googleCreditsOk` and `recordGoogleSpend` gained `…With(client)` forms; the originals call them.

**Test environment:**
- **Real:** PGlite Postgres with every migration (`00_ALL.sql`), row-level security, and the real credit functions (`consume_ai_credit`, `refund_ai_credit`, `record_ai_spend`, `admin_set_ai_limit`).
- **As the user:** each call runs as `authenticated` with `auth.uid()` set, in its own transaction, as PostgREST does.
- **Mocked:** only the AI provider, and Storage (PGlite has no Storage API). The fake storage enforces the same own-folder rule as the storage policies.

| Verified (application behaviour) | Result |
|---|---|
| Signed out → 401, nothing drawn | pass |
| First request → one provider call, one credit, stored in own folder, ledger `done` with request hash, cost recorded once | pass |
| Same key and payload → replay: no provider call, no credit | pass |
| Same key, different instruction → 412, nothing drawn or charged | pass |
| Same key in another account → that account's own job and credit; ledger rows invisible across users | pass |
| Another user's private (or public) picture by id → 400, nothing drawn or charged | pass |
| Private source → private output with a signed link; replay re-signs | pass |
| Two concurrent requests with one key → one 200, one 409, one provider call, one credit | pass |
| Provider failure → 502, credit refunded (net 0), job `failed`; retry with the same key draws (one credit in all) | pass |
| Two concurrent retries of a failed job → only one draws (compare-and-set) | pass |
| No credits left → 429 before any provider call, job left retryable; after the limit is raised the same key draws | pass |

**Mutation check:** with the compare-and-set filter removed, the concurrent-retry test fails (`[200,200,2]`), so it does detect the race. The file was restored afterwards.

**Not verifiable here:**
- whether Google bills a request the app abandoned (Stop) or one that failed after generation;
- real Supabase Storage policy enforcement (the fake reproduces the rule but is not the real API).

Both are for staging.

## 10. Private-image behaviour

- **Child-photo feature:** `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is still **off** by default, and was not enabled. The server refuses a photo with 403 while it is off.
- **Owner:** private pictures open through fresh signed links (24 h), as before.
- **Anyone else** (a share link, a class, a collaborator, someone else's editor):
  - The private file is **never requested**.
  - In its place, at its exact size and shape, the canvas shows a calm card with a padlock: "Private picture — only the book's owner can see it." / «Ιδιωτική εικόνα — τη βλέπει μόνο ο κάτοχος του βιβλίου.»
  - The coloring board shows a note on that page: "A picture on this page is private (a child drawn from a photo). Only the book's owner can see it."
  - Pages without one have no note.
  - The E2E test `private-pictures` covers EN and EL.
- **Narration:** the `/listen` page shows only the story text and plays audio. It shows no pictures, so there is nothing private to hide there.
- **Protection unchanged:** no token is ever signed for anyone but the owner (the RLS-equivalent own-folder rule). No production images were moved or deleted.

## 11. Files changed in this round

**New:**
- `src/lib/editJob.ts`
- `src/utils/privatePlaceholder.ts`
- `tests/unit/edit-route-integration.test.mts`
- `tests/e2e/private-pictures.test.mjs`
- `public/style-previews/magical-watercolor@v1.webp`, `cinematic-3d@v1.webp`, `bold-easy-coloring@v1.webp`
- `docs/pagewright-2/benchmark/` (3 originals and 11 screenshots)
- this report

**Modified:**
- `scripts/style-previews.mts`: request and budget limits, no-retry default, originals kept, usage recorded, model re-checked after loading the env.
- `src/lib/stylePreviewPlan.ts`: manifest fields.
- `public/style-previews/manifest.json`
- `src/lib/styleLibrary.ts`: preview subject for coloring, line-art preview instruction.
- `src/components/studio/screens/StyleGallery.tsx`: previews whole and uncropped, "AI preview" label, honest detail text.
- `src/app/api/edit-picture/route.ts`: uses `runLedgeredEdit`.
- `src/lib/aiCredits.ts`, `src/lib/aiSpend.ts`: `…With(client)` forms.
- `src/components/editor/CanvasEditor.tsx`: stand-in for private pictures.
- `src/components/studio/coloring/ColoringView.tsx`: private-picture note.
- `src/lib/i18n-el.ts`: 5 strings.
- `tests/e2e/style-gallery.test.mjs`: generated-preview and placeholder assertions, new screenshots.

The overall diff of tracked files is 27 files changed (+1236 / −184), plus the untracked new files of phases 1A to 1B.

## 12. Known limitations

- The Bold & Easy preview doesn't meet the coloring rules (see §3). A redraw needs approval.
- Flash's "4:3" is 1184×864. The card shape matches it exactly. A future Pro preview at a true 4:3 would show thin bands inside the card rather than being cropped.
- There is no isolated staging, so the real Storage policies, real PostgREST and the real routes against real RLS are **not validated**. Only PGlite was used.
- The provider's billing for abandoned or repeated requests is not verifiable from the app.
- A private picture whose signing fails *for its owner* (a file deleted out of band) would show the same "only the owner" card, which would be misleading in that rare case.
- The stand-in is drawn into the canvas, so a non-owner's PNG or PDF export of such a page contains the card, not the picture. That is intended.
- From before this round: the studio's top bar overflows by about 3 px at 390 px width; there are lint errors in generated design-system bundles.

## 13. Regression-test results (all executed on this machine)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint src tests scripts` | 0 errors, 2 warnings (pre-existing) |
| `npm run lint` | 14 errors / 1211 warnings: identical to before this phase, and every error is in generated design-system files (`ds-bundle/`, `ds-dist/`, `.ds-sync/`). Pre-existing. |
| `npm run check:i18n` | 0 missing |
| `npm run test:unit` | **41/41 files** passed, including the new edit-route integration (19 checks) |
| `npm run test:sql` | **ALL PASSED** (PGlite) |
| `npm run test:e2e` (full) | **55/55 files, 645 checks passed, 0 failed**, including `style-gallery`, `private-pictures`, `picture-book`, `ai-studio`, `book-from-description`, `share-links`, `security`, `collaborators` and the editor suites |
| `npm run build` | succeeded (37/37 pages) |

**Could not run without staging credentials:**
- migrations 17 and 18 on a real Supabase;
- real Storage policy enforcement;
- the routes end to end against real Auth/RLS.

None of these is reported as passed.

## Next (round 1). Superseded by round 2 below.

1. ~~Approve or reject the three images.~~ Done: 2 approved, Bold & Easy rejected.
2. ~~Redraw Bold & Easy with the corrected prompt.~~ Done: 1 request; it failed the check.
3. Choose a staging option before any migration. See R11.
4. The remaining nine previews, only after approval.
5. Phase 1C, only after approval.

---

## Round 2 — final validation & human review

Two briefs: "Phase 1B final validation" and "Human visual review: benchmark results", both dated 2026-12-18.

### R1. Original rejected coloring benchmark

`docs/pagewright-2/benchmark/bold-easy-coloring@v1.png`, plus `public/style-previews/bold-easy-coloring@v1.webp`. Both are **kept, not deleted**, as a failure example for regression and quality-control work.

In the manifest it is recorded under `bold-easy-coloring.history[0]` with `review: { status: "rejected", by: "human" }` and your five reasons:
- unwanted blue color;
- outlines not bold enough;
- too many small details;
- an unwanted decorative border;
- does not meet coloring-book requirements.

It is not shown in the gallery.

The deterministic check (R8) reaches the same verdict independently. It fails on color (2.69%), gray shading (0.64%), thin lines (≈2.0 px), 269 tiny areas and a frame on 4 sides.

### R2. Corrected coloring benchmark

`docs/pagewright-2/benchmark/bold-easy-coloring@v1-r2.png` (the original PNG as returned), plus `public/style-previews/bold-easy-coloring@v1-r2.webp`. The new file name (`-r2`) means v1 was not overwritten.

**Status: `failed-check` (automatic).** Per the brief:
- it is kept as a failed candidate;
- it was **not** regenerated;
- it is **not** shown as a preview, approved or otherwise. The gallery shows the Bold & Easy placeholder, and E2E asserts that no `bold-easy` image is in the gallery.

### R3. Side-by-side comparison

`docs/pagewright-2/benchmark/comparison-bold-easy.png`: v1 on the left, r2 on the right, both scaled to the same size.

What changed:
- **Better in r2:** no color at all, no gray, no frame, wide white margins, fewer and larger areas, a cleaner composition, no cat or pergola clutter.
- **Still not "Bold & Easy":**
  - the outlines are still thin (about 2 px on 1184 px);
  - the roof has about 40 small tiles;
  - each shutter has about 15 thin slats;
  - the climbing plant has many small leaves and flowers.

These parts make many tiny areas that a young child can't color.

### R4. Actual generation prompt (sent verbatim)

`PREVIEW_PROMPT_OVERRIDES["bold-easy-coloring@v1"]` in `src/lib/stylePreviewPlan.ts` (`promptSha` `a5ca2f5fa633bf4b`):

> Create an original professional, bold and easy coloring-book illustration of a charming traditional Greek village café.
> Show: a traditional village house; a simple wooden door; two windows with shutters; a small round café table; two chairs; a few large flowerpots; a simple climbing plant; a small number of large paving stones.
> Art direction: black line art on a pure white background; thick, smooth, consistent black outlines; large, clearly enclosed areas for coloring; simple and easily recognizable shapes; low visual complexity; comfortable spacing between objects; balanced, attractive composition; clear separation between the main objects.
> Strict restrictions: no color anywhere; no colored doors, windows, shutters, flowers or objects; no grayscale shading; no gradients; no cross-hatching; no dense textures; no solid black decorative areas; no tiny paving patterns; no micro-details; no decorative page border; no rectangular frame; no background texture; no text, letters, logos or signatures; no cropped main objects.
> The final artwork must be immediately usable as an easy printable coloring page. Keep the artistic design attractive without increasing complexity.

The dry run was done first and showed 1 job, render 2, reason `rejected`, the prompt above, and an estimate of $0.0388.

### R5. Actual model and image dimensions

| | |
|---|---|
| Model | `gemini-2.5-flash-image` (Vertex AI, `global`). Re-checked after loading `.env.local`; no override was set. |
| Ratio requested | 4:3 |
| Delivered | **1184×864** PNG (measured from the bytes) |
| Tokens | 226 in / 1290 out |

### R6. Number of paid requests

**Exactly 1** in this round. The script printed `Paid requests sent: 1`.

The run used:
- `--only bold-easy-coloring`;
- `--max-requests 1`;
- `--budget 0.06`;
- no `--retry`, so the 429 back-off was emptied and the SDK makes no retries.

It succeeded on the first request.

**Total across Phase 1B validation: 4**, all authorized.

### R7. Actual usage or estimated cost

- **This request:** **$0.0388**, computed from Google's usage figures for the response at list prices ($0.30 per 1M input tokens, $30 per 1M image output tokens). That is within the $0.06 limit.
- **Phase 1B validation total:** about **$0.155** (4 × $0.0388).
- **Actual billing** shows in the Google Cloud console (project `coloring-app-images`), with a delay. It wasn't read from here.

### R8. Coloring quality-review results

The new pure module is `src/lib/coloringCheck.ts` (`checkColoringPage`).
- It runs automatically in the preview script on every line-art preview, on the original pixels downscaled to fit 1200 px.
- Its thresholds are preliminary heuristics, listed in `COLORING_THRESHOLDS`.
- **Antialiasing is allowed:** a gray pixel within 2 px of a line is treated as line smoothing, and only gray farther away counts as shading.

**Measurable (deterministic):**

| Property | Threshold | v1 (rejected) | r2 (corrected) |
|---|---|---|---|
| Color (chroma > 48, not near-white) | ≤ 0.10% of pixels | **2.69% ✗** | 0.00% ✓ |
| Gray away from lines (shading) | ≤ 0.30% | **0.64% ✗** | 0.00% ✓ |
| Stroke width (2 × ink ÷ ink boundary) | ≥ 0.6% of the long side (≈ 7 px at 1184) | **≈2.0 px (0.17%) ✗** | **≈2.1 px (0.18%) ✗** |
| Solid black areas | ≤ 0.5% | 0 ✓ | 0 ✓ |
| Tiny enclosed areas (< 0.02% of the page) | ≤ 60 | **269 ✗** | **122 ✗** |
| Enclosed areas in all | ≤ 250 | 386 | 373 |
| Large areas (≥ 0.2%) | (info) | 16 | 20 |
| Frame (lines along ≥ 70% of a side, within 8% of it) | < 3 sides | **4 ✗** | 0 ✓ |
| Ink in the outer 4 px (cropping) | ≤ 0.2% | 0 ✓ | 0 ✓ |
| Margins (top, right, bottom, left) | (info) | 6%, 4%, 6%, 4% | 13%, 18%, 10%, 18% |
| dHash (duplicates) | ≤ 10 bits = same picture | `96795d7171697170` | `9ee8f0f8c8c4d431` (distance > 10) |
| **Result** | | **FAILED** | **FAILED: thin lines, too detailed** |

**Subjective (not measured; left to a person)** — my reading of r2:
- **Subject:** clearly a Greek village house with a door, two shuttered windows, a round table, two chairs, three flowerpots, a climbing plant and large paving stones. It matches the brief.
- **Appeal:** pleasant and balanced.
- **Contours:** look closed (enclosed areas are only an indicator of this).
- **Age fit:** too fiddly for "easy". The roof tiles, shutter slats and plant leaves are the cause, matching the measured tiny-area count.

**Unit tests:** `tests/unit/coloring-check.test.mts` has 21 checks.
- Synthetic pages with known answers:
  - a clean bold page passes;
  - antialiasing is not shading;
  - a blue fill is caught as color;
  - a gray fill is caught as shading;
  - 2 px lines are caught as thin;
  - a solid black area is caught;
  - a frame is caught;
  - a grid of tiny cells is caught as too detailed;
  - a shape running off the edge is caught;
  - dHash and Hamming behave as expected.
- The **real v1 and r2 as regression fixtures:** v1 must fail on exactly border, color, shading, thin lines and too detailed; r2 on exactly thin lines and too detailed.
- The manifest review states drive planning and display:
  - render naming;
  - a rejected preview is planned again under a new name;
  - approved and candidate previews are shown, rejected and failed ones are not;
  - the override prompt is used.

**Manifest review model** (`PreviewManifestEntry.review`):
- **Statuses:**
  - `approved` (human) → shown with the "AI preview" label;
  - `candidate` → shown labelled "Candidate — not approved", with a detail line saying it awaits review;
  - `rejected` or `failed-check` → not shown (placeholder).
- **Stored with each entry:**
  - the check's `metrics` and problems;
  - `history[]` with every earlier render and its review;
  - the original's path.

### R9. Updated gallery screenshots (taken after the images loaded)

Every screenshot now waits until each real preview has loaded, been decoded, and reports `data-preview-state="ready"`. The dark-mode test also asserts that the images are loaded, decoded and fully opaque before capture.

The screenshots are in `docs/pagewright-2/benchmark/screenshots/`:

| File | View |
|---|---|
| `style-gallery-desktop-light.png`, `style-gallery-desktop-dark.png` | desktop 1440, both approved previews visible |
| `style-gallery-details.png`, `style-gallery-details-dark.png` | style detail: the picture's frame now hugs the picture |
| `style-gallery-mobile-light.png`, `style-gallery-mobile-dark.png`, `style-gallery-mobile-details-light.png` | 390 px phone |
| `style-gallery-coloring.png`, `style-gallery-details-coloring.png` | coloring picker: Bold & Easy shows a placeholder, with no rejected or failed image |
| `style-gallery-loading-states.png` | a preview still loading ("Loading preview…") and one whose file failed ("Preview unavailable") |
| `studio-dialog-phone-360-top.png`, `studio-dialog-*-scrolled.png` (360, 390, 768, 1440) | the studio dialog scrolled halfway: title and Close at the top, the main action at the bottom |

### R9b. Human visual review: UI findings

| # | Issue | Reproduced? | Outcome |
|---|---|---|---|
| 1 | Blank image areas under "AI preview" (desktop dark) | **Yes, in the screenshot only.** The round-1 dark screenshot was taken right after the dialog opened, before the lazy images loaded (`complete: false, naturalWidth: 0`). In normal use both load and decode within about 3 s (verified: `naturalWidth 1184`). | **Timing artifact** in the test. A real UI flaw was behind it, though: the label appeared before the picture loaded. **Fixed** (see below). |
| 2 | Dialog title, Close or primary actions out of reach | **Yes.** The header scrolled away with the content (no Close on screen once scrolled, as in the round-1 mobile-details screenshot), and the step's action button sat only at the very end. | **Fixed.** A sticky header (title and Close) and a sticky action bar (Back plus the step's primary action) in all 4 steps. Verified pinned exactly to the dialog's top and bottom edges mid-scroll, at 360×640, 390×844, 768×1024 and 1440×1000; Close works from a scrolled view. |
| 3 | Mobile scrolling, overflow, clipped controls | **Partly.** Phones had no nested scroll in the gallery, but the tale list and the draft-pictures list scrolled inside the dialog. The wide dialog padding (24 + 24 px) squeezed content at 360 px. | **Fixed.** Below 640 px only the dialog scrolls (tale and draft lists scroll inside only from `sm` up; the gallery grid only from `lg` up, so the 768 tablet has no inner scroll either). The padding is 8 + 16 px on phones. The height uses `100dvh`, so the browser bars don't clip it. Verified: no element wider than the dialog and no horizontal scroll at all four sizes. |
| 4 | Detail view: a tall empty image column | **Yes.** The bordered image box stretched to the height of the text column (round-1 `details-dark.png`). | **Fixed.** The image column is `self-start`; the frame now hugs the picture (asserted to within 3 px). A placeholder uses the card shape instead of a tall square. On phones the picture is capped at 18 rem wide. |
| 5 | Visual identity | — | Unchanged: same colors, radii, typography, card design and labels. Only spacing, sticky positioning and the label logic changed. |
| 6 | Private-image notice and protections | — | Untouched. `private-pictures` E2E passes in EN and EL. |

**How the preview label works now** (`PreviewArt` in `StyleGallery.tsx`):
- While loading: a neutral "Loading preview…", and the image is invisible.
- After `load` and `decode()`: the image fades in and **only then** gets "AI preview" (or "Candidate — not approved").
- On `error`: the palette stand-in labelled **"Preview unavailable"**.
- A picture already cached before hydration is read from `img.complete` once the component has mounted.
- E2E covers the hold-then-release and the 404 cases.

### R10. Local Docker and Supabase availability (inspected read-only; nothing installed or changed)

| Item | Found |
|---|---|
| Docker CLI | 29.8.2 (Docker Desktop installed, `/Applications/Docker.app`) |
| Docker Compose | v5.5.1 |
| Docker daemon | **not running** (`Cannot connect to the Docker daemon`); context `desktop-linux` |
| Supabase CLI | **not installed** (`supabase` not found) |
| psql / pg_ctl | not installed |
| Supabase project config | none (`supabase/` folder and `~/.supabase` absent) |
| Homebrew | present (`/opt/homebrew/bin/brew`) |
| Machine | Apple M4, 10 cores, 16 GB RAM, macOS 26.5.2 |
| Disk | **23 GB free** of 228 GB (89% used). The local Supabase images take about 3–5 GB, so it's enough but tight. |

### R11. Proposed staging setup (waiting for approval; nothing done)

**Isolated local Supabase in Docker, free, no cloud project:**

1. **[needs approval] Start Docker Desktop.** This is a system change, so it is not done yet. Give it ≥ 4 GB of memory.
2. **[needs approval: software install] Get the Supabase CLI.** Either:
   - `brew install supabase/tap/supabase`, or
   - `npx supabase@<pinned version>`, which downloads it on each use.
3. Create the stack **outside the repo**, e.g. `~/pagewright-staging/`, with `supabase init` then `supabase start`.
   - The repo stays untouched, and the stack can't be mistaken for production.
   - It listens on `127.0.0.1` only (API 54321, DB 54322, Studio 54323).
   - Auth, Storage and Postgres are its own, with fresh local keys.
4. Load the schema up to 16 (`sql/01…16` in order) with `docker exec -i <db container> psql -U postgres < file`. No psql install is needed.
5. Seed only **synthetic** data:
   - two test users made through the local Auth admin API;
   - books, including ones with `pw-private:` tokens and fake images;
   - no production data and no children's photos.
6. Run the app against it on another port, with the staging values set only in that shell. Process env overrides `.env.local`, which is not changed:

   ```
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=<local> SUPABASE_SERVICE_ROLE_KEY=<local> npx next dev -p 3001
   ```

   AI providers stay mocked, or are blocked by leaving their keys empty in that shell.
7. **Guard:** every staging script refuses any URL that isn't `127.0.0.1` or `localhost`.
8. **Teardown:** `supabase stop --no-backup` and delete the folder. Nothing remains.

**SQL 17 and 18 validation plan (run only after separate approval):**
1. Apply 17 and then 18 on the database at 16; both must succeed.
2. **Apply both again:** they must succeed again with no change (idempotence; they use `if not exists` / `drop policy if exists`).
3. **Schema checks:** the tables, indexes and RLS are enabled on `picture_book_sessions`, `ai_image_jobs`, `user_styles` and `style_favorites`; the `book-private` bucket exists and is **not public**.
4. **RLS with two users (A and B):**
   - A creates, reads, updates and deletes their own rows; B sees 0 rows and can't insert as A.
   - Anonymous users see nothing.
5. **Storage:**
   - A uploads to `book-private/<A>/…`.
   - A can sign a link and fetch it; B can neither list, read nor sign it; no public URL works.
6. **App flows on :3001 with mocked AI:**
   - a session is created, closed, resumed and finished;
   - the ledger replays the same key without a second charge, and a different payload gives 412;
   - a style is created, edited (version bump) and favorited, and a book snapshot is unaffected by later edits;
   - older books still open;
   - the private-picture stand-in appears for user B.
7. **Re-run the edit-route integration test** against the real Postgres in place of PGlite, adapting the connection only.
8. **Rollback rehearsal:** drop the four tables and the bucket on the local stack and confirm the app falls back to device-only and no resume, as designed.

Each step's output would be recorded in a staging report. No migration has been run.

### R4b. Recommendations: future coloring quality architecture (no Phase 1E work started)

1. **Two layers, cheapest first.**
   - The deterministic `checkColoringPage` runs free on every line-art page (about 60 ms for 1184×864 in Node; it could also run in a Web Worker in the browser).
   - Only pages that pass go on to the paid AI check (`/api/check-page`, `pageProblems.ts`), and only for what pixels can't measure: subject, recognisability, open contours, text.
   - The two share codes (`color`, `shading`, `too_detailed`, `cut_off`↔`touches_edge`), so problems merge into one list, and the existing `avoidFor` / `fixFor` redraw hints work unchanged.
2. **Color detection:** keep the chroma test. Add a per-region view (a colored door is one region) so the report can say *where* the color is.
3. **Line thickness:** add a distance-transform median width alongside the area/boundary estimate, and report the thinnest 10%. Thresholds per style: Bold & Easy ≥ 0.6% of the long side; Detailed Coloring allows thinner lines.
4. **Closed regions:** detect gaps by closing the ink with a 1–2 px dilation and counting regions that merge (a near-closed contour). Flag them as `open_lines`.
5. **Complexity:** per-style limits (the tiny-area count, total areas, ink share), tied to the style preset and the book's age band. Easy for ages 3–5 is not the same as Detailed for adults.
6. **White margins:** a minimum margin per trim size (the bleed and safe area from the existing KDP geometry) instead of only the edge-band test.
7. **Border detection:** keep the row/column coverage test, and also catch rounded or double frames (a long contour following the page outline).
8. **Duplicate detection:** store the dHash per page, and warn when two pages of a book (or a new page and the user's library) are within 10 bits.
9. **Human review:** a review queue in the studio showing the measured metrics next to the image, with approve, reject and redraw. Never auto-approve; auto-*reject* only on hard failures (color, frame).
10. **Quality status:** one state machine per picture — `draft` → `checked` (passed or failed, with metrics) → `candidate` → `approved` or `rejected` — stored with the image job (`ai_image_jobs`) and recorded in the book snapshot, exactly as this round does for previews.
11. **Calibration:** grow the fixture set (approved and rejected pages, with human labels) and tune the thresholds against it. Never ship a threshold without a fixture that proves it.

### R12. Files changed in round 2

**New:**
- `src/lib/coloringCheck.ts`: the deterministic check.
- `tests/unit/coloring-check.test.mts`: 21 checks.
- `tests/e2e/studio-dialog-layout.test.mjs`: 4 viewports, 38 checks.
- `public/style-previews/bold-easy-coloring@v1-r2.webp`
- `docs/pagewright-2/benchmark/bold-easy-coloring@v1-r2.png`
- `docs/pagewright-2/benchmark/comparison-bold-easy.png`
- 6 new screenshots, and 9 refreshed ones.

**Modified:**
- `src/lib/stylePreviewPlan.ts`: `PreviewReview`, `history` / `check` / `original`, render-suffixed names, `PREVIEW_PROMPT_OVERRIDES`, `previewShown`, re-planning of rejected previews.
- `src/lib/styleLibrary.ts`: preview status `generated` / `candidate` / `placeholder` from the review. This round only adds the review mapping; the subject wording changes were made in round 1.
- `scripts/style-previews.mts`: the coloring check on line-art results, the review and history written, and v1 never overwritten.
- `public/style-previews/manifest.json`: the two approvals (human, with the scope note), v1 rejected, and r2 failed-check.
- `src/components/studio/screens/StyleGallery.tsx`: the load, decode and error states, the candidate label, the detail layout, and the gallery's inner scroll only from `lg` up.
- `src/components/studio/screens/PictureBookDialog.tsx`: the sticky header and action bars, phone padding and height, and the phone lists without inner scroll.
- `src/lib/i18n-el.ts`: 4 strings.
- `tests/e2e/style-gallery.test.mjs`: waits for decode before every screenshot, the dark-mode load assertion, the detail-frame assertion, the coloring picker now 0 AI and 2 placeholders, and the loading and failure states.
- this report

Tracked diff overall: 27 files (+1253 / −193), plus the untracked new files of phases 1A–1B.

### R13. Test results (all run on this machine after the last change)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint src tests scripts` | 0 errors, 2 warnings (pre-existing) |
| `npm run lint` | 14 errors / 1211 warnings: identical to before, all in generated design-system bundles |
| `npm run check:i18n` | 0 missing |
| `npm run test:unit` | **42/42 files** passed, including `coloring-check` (21) and `edit-route-integration` (19) |
| `npm run test:sql` | **ALL PASSED** (PGlite) |
| `npm run test:e2e` (full) | **56/56 files, 690 checks passed, 0 failed**, including `style-gallery`, `studio-dialog-layout`, `private-pictures`, `picture-book`, `book-from-description`, `ai-studio` and `share-links` |
| `npm run build` | succeeded (37/37 pages) |

### R14. Outstanding limitations

- **Bold & Easy has no approved preview.**
  - The corrected prompt fixed color, gray and the frame, but not line weight or detail.
  - A further attempt needs your approval. A prompt that bans roof tiles, slats and small leaves outright, and asks for strokes "about 1% of the picture width", would be the next step.
- **The thresholds are preliminary.** They are calibrated on two real pictures plus synthetic cases. Stroke width is an estimate (area ÷ boundary). "Closed contours" is only indicated, not proven.
- **The coloring flow's "New book from a description" dialog** still has a header that scrolls away (visible in `style-gallery-coloring.png`). It wasn't in this round's scope; it is a candidate for the same sticky treatment.
- **On desktop (≥ 1024 px)** the gallery grid keeps its own scroll area inside the dialog, as before. Phones and the 768 tablet have none.
- **No staging:** the real Supabase Storage policies, PostgREST and Auth are still **not validated**. The plan is R11.
- From before: the studio top bar overflows by about 3 px at 390 px.

### R15. Unresolved visual-quality item: Bold & Easy Coloring (recorded 2026-12-18)

- **Status: UNRESOLVED.**
  - Phase 1B is provisionally approved, and the Bold & Easy style **stays without an approved preview**. The gallery shows its placeholder.
  - **No further coloring image will be generated.** Calibration will be done systematically in the visual quality-control phase.
- **Kept, both:**
  - `bold-easy-coloring@v1` (rejected by a person);
  - `bold-easy-coloring@v1-r2` (failed the check).

  This covers the originals in `docs/pagewright-2/benchmark/`, the WebPs in `public/style-previews/`, and their manifest entries and history.
- **The thresholds in `src/lib/coloringCheck.ts` are preliminary.** They are expressed against the delivered pixels (1184×864), and must be calibrated against:
  1. **actual output resolution**: Flash 1184×864 against Pro 2K/4K. Pixel-based measures such as stroke width and tiny-area size must scale with it.
  2. **final physical page size**: trim size and DPI, so that a line or an area is judged at its printed size (mm), not in pixels.
  3. **target age group**: what counts as "tiny" or "too many areas" differs for ages 3–5 and adults.
  4. **coloring style**: Bold & Easy and Detailed Coloring need different line weights and complexity limits.
  5. **effective printed line thickness**: in mm on paper, after scaling to the page.
  6. **region complexity**: the count, size distribution and smallest colorable area, with fixtures labelled by people.
- **Not done here:**
  - the checker was **not weakened** to let the rejected benchmarks pass (both still fail, asserted by `tests/unit/coloring-check.test.mts`);
  - no part of Phase 1E was implemented.

### Next (round 2). Updated 2026-12-18

- Phase 1B is provisionally approved: **2 approved previews; Bold & Easy unresolved (R15)**.
- Local staging is prepared but no migrations have run: see `local-staging-plan.md`.

The list below is the original round 2 list, kept for the record.



1. Bold & Easy: accept that there is no preview for now, or authorize one more redraw with a stricter prompt (1 Flash request, about $0.04).
2. Staging: approve starting Docker Desktop and installing the Supabase CLI (R11 steps 1–2). Then approve the SQL 17/18 validation separately.
3. The remaining nine previews: not started.
4. Phase 1C: not started.
