# Pagewright 2.0 — Phase 2 report: Professional Editorial Design Engine

> **Status: DONE. Stopped for human editorial review.** Phase 3 has not been started. The plan is in `phase-2-plan.md`. The milestone log (2.0–2.7) follows the summary sections.

**Branch:** `pagewright-phase1a`. No commits, pushes, merges, PRs or deployments. **Zero paid AI requests.** No production database, storage, auth, environment or credential changes. Staging only.

## 1. Executive summary

Pagewright now has an editorial design engine for digital PDF picture books, with Greek as a first-class language. It sits on top of the existing editor and does not replace it.

- **Layouts:** one book can use 19 versioned layouts:
  - 8 picture-book families, A–H;
  - 3 digital covers;
  - 6 front and back matter pages;
  - 2 coloring layouts.
- **How a layout is applied:** in a new **Book design** panel, always as preview → approve → apply.
- **What a layout creates:** ordinary editor objects (pictures, words, panels). So everything stays editable and undoable, is saved with the book, and is exported by the existing PDF path.
- **Book-level design:** presets, fonts with full Greek, minimum sizes by age, colours and frame. It is saved in a new nullable column `books.design` (sql/23, **staging only**).
- **Layout check:** words, margins, fold, glyphs, contrast, resolution, distortion and coloring rules. It is kept apart from the pictures' 1E quality reviews; a layout never changes a review.
- **Benchmark book:** a 12-page Greek draft and an 8-page English demo, built through the panel in a real browser from the existing Pip/Moss/Wren pictures. No picture was generated.
  - N2, N4, N5 and N6 are solved by layout alone.
  - It covers 7 picture-book families (A, B, C, D, E, G, H), a cover, a title page, a dedication and a closing page.
- **Security follow-up (2.0):** a second private-picture leak path (page snapshots) was found and fixed. The share-link fix (sql/22) remains a **production release blocker**: see `private-share-security-release-plan.md`.

## 2. Architecture decisions

1. **Layouts write editor objects, not a new renderer.**
   - A layout is a pure function: page size + book design + content + parameters → objects, notes.
   - Objects carry a `slot`, and the page records `editorial {layout, version, params, placed, content}`.
   - The canvas, undo, autosave, thumbnails and the raster PDF export work unchanged.
2. **One typesetter for preview, canvas, checks and PDF** (`src/utils/typeset.ts`).
   - It breaks by graphemes (Intl.Segmenter), so Greek accents never split.
   - It measures with the browser's real fonts. Unit tests use a deterministic measurer.
3. **Never silent.**
   - Text shrinks only down to the age minimum, and overflow is reported.
   - A crop is a non-destructive `crop` on the picture and needs explicit approval.
   - Missing fields become bracketed placeholders; nothing is invented.
4. **Manual edits win.**
   - A slot object the user moved counts as an override. It is kept when the page is laid out again or the style changes.
   - Reset is an explicit option.
5. **Suggestions are advice.** They are deterministic, based on the picture's shape and its stored 1E findings. Each one says what it rests on and never applies itself.
6. **Layout QC is separate from image QC.**
   - `layoutQuality.ts` findings are computed on demand and not stored.
   - `image_quality_reviews` is read only, to rest suggestions on findings; it is never written.
7. **Guides are preview-only.**
   - The editor's overlay is hidden by `captureStage`.
   - The panel's guides live in its own canvas. Measured in the exported PDF: 0 guide-coloured pixels.
8. **Additive storage.**
   - `books.design` is nullable; a null design means the book looks as it always did.
   - The app keeps saving when the column is missing, retrying without it, so it works before sql/23 is applied.

## 3. Reused components

- **Editor:** `EditorShell` (undo history, autosave, page selection), the Konva `CanvasEditor` (stamps, shapes, text; the editorial text branch was added, the legacy branches are untouched) and `captureStage`.
- **Export:** `pdfExport.ts`, unchanged.
- **Fonts:** `kidFonts.ts` FONT_OPTIONS and `ensureKidFonts()`. These are existing Google OFL faces with declared Greek coverage; **no font was added or downloaded into the repository**.
- **Geometry and formats:** `trimSizes.ts` (three formats added), `pageGeometry.ts` (zones added), `privateAssets.ts` (tokens, redaction).
- **Quality:** the 1E `Finding` model (`qualityReview.ts`) for layout findings; `qualityReviews.ts`, which gained read-only `loadFindingsByPicture()`.
- **UI:** `Card`, `Button`, `SegmentedControl`, `Toggle`, `MetaLabel`, the i18n system (`useT`, `i18n-el.ts`) and the theme tokens (light and dark).

## 4. Implemented layouts

**Picture-book families** (`src/lib/editorialLayouts.ts`):

| | Family | Options |
|---|---|---|
| A | Full-page illustration | words top or bottom; fit: cover or contain |
| B | Image above, text below | contain or cover |
| C | Text above, image below | contain or cover |
| D | Framed illustration | — |
| E | Illustration and text spread (2 pages) | picture left or right |
| F | Vignette | — |
| G | Full-width panorama | one page or two pages; words top or bottom |
| H | Text-only page | optional heading |

- **Covers:** full artwork, framed artwork, title band.
- **Matter pages:** title page, dedication, copyright, closing, about the author, series.
- **Coloring:** full page and titled.
  - Black on white, with a 0.6 in margin. The picture is never distorted.
  - The existing 1E coloring checks are untouched, and the Bold & Easy samples stay rejected.

**Applying layouts:**
- preview → notes → crop approval when needed → apply;
- several pages at once, with a per-page preview list;
- a page can be inserted with a layout;
- manual overrides are kept, with an explicit reset;
- undo works.

## 5. Typography system

- **Presets** (`src/lib/typography.ts`), made only from existing fonts with full Greek:
  - Classic storybook: Literata and Alegreya;
  - Playful rounded: Comfortaa and M PLUS Rounded;
  - Modern clean: Didact Gothic and Geologica;
  - Coloring book: black on white.
- **Roles:** title, subtitle, heading, body, caption, page number.
- **Minimum sizes by age:** body 18 / 14 / 11 pt for ages 3–5 / 6–8 / 9+. The panel never accepts a smaller body size.
- **The typesetter handles:**
  - Greek and English, mixed text, uppercase and accents;
  - paragraphs, letter and paragraph spacing, emphasis words;
  - long words, which are broken by character and reported.
- **Checks:**
  - **Missing glyphs** use declared font coverage, which is a fact from the font list, not a pixel inspection. Emoji and other scripts are flagged; line breaks are not. A false positive found in the benchmark was fixed.
  - **WCAG contrast** is exact on paper and panels, heuristic over pictures, and "not evaluated" when nothing was sampled.
- **Not claimed:** text inside the PDF is still part of a page picture. It is **not selectable or searchable**.

## 6. Template persistence

- **Per page:** `page.editorial` (layout id, version, params, placed slots, content) is in `books.pages` JSON and needs no migration.
- **Per book:** `books.design` (sql/23).
  - It is validated and clamped on read (`cleanDesign`).
  - The database caps it at 64 KB.
  - It is part of the autosave draft.
- **Shared books:** share links and the classroom RPCs are unchanged; they render pages only. Private-picture redaction (sql/22) and snapshot stripping (2.0) apply to editorial pages too.

## 7. Cover design

- A digital PDF front cover is **page 1**, laid out with a cover family. The title, subtitle, series and author are editable text over the separately stored picture.
- The title colour is chosen for contrast with the band or panel underneath.
- An empty title shows `[Title]` (in the reader's language, e.g. `[Τίτλος]`) with a warning.
- An empty author or series gets **no** line. Nothing is invented: no AI titles, names, publishers, ISBNs or copyright years.
- The print wrap cover (`CoverDesign`, with spine and back) is unchanged.
- Not a 3D mock-up.

## 8. Quality-control integration

- **Check tab:** runs the layout check over the whole book. It shows counts and every finding by page, with a "go to page" link. It never marks a book approved.
- **Suggestions** read the pictures' stored 1E findings (`edit.text_zone`, `edit.gutter`, manual answers) through RLS.
- **Proved on staging:** laying out the 12-page book left the six pictures' reviews **byte-identical** (md5 over id, state and findings, before and after).

## 9. Greek and English demonstrations

- **Greek book** (classic storybook, Literata/Alegreya, 12 pages). Every page as exported in the PDF: `benchmark/phase-2/pages/pdf-el-01…12.png`; contact sheet: `benchmark/phase-2/contact-sheet-el.png`.
- **English demo** (playful rounded, Comfortaa/M PLUS Rounded, 8 pages): `benchmark/phase-2/pages/pdf-en-01…08.png`. It includes the empty dedication showing `[Dedication]`.
- **Editor views** of each page: `benchmark/phase-2/pages/editor-el-*.png` and `editor-en-*.png`.

## 10. Editorial benchmark (draft)

**DRAFT for editorial review.** The pictures are the existing benchmark pictures, uploaded unchanged (sha recorded in `benchmark/phase-2/run.json`). The story words are short demonstration texts written for this benchmark, Greek and English; they are not final copy. The working title is the Story Bible's "Pip's Woodland" ("Το δάσος του Πιπ").

| Page | Content | Layout |
|---|---|---|
| 1 | Cover (N5) | Cover: title band |
| 2 | Title | Title page |
| 3 | Dedication | Dedication |
| 4 | N1 | A, full-page, words on top |
| 5 | N2 | **B**, image above, text below |
| 6 | N3 | D, framed |
| 7 | N4 | **G**, panorama on one page |
| 8 | N5 | **C**, text above, image below |
| 9 | Interlude | H, text-only |
| 10–11 | N6 | **E**, picture page + facing text page |
| 12 | Closing | Closing page, "Τέλος" |

| Problem | Solution |
|---|---|
| N2: words over Pip and the lantern | B keeps picture and words apart. The panel **suggested** B from N2's 1E `edit.text_zone` finding. |
| N4: panorama across the fold | G on one page: the whole wide picture, no fold to cross. |
| N5: effects in the text zone | C puts the words on the paper above the picture. The 1E heuristic missed N5, so this was a **manual** choice; nothing was suggested automatically. |
| N6: detail in the text area | E gives the picture its own page and the words the facing page. |

- **Before/after** (legacy PDF page vs. laid-out PDF page): `benchmark/phase-2/before-after-N2-N4-N5-N6.png`.
- **Check result** for the book: 0 failed, 3 to look at:
  - pages 4 and 10: 1024 px pictures at full page are 120 ppi, below the 150 ppi digital target;
  - page 7: the panorama reaches the trim without bleed.

  These are honest limits of the 1024 px drafts, not layout faults.

## 11. Screenshots

`docs/pagewright-2/benchmark/phase-2/screenshots/`:
- **Panel, English, light:** `panel-layout-suggestion-N2-en-light.png`, `panel-layout-N2-preview-en-light.png`, `panel-layout-N4-panorama-en-light.png`, `panel-cover-preview-en-light.png`, `panel-style-en-light.png`, `panel-check-en-light.png`, `panel-pages-overview-en-light.png`.
- **Dark:** `panel-check-en-dark.png`, `panel-pages-overview-en-dark.png`, `panel-style-el-dark.png`, `panel-check-el-dark.png`.
- **Greek UI:** `panel-layout-el-light.png`, `panel-pages-overview-el-light.png`.
- **Mobile (390 px, Greek):** `editor-mobile-390-el.png`, `panel-mobile-390-el.png`, `studio-mobile-390-el.png`.
- **Placeholder:** `panel-dedication-placeholder-en.png`.

## 12. Existing PDF compatibility

- **Legacy books:** a copy of the benchmark book with phase-1-style free pages (words over a full-page picture) exports to PDF as before. The PDF has 12 page pictures after the existing "add blank page" preflight fix. Its page renders are the "before" images.
- **Laid-out books:** export through the same raster path (one PNG per page). PDF pages measured: 2550×2550 px (300 ppi at 8.5 in) each.
- **Private pictures:** `browser-private-export` 29/29. The owner's PDF has no token, path, owner id or signed link. A collaborator's PDF has no private picture. Share-link data is redacted. **No private page snapshot is stored.**
- **Guides:** 0 guide-coloured pixels in the exported pages.
- **Preview vs. PDF:**
  - The panel preview and the canvas use the same typesetter and fonts. The PDF is a raster of the canvas, so line breaks match.
  - Differences:
    1. The preview draws private pictures as a grey "Private picture" box. The owner's canvas and PDF show the real picture.
    2. The preview is drawn at screen resolution.
    3. If the Google font request fails, both canvas and PDF fall back to the system face, and line breaks follow the fallback. That is the existing editor behaviour.

## 13. Migration results

- `sql/23_book_design.sql` (`books.design jsonb` + a size check) is **applied to native staging only**.
  - A snapshot was taken first (`08-before-23.dump`), and the migration was run twice to show it is idempotent.
  - Schema fingerprint: `3c7fa96f4f73615f` → `cdb487f121b67a8e`.
  - Included in `00_ALL.sql` (`npm run sql:all`: 24 files) and in the SQL README.
- **Not applied to production.** No production migration of any kind was run.
- **Compatibility:** with the column missing, saving retries without `design`. Books, share links and classroom RPCs need nothing new.

## 14. Actual test counts (2.7, this run)

| Suite | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errors |
| ESLint (`src tests scripts`) | 0 errors, 2 warnings that predate this phase (unused variables in two older tests) |
| i18n (`check:i18n`) | 0 missing (1933 keys) |
| Unit (`tests/run-unit.mjs`) | **56/56 files, 1543 PASS**. `editorial-engine` has 158 checks and `private-snapshots` has 14. |
| SQL (`tests/sql.test.mjs`, PGlite) | **220 PASS**, including the sql/23 checks |
| Production build (`next build`) | exit 0 |
| Staging `integration-api` | 85/85. The first attempt gave 83/85, because books left over from earlier runs of the new test were counted. They were removed, the new test now cleans up after itself, and the re-run passed. |
| Staging `egress-guard` | 22/22 |
| Staging `integration-bible` | 47/47 |
| Staging `integration-direction` | 54/54 |
| Staging `integration-quality` | 17/17 |
| Staging `integration-routes` | 55/55 (run ≥5 min after api) |
| Staging `browser-quality` | 21/21 |
| Staging `browser-private-export` | 29/29 |
| Staging `browser-styles` | 15/15 |
| Staging `browser-editorial` (new) | **66/66** |
| E2E (`tests/e2e/run.mjs`, against :3000 after staging stopped) | **58/58 files, 774 PASS** |
| Mock AI counters | Calls went only to the local mock (12, made by the existing suites). Paid calls: **0**. |

**Not run or skipped:**
- `tests/staging/expired-session.test.mjs` is skipped: it needs the staging stack reconfigured with a 20 s JWT expiry, which is outside this phase.
- No vision reviewer exists, so there is no automatic visual-consistency test.

## 15. Known limitations

- **PDF text** is part of each page picture, so it is not selectable, searchable or accessible to screen readers. PDFs are large (about 54 MB for 12 pages at print resolution).
- **Saddle-stitch preflight:** the existing export check requires a page count that is a multiple of 4, even for a digital PDF. The benchmark was planned at 12 pages for that reason.
- **Fonts** are fetched at runtime from Google Fonts, as before. Staging browser tests allow GET requests to fonts.googleapis.com and fonts.gstatic.com only. Without network access the system fallbacks apply and line breaks change.
- **Glyph coverage** is declared, not inspected. Contrast over pictures is not sampled in the panel ("not evaluated" unless the area under the words is a solid paper or panel colour).
- **Benchmark resolution:** 1024 px pictures at full page give 120 ppi, which is flagged honestly. Print would need the 2K/4K finals.
- **Suggestions** can only see what the 1E review recorded. N5's effects were not detected, so N5 was laid out by hand. The gutter hint is weak.
- **Panel finding details** (the engine's measured numbers) are in English under the Greek explanation.
- **Book design** changes are saved, but not part of the undo history. Page layout changes are undoable.
- **Two-page families** are applied one page at a time. Batch apply is offered for one-page story and coloring families only.
- The print wrap cover (spine and back) has no editorial families yet.

## 16. Remaining deployment blockers

1. **sql/22 (private share redaction)** must reach production together with sql/17 (private pictures) and the code that uses them. The order and validation are in `private-share-security-release-plan.md`. This is an explicit release blocker.
2. **sql/17–23** are applied on native staging only. A production migration needs its own approval, a backup and the validation plan.
3. **No hosted staging:** Vercel Preview shares the production Supabase project. Hosted validation waits for an isolated environment.
4. **Everything is uncommitted** on `pagewright-phase1a`. Review, commit and PR need your approval.
5. **Bold & Easy coloring** (R15) is still rejected, and F6 has not been retried. Both are unchanged in this phase.

## 17. Recommendations for Phase 3

1. **Vector or text PDF output:** real text in the PDF (embedded OFL fonts, selectable, searchable, tagged for accessibility), with the pictures kept as images. This would also make files much smaller.
2. **Digital-PDF export profile:** no saddle-stitch page-count rule for screen PDFs; optional bookmarks and a table of contents.
3. **Self-hosted book fonts:** after licence review, so the editor and export don't depend on Google at runtime.
4. **Contrast sampling over pictures** in the panel, using the canvas pixels under the text box.
5. **Print wrap cover families** (back cover copy and spine typography, without invented details), and a print profile with bleed and gutter.
6. **Better review inputs** for suggestions: vision-assisted region detection, with human confirmation.
7. **Higher-resolution finals** for any page set full-bleed in print.

## Milestone log

### 2.0: Pre-flight and security follow-up (done)

- **Phase 1E production build.** It had **not** been run in 1E, so it was run now with `next build`. Next 16 builds into `.next/`, separate from `next dev`'s `.next/dev`, so the user's dev server kept running. **Exit 0.** All routes compiled, with no errors. Free disk afterwards: 12 GB.
- **Earlier behaviour.** The full 1E suite, run just before (unit, SQL, staging, E2E), all passed (`phase-1e-report.md`). The staging private-export test was re-run in 2.0.
- **Private share review.** See `private-share-security-release-plan.md`.
  - **Correction to 1E:** the share-link disclosure does **not** exist in production. The private-picture feature, its bucket (sql/17) and its tokens are not on `main` (checked with `git grep` against `main`). It is a release-ordering blocker.
  - **New finding, B:** a page snapshot (`thumbnailDataUrl`) of a page showing a private picture was stored with the book, and every collaborator reads the book row. Community templates would have published it too.
    - **Proved on staging:** the stored snapshot (122×158) was 86% the private test picture's pixels.
    - **Fixed narrowly** with `withoutPrivateSnapshots()` and `redactPrivate()` in `privateAssets.ts`, used by `saveBook`, `createBook` and the cover, and by template publishing (`cleanPages`, `templateThumbnail`).
    - **After the fix:** 0 private-page snapshots are stored, and the 3 ordinary ones are kept.
  - **Tests:**
    - `tests/unit/private-snapshots.test.mts`: 14/14;
    - `tests/staging/browser-private-export.test.mts`: 29/29, with a new check that failed before the fix and passes after it. The test now also waits for the autosave that follows an export, as a real session would.
  - **Still an explicit production release blocker.** No production migration, no access to live records, no commit, no branch.

### 2.1: Architecture and page geometry (done)

- **Plan:** `phase-2-plan.md`. It covers the existing editor, decisions, data model, compatibility, privacy, migration and acceptance.
- **Formats** (`trimSizes.ts`):
  - added A4 (595×842 pt, the legacy canvas size), A4 landscape and US Letter landscape;
  - added `trimOrientation()`;
  - the existing KDP trims are unchanged.
- **Units** (`src/utils/units.ts`): pt↔mm↔in↔px, effective ppi (crop-aware), preview scale and formatted lengths.
- **Zones** (`pageGeometry.ts`):
  - `pageZones()` nests canvas ⊇ trim ⊇ safe ⊇ text;
  - the gutter band exists only for a facing page (`side`). Digital books have no bleed and no gutter, and nothing asks for them.
  - Helpers: `rectInside`, `rectsOverlap`, `objectRect`.

### 2.2: Editorial layout templates (engine done)

- **Families** (`src/lib/editorialLayouts.ts`):
  - **8 picture-book families, A–H:** full-art, image-above, text-above, framed, art-text-spread, vignette, panorama, text-only;
  - **3 digital covers** and **6 front/back-matter pages** (built in 2.4, same file);
  - **2 coloring pages** (built in 2.5).
  - Each family is versioned and pure, and writes `page.editorial` (layout, version, params, placed slots, content).
- **Pictures:**
  - always keep their proportions;
  - "cover" fit is a **non-destructive `crop`** on the stamp, noted as needing approval;
  - "contain" never crops.
- **Words:**
  - set by the shared typesetter, from the style size down to the **age minimum and never below**;
  - overflow is reported.
- **Applying** (`src/lib/applyLayout.ts`): content is read back from the page, so text edited on the canvas survives.
  - Kept: the user's own objects and page numbers. Slot objects the user moved count as **manual overrides** and are kept, not duplicated.
  - Reset is an explicit option.
  - A two-page family inserts the facing page and renumbers the book.
  - A picture of unknown size is never laid out.
- **Suggestions** (`src/lib/layoutSuggestions.ts`):
  - deterministic, from the picture shape (exact), 1E `edit.text_zone` and `edit.gutter` (heuristic or manual), and people's answers;
  - each one says what it rests on, and always requires approval.
- **Layout checks** (`src/lib/layoutQuality.ts`), kept apart from image reviews:
  - overflow, long words, clipped or unsafe text, fold, age minimum size;
  - missing glyphs, from declared font coverage;
  - WCAG contrast: exact on paper or panel, heuristic over pictures, "not evaluated" when nothing was sampled;
  - distortion and resolution, with digital and print bars;
  - missing art;
  - coloring rules: white background, black text, margins.
- **Tests:** `tests/unit/editorial-engine.test.mts` **153/153**. It includes the benchmark cases N2, N4, N5 and N6 as suggestion tests. N5 gets **no** automatic suggestion, because the 1E heuristic missed it, and nothing is invented.

### 2.3: Typography engine and book design (done)

- **Typesetter** (`src/utils/typeset.ts`): one pure line breaker, used by the canvas, the layout engine and the checks.
  - Splits text into graphemes (`Intl.Segmenter`), so Greek accents and combining marks stay together.
  - Handles mixed Greek and English, paragraphs, letter spacing, paragraph spacing and emphasis words.
  - A word wider than the box is broken by character and **reported** (`brokenWords`).
  - `fitSize` shrinks only down to a minimum given by the caller, and says whether the text fits.
- **Book design** (`src/lib/typography.ts`):
  - Versioned `BookDesign`: text styles by role, paper, ink, accent and panel colours, frame, text margin.
  - **4 presets** made only from fonts already in `kidFonts.ts` (Google Fonts, OFL; Greek coverage declared there). No new font was downloaded.
  - Minimum readable sizes by age: 3–5 body 18 pt, 6–8 body 14 pt, 9+ body 11 pt.
  - Accent colours can come from the story bible (hex values only).
  - WCAG contrast helpers.
  - Glyph check from **declared** font coverage. Emoji are flagged.
  - `cleanDesign` validates and clamps a stored design.
- **Storage:** `sql/23_book_design.sql` adds `books.design jsonb` (null or an object, at most 64 KB).
  - Applied **to staging only**, after snapshot `08-before-23.dump`, and run twice to show it can be re-run. Schema fingerprint is now `cdb487f121b67a8e`.
  - SQL tests: 7/7 new checks pass.
  - The app still saves when the column is missing (retries without it), so older databases keep working.
- **Canvas:** text with an editorial style is drawn with the shared typesetter, so the preview and the PNG used for the PDF match.
  - Older text objects keep the old Konva path, unchanged.
  - Picture crops are drawn on the canvas, except for private pictures.
- **Not claimed:** PDF text is still a picture inside the PDF, so it cannot be selected or searched (see Phase 3 limits).

### 2.4: Cover and front/back matter (engine done)

- **Covers:** full-art, framed and band.
  - The title is editable text on top of separately stored artwork.
  - The text colour is chosen for contrast with the band or panel underneath.
  - Not a 3D mock-up.
- **Front and back matter:** title page, dedication, copyright, closing, about the author, series.
  - Empty fields show **bracketed placeholders** such as "[Author name]".
  - Nothing is generated or invented: no AI titles, names, publishers or copyright years.
  - A missing title or empty matter page appears as a layout note.

### 2.5: Editor integration (done)

- **Book design panel** (`src/components/studio/editor/DesignPanel.tsx`, `editorialPreview.ts`), opened from a new top-bar toggle. It has four tabs:
  - **Layout:** kind of page, family, options, content fields, suggestions, a live preview with guides, notes, crop approval, reset of manual items, apply, insert as a new page, and apply to several pages with a per-page preview;
  - **Style:** preset, fonts with full Greek only, body size (never below the age minimum), colours, frame, and re-apply to laid-out pages;
  - **Check:** the layout check for the whole book;
  - **Pages:** an overview with live renders.
- **Integration:**
  - each change records an undo step;
  - `design` is in the autosave draft;
  - reviewers get a read-only panel;
  - placeholders appear in the reader's language (`LayoutInput.translate`).
- **i18n:** about 135 Greek strings. `check:i18n` now also scans the layout and preset files.
- **Mobile overflow** (from 1E), fixed narrowly with phone-only (`max-md`) classes:
  - the editor top bar scrolls inside itself;
  - the studio header wraps;
  - the "continue" hero stacks;
  - the library grids use 2 columns.

  Measured at 390 px: studio and editor are 0 px wider than the screen (they were +416 and +708 px). Desktop is unchanged.
- **Fixed during 2.5/2.6:**
  - the glyph check counted line breaks as missing glyphs;
  - the framed layout now gives the picture what the words leave;
  - the dedication is set at subtitle size.

### 2.6: Real-asset editorial benchmark (done)

See §10. `tests/staging/browser-editorial.test.mts`:
- uploads the six benchmark pictures unchanged and records their 1E replay findings;
- exports the legacy copy;
- lays out the Greek and English books in the panel;
- checks what was saved, exports, and extracts the PDF page pictures;
- takes the screenshots;
- removes its books and review rows afterwards.

Network: loopback, plus GET requests to Google Fonts (132 requests). 0 other outside requests. 0 paid calls.

### 2.7: Final validation (done)

See §14. Staging was stopped with its data kept (0 staging listeners). The user's `npm run dev` on :3000 is back.

**Completion checks (2026-12-19):**
- Staging is stopped with its data kept. Listeners on 3001, 4599, 25548 and 24197: 0.
- `.env.local` hash is `b9407e21af60786a` and `.env.local.example` is `7d1d1a96f6d93543`; both unchanged.
- Branch `pagewright-phase1a`, HEAD `4963d68`, main `a76f4df`; both untouched.
- No stash, commit, push, merge, PR or deployment.
- `NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO` is not set, so the child-photo feature stays off.
- 13 GB of disk is free, above the 10 GB floor.
- Zero paid AI calls.

**STOPPED FOR HUMAN EDITORIAL REVIEW. Phase 3 has not been started.**
