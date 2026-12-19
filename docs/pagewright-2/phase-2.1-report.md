# Pagewright 2.1: Professional Editorial Design & Visual Polish

Status: **complete. Waiting for human visual review.** Nothing is committed, pushed or deployed (branch `pagewright-phase1a`, HEAD `4963d68`). Zero paid AI calls. No new images were generated and no software was installed. Phase 3 has not been started.

## 1. What changed visually

The Phase 2 benchmark worked but looked technical. Phase 2.1 keeps the same engine (19 layout families, typesetter, checks) and adds **book themes**. A theme is a complete page design, chosen in one click and applied to the whole book.

| Weakness (Phase 2 audit) | What 2.1 does |
|---|---|
| Generic cover ("document header" band) | Covers are composed per theme. Classic sets a large title over the artwork in a soft mount. Immersive uses full-bleed art with the title on a fade. Modern puts the picture on top with a solid colour block below. The old band layout was redesigned. No author, ISBN or publisher is ever invented. |
| Excessive unused space | Themes set their own margins (Classic 30 pt, Immersive 0 pt, Modern 40 pt) and the share of the page given to art (Classic 70%, Immersive 76%, Modern 62%). The title page sits at the optical centre. The closing page gets a large vignette. |
| Undersized illustrations | Stacked layouts take the theme's art share. Framed art has a mount instead of extra margin. A unit test checks that Immersive art is larger than Classic, and that Classic is over 380 pt on an 8.5″ page. |
| Weak typographic hierarchy | Each theme has its own title and body faces and title scale (Literata/Alegreya, Alegreya on night blue, Didact Gothic/Geologica left-aligned). Cover titles are 1.15–1.35× larger. The dedication is set larger, in italics. |
| Arbitrary borders | Frames come only from the theme: a soft mount (Classic), none (Immersive), none (Modern). |
| Weak relationships between pages | One ornament per theme repeats on the title, dedication, interlude, text and closing pages: a thin terracotta rule (Classic), three gold dots (Immersive), a thin blue rule (Modern). Ornaments follow the text alignment. Paper colour and accents are the same on every page. |
| Plain opening and closing pages | Title page: ornament + title. Dedication: two ornaments. Closing: picture in a mount, "Τέλος", ornament. |

The N2, N4, N5 and N6 solutions from Phase 2 are kept: words below the picture, a one-page panorama, words above the picture, and a two-page spread. They are checked in both themes.

## 2. Theme architecture

- **Data, not code per book.** `BookDesign` (src/lib/typography.ts) gained an optional `layout` block: `{ margin, artShare, ornament: none|rule|dots, cover, coverTitleScale, scrim }`. The frame can now also be `mat`. Everything is stored in the existing `books.design` column. No SQL changes.
- **Themes** (`DESIGN_PRESETS`, ids unchanged for compatibility):
  - `classic-storybook` "Storybook Classic";
  - `immersive` "Immersive Picture Book";
  - `modern-clean` "Modern Editorial";
  - `coloring-plain` "Coloring Book" (black on white; the existing coloring margins and checks are unchanged);
  - `playful-rounded`.
- **Compatibility.** A design saved without `layout` resolves to the exact Phase 2 values (`DEFAULT_LAYOUT`), so existing books do not change. `cleanDesign` validates and clamps the stored block. Junk values are rejected (unit test).
- **Not tied to any story.** Layouts read only the content (title, words, art and its real size) and the theme. Nothing refers to Pip. The test runs every theme × every family × three art shapes × EL/EN.
- **Editor (Style tab).** Theme cards show a preview of the title font and the colours. Choosing a theme changes the book design. "Apply the theme to the book" re-lays out every page that already has a layout, **in one undo step**. The theme's cover composition is used only if the user ticks the checkbox for it.
- **Manual edits are protected.** A text box or picture the user moved by hand keeps its position and size. On a re-theme it takes the new theme's font and colour **only if** it still had a theme value. A colour or font the user chose by hand stays (`themeValues` + `applyLaidOut({ restyle })`, unit tests).
- **Bug fix along the way.** On two-page spreads, re-applying the theme replaced the text page with the picture page (Phase 2 bug). Now each page keeps its own half.
- `art_unsafe` applies only to print output: digital PDF pages are not trimmed.

## 3. Files changed in 2.1

- `src/lib/typography.ts`: `DesignLayout`, `DEFAULT_LAYOUT`, `layoutOf`, `themeValues`, the new themes, `cleanDesign`
- `src/lib/editorialLayouts.ts`:
  - theme margins and art share;
  - `mount`, `ornament`/`markX`, `scrim` (16 faint bands);
  - new covers (full-art with fade, framed with mount, redesigned band);
  - title, dedication and closing pages; ornament on text pages
- `src/lib/applyLayout.ts`: the `restyle` option (`Restyle`) in `applyLaidOut`/`planLayout`
- `src/lib/layoutQuality.ts`: `art_unsafe` print-only
- `src/components/studio/editor/DesignPanel.tsx`:
  - theme cards (radiogroup); the cover follows the theme;
  - "Soft mount"; checkbox for the theme's cover;
  - `reapply` with restyle and the spread fix
- `src/lib/i18n-el.ts`: Greek strings for the themes and the new options (6 obsolete strings removed)
- `tests/unit/editorial-engine.test.mts`: Phase 2.1 block (169 checks in the file)
- `tests/staging/browser-editorial.test.mts`: the 2.1 benchmark (95 checks)

## 4. Benchmark (zero cost)

All renders come from the **exported PDFs**: the page images are pulled out of the PDF itself, not the editor. The pictures are the existing Phase 1E originals (unchanged). The coloring page uses the app's own `ANIMAL_SVG` (stampLibrary.ts, not AI), rasterised in the test. The rejected Bold & Easy samples were **not** used.

- **Pip (EL), Storybook Classic**, 12 pages: cover, title page, dedication, N1–N6 (N6 as a spread), interlude, closing page.
- **Pip (EL), Immersive**: the same laid-out book re-themed in one step, with a hand-moved dedication. It stayed where the user put it and became cream on night blue.
- **Modern Editorial (EN)**, 8 pages: band cover, title page, N2, N4, N6 spread, **Coloring Book page** (`coloring.titled`), closing page.

Artifacts (`docs/pagewright-2/benchmark/phase-2.1/`):

| File | Contents |
|---|---|
| `before-after-phase2-classic-immersive.png` | Phase 2 vs Classic vs Immersive: cover, N2, N4, N5, N6, closing (the Phase 2 originals in `../phase-2/` are untouched) |
| `contact-sheet-classic.png` | all 12 PDF pages, Classic |
| `contact-sheet-immersive.png` | all 12 PDF pages, Immersive |
| `contact-sheet-modern-coloring.png` | 8 PDF pages, Modern Editorial + coloring page |
| `full-res/pdf-el-classic-{01,05,12}.png`, `full-res/pdf-el-immersive-{01,05,12}.png`, `full-res/pdf-modern-{01,07}.png` | full resolution: cover, N2, closing, coloring page |
| `pages/pdf-*.png` | every page at 1200 px; `pages/editor-en-*.png` editor previews |
| `screenshots/theme-picker-*.png` | theme choice (EN Classic/Immersive/Modern, EL light/dark) |
| `screenshots/theme-applied-immersive-en-light.png`, `panel-pages-overview-*` | after applying the theme; overview (light/dark) |
| `screenshots/panel-coloring-en-light.png`, `panel-check-*`, `*-mobile-390-*` | coloring page, checks, mobile |
| `run.json` | book ids, themes, PDF sizes, number of font requests |

## 5. Validation

| Check | Result |
|---|---|
| tsc | 0 errors |
| ESLint (src tests scripts) | 0 errors, 2 warnings that predate this phase |
| check-i18n | OK |
| Unit | 56/56 files (editorial-engine 169) |
| staging browser-editorial | **95/95** |
| staging api / private-export / styles | 85/85 · 29/29 · 15/15 |
| SQL | 219 PASS, 0 failed |
| Production build (`next build`) | OK |
| E2E (:3000) | 58/58 files, 774 PASS |

The benchmark checks:

- the PDF holds 12/12/8 pages;
- no preview guide appears in the PDF;
- 0 failed layout checks;
- the Greek text is kept word for word;
- story text is ≥18 pt;
- no invented author or ISBN;
- picture proportions are kept;
- quality reviews and states are unchanged;
- the AI mock counters are unchanged;
- 0 blocked outbound attempts (fonts are GET requests to Google Fonts only);
- no sideways scrolling at 390 px;
- the coloring page is only black lines on white;
- the test's books are deleted afterwards.

### 5a. Completion checks

- Staging is stopped (0 listeners on 25548/24197/3001/4599) and the :3000 dev server is running.
- .env.local `b9407e21af60786a` and .env.local.example `7d1d1a96f6d93543` are unchanged.
- Branch `pagewright-phase1a`, HEAD `4963d68`, main `a76f4df`; no stash.
- PHOTO_HERO is unset. Free disk space is 12 GB.
- Paid AI calls: 0 (the mock counters are unchanged).

## 6. Limitations (what is still visible)

1. **The Immersive fade** is made of stacked translucent bands. With 16 bands it is much smoother than 6, but on a bright sky a faint banding is still visible at full size. A true gradient needs gradient support in the renderer and the PDF export (Phase 3).
2. **Light-edged illustrations on dark paper.** Phase 1E art has a white or cream edge, so on Immersive pages it looks like a "photo with a border" rather than a picture that blends in. The solution is art that bleeds to the edge, or a theme-matched mount. It cannot be fixed without new images, which are prohibited.
3. **Resolution.** 1024 px art across a whole 8.5″ page gives about 120 ppi. That is a "to look at" warning for digital PDF and would not be acceptable for print.
4. The theme cover is applied to an existing cover only through the checkbox, so a user's cover choice is never overwritten without being asked.
5. A colour that a user picks by hand and that is exactly the same as a theme colour counts as a theme colour on a re-theme (rare).
6. Only the existing fonts (OFL, in kidFonts) are used. No new font was downloaded.
7. The PDFs are large (37–74 MB): raster export at full resolution. This was not changed in this phase.

## 7. Phase 3 requirements (not started)

- Gradient and texture fills in the renderer and PDF (true fade, paper texture).
- Art that bleeds to the edge or a matching background for dark themes; optional automatic mount colour from the picture.
- A vector or text-layer PDF (smaller files, selectable text); a print profile with bleed and CMYK.
- A user theme editor (saving their own themes).
- Page numbers and running heads per theme.

## 8. Human visual review

Approval is **pending**. Please look at the before/after sheet and the three contact sheets. Nothing has been marked as approved.
