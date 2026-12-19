# Pagewright 2.0 — Phase 2 plan: Professional Editorial Design Engine

> **Scope:** an additive editorial layer on top of the existing editor, aimed at high-quality **digital PDF** picture books and coloring books, in Greek and English. It is not a rewrite, and it adds no second book format, canvas or exporter.
> Branch `pagewright-phase1a`, all uncommitted. Zero paid AI calls.

## 1. What exists (reviewed in 2.1)

| Area | Where | What it already does | Phase 2 use |
|---|---|---|---|
| Page model | `src/types/editor.ts` | `BookPage`: `space` (pt), `objects` (stamp, shape, text in z-order), `background`, `isCover`, `isBlankBack`, `inColor`, `thumbnailDataUrl`. `TextData`: family, size, align, fill, `lineHeight`, `emphasis`, `lang`, `role` (`storyText`, `coverLayout`, `pageNumber`, `pageBackground`). | **Extended**: optional `editorial` on the page, optional `slot` and typography fields on objects. |
| Geometry | `src/utils/pageGeometry.ts`, `trimSizes.ts` | The canvas is the real trim in points plus optional 9 pt bleed. `SAFE_MARGIN_PT` is 36. Legacy pages (595×842) are converted trim-to-trim. | **Extended**: text margin, content box, gutter, unit conversions, effective ppi, preview scale, A4 and landscape trims. |
| Canvas | `src/components/editor/CanvasEditor.tsx` (Konva) | Renders the objects. Guides and grid are named `editor-overlay`, and `captureStage()` hides them in every export or thumbnail. Rich text with coloured words is drawn word by word. | **Extended**: one new text-rendering branch, only for text with the new typography fields; non-destructive image `crop`. |
| Picture-book layouts | `src/utils/pictureBookLayout.ts`, `pictureBookAssemble.ts` | Page kinds `full`, `framed`, `spot`, `spread`; calm-area word placement; front matter, end page and wrap cover; `fitFont`, which shrinks down to 11 pt with no warning. | **Kept** for the generator. The new layout library reuses its `cover` and `contain` geometry ideas, and never shrinks text below the readable minimum without saying so. |
| Covers | `coverGeometry.ts`, `coverTemplates.ts` | KDP wrap-around (print) with styles classic, band, framed, bold and ai; `role: "coverLayout"` objects are swapped on re-layout. | **Kept** for print. Phase 2 adds digital front-cover families as ordinary `isCover` pages. |
| PDF | `src/utils/pdfExport.ts` | Raster PNG per page (300 dpi) placed 1:1 with PDFKit in the browser; KDP bleed handling. | **Unchanged.** New layouts are ordinary objects, so they export through it. No selectable text yet (Phase 3). |
| Saving | `storage.ts`, `useBookAutosave.ts`, `versions.ts` | Autosave of `books.pages` (JSON) with an `updated_at` conflict check; versions keep page snapshots; undo is a full-snapshot history. | Page editorial metadata rides inside `pages`. The book design needs one new nullable column (sql/23). |
| Bible, Art Director, QC | `visualBible.ts`, `artDirection.ts`, `editorialGeometry.ts`, `qualityReview*.ts` | Palette and identity; storyboard frames (layout, text place, composition); image placement geometry and editorial findings (`edit.text_zone`, `edit.gutter`); review records per image. | **Inputs** to layout suggestions. Layout findings are kept **separate** from image reviews. |

## 2. Architecture decisions

1. **One book format.** A layout is a *function* that produces ordinary page objects (stamps, text, shapes) in the existing `BookPage`. The page records which layout produced which object, under `page.editorial` (the layout id, its version, parameters and the slot-to-object map). A book without `editorial` data is a legacy book and renders exactly as before.
2. **Layouts are versioned and pure.** `src/lib/editorialLayouts.ts` defines a registry of `LayoutFamily` objects (`id`, `version`, `category`, `slots`, `place(ctx)`). Each one is deterministic and has no I/O. Text measuring is passed in, as everywhere else in the code base.
3. **No silent overwrite.** Each object a layout places carries `slot`. When a layout is re-applied, an object whose geometry no longer matches what the layout placed (`editorial.placed[slot]`) is a **manual override**: it is kept, and the preview says so. The user can choose "reset to layout" per page.
4. **Non-destructive cropping.** `StampData.crop` (in source pixels) maps to Konva's native `crop`. The original `src` never changes. A crop is only proposed, and is shown and approved before it is applied.
5. **Typography is a style system, not a new renderer.**
   - `src/lib/typography.ts` defines `TextStyle` (family, weight, size, line height, letter spacing, paragraph spacing, alignment, colour, padding) and the `BookDesign` presets.
   - `src/utils/typeset.ts` is the **single** line-breaking function, used by both the canvas and the checks, so what is measured is what is drawn.
   - Legacy text keeps its existing rendering branch.
6. **The design is stored per book.** A new nullable `books.design jsonb` column holds the book design (sql/23, additive, existing RLS).
   - A missing column degrades the same way the print-settings columns already do (`isMissingPrintSettings`).
   - Pages keep resolved values, so a book renders the same whether or not the design loads.
7. **Layout QC is separate from image QC.** `src/lib/layoutQuality.ts` produces page findings (overflow, clipping, empty slot, contrast, distortion, ppi, safe area, gutter, missing art), computed live in the editor. Phase 1E image reviews and their human decisions are not touched. A layout change never invalidates an image approval, because a review is keyed by the image hash, and the layout does not change the image.
8. **Suggestions are deterministic.** `src/lib/layoutSuggestions.ts` reads the storyboard frame, the image size, the 1E findings (`edit.text_zone`, `edit.gutter`) and the trim. Each suggestion says what it is based on (automatic or heuristic), proposes a layout, and is **never applied without a preview and a click**.

## 3. Data model (all optional, additive)

```ts
// BookPage
editorial?: {
  layout: string;            // "pb.image-above", "cover.full-art", "coloring.full", …
  version: number;           // the layout family's version when applied
  params?: Record<string, string | number | boolean>;   // textPlace, artFit ("contain" | "cover"), …
  placed?: Record<string, { x: number; y: number; width: number; height: number }>;  // per slot, as placed
  content?: { text?: string; title?: string; subtitle?: string; author?: string; … };  // the words the slots hold
};
// PageObject (Placeable)
slot?: string;               // which layout slot placed it
// StampData
crop?: { x: number; y: number; width: number; height: number };   // source pixels; non-destructive
// TextData
fontWeight?: number; letterSpacing?: number; paragraphSpacing?: number; padding?: number; textStyle?: string;  // "body" | "title" | …
// books.design (sql/23): BookDesign
{ version, preset, styles: { title, subtitle, heading, body, caption, pageNumber }, colors: { background, ink, accent[] }, frame, margins }
```

## 4. Geometry

- **Units.** Points are canonical (`1 in = 72 pt`, `1 mm = 72/25.4 pt`). The module has helpers for pt↔mm↔in, pt↔px at a given dpi, preview scale, and effective ppi (image pixels ÷ placed inches).
- **Formats.** The existing KDP trims, plus A4 (595×842 pt, the legacy canvas), A4 landscape and US Letter landscape. Custom sizes are not supported today, and none is invented.
- **Zones.**
  - `trim`: where the paper is cut;
  - `safe`: trim inset by `SAFE_MARGIN_PT`;
  - `text`: safe inset by a text margin;
  - `content`;
  - optional `bleed`, only for print books (digital books have none, and nothing asks for one);
  - for a spread, the fold and a gutter band.
- **Guides.** These remain editor overlays named `editor-overlay`, so `captureStage()` never exports them. A unit test locks the name and the exclusion.

## 5. Layout families (initial set)

| Id | Family | Category |
|---|---|---|
| `pb.full-art` | A. Full-page illustration, text in an explicit safe panel | picture book |
| `pb.image-above` | B. Image above, text below | picture book |
| `pb.text-above` | C. Text above, image below | picture book |
| `pb.framed` | D. Framed illustration, independent typography | picture book |
| `pb.art-text-spread` | E. Illustration page and facing text page (two pages) | picture book |
| `pb.vignette` | F. Small vignette and breathing room | picture book |
| `pb.panorama` | G. Wide image across the page width, or the two pages of a spread | picture book |
| `pb.text-only` | H. Text-only page | picture book |
| `cover.full-art`, `cover.framed`, `cover.band` | Digital front covers (title, subtitle, author or publisher, series; editable text over separately stored art) | cover |
| `matter.title`, `matter.dedication`, `matter.copyright`, `matter.closing`, `matter.about`, `matter.series` | Front and back matter; editable fields, and nothing is invented | matter |
| `coloring.full`, `coloring.titled` | Coloring page with generous margins, optional title or instruction, optional page number | coloring |

## 6. Compatibility strategy

- Pages without `editorial` and text without the new fields render exactly as before. The existing render branch is unchanged, and tests check it.
- The book design is optional. Without it, the editor shows "no design applied" and nothing changes.
- The picture-book generator (`assemblePictureBook`) is unchanged. Its pages can be re-laid out later with the new families, which is an explicit action.
- No new exporter. PDF output is the existing raster path. The differences between preview and PDF are documented (§9).

## 7. Privacy

- Layouts reference images exactly as the page does. Private tokens are never resolved by a layout.
- Snapshots of pages with private pictures are never stored (2.0 fix).
- Benchmark assets are the existing benchmark PNGs, uploaded to **staging only** under a synthetic user.
- The design column holds no user content beyond style choices and colours.

## 8. Migration

`sql/23_book_design.sql` adds `alter table public.books add column if not exists design jsonb`, with a check that it is a JSON object of at most 64 KB.
- It is additive, nullable and idempotent, and the existing row-level policies cover it.
- It is applied to **native staging only**, with a snapshot first.
- It is not applied to production.

## 9. Acceptance criteria

1. **Geometry.** Formats (A4, Letter, square, portrait, landscape), zones, unit conversions and effective ppi are unit tested. Guides never reach exports.
2. **Layouts.** All 8 picture-book families, 3 cover families, 6 matter families and 2 coloring families are reusable, versioned and editable.
   - Applying or re-applying a layout keeps manual overrides.
   - Cropping is non-destructive and needs approval.
   - Aspect ratio is always preserved.
3. **Suggestions.** They are deterministic, explained and labelled automatic or heuristic. Nothing is applied without a preview and approval.
4. **Typography.** Greek (accents, dialytika, uppercase without accents), English, mixed text, punctuation, long words and paragraphs are tested.
   - Overflow is reported, never hidden by shrinking below the minimum for the age group.
   - Missing glyphs are reported from the fonts' declared Greek coverage.
   - Contrast is checked against WCAG ratios, and is labelled a heuristic over images.
5. **Design.** Book-level presets (styles and colours, the Bible palette as an option) are persisted. Existing books are unchanged until a design is applied explicitly.
6. **Covers and matter.** Real editable text over separately stored art. No invented names or legal text.
7. **Coloring.** Black outline on white, large margins, no distortion, no decorative extras. The 1E coloring checks are linked. The Bold & Easy samples stay rejected.
8. **Editor.** A layout panel offers page templates, apply with preview, batch apply with preview, per-page overrides, undo, and a thumbnails overview. It works in EL and EN, light and dark, mobile and desktop, and is accessible.
9. **QC.** Layout findings are separate from image reviews, and no image approval is lost to a layout change.
10. **Benchmark.** An 8–12 page draft from the existing Pip, Moss and Wren pictures (no regeneration) solves N2, N4, N5 and N6 by layout. It is labelled a draft, with screenshots in light, dark and mobile.
11. **PDF.** Legacy and new pages export; private pictures stay protected; share redaction is preserved. Limitations for Phase 3 are documented.
12. **Suite.** TS, ESLint, i18n, unit, SQL, staging, E2E and production build are all run, with honest counts.
