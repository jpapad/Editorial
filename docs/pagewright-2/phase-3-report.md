# Pagewright 2.0 Phase 3: Professional Digital PDF Publishing

Status: **complete. Waiting for human visual and release-readiness review.** Nothing is committed, pushed or deployed (branch `pagewright-phase1a`, HEAD `4963d68`, no stash). There were zero paid AI calls, no new AI images, no new packages and no new font files were downloaded into the app. No production or remote Supabase access. No SQL migration was needed.

## 1. What a digital PDF is now

Before Phase 3, every PDF was the print raster: each page drawn as one 300 dpi picture. The text could not be selected or found, and a 12-page book weighed 35–70 MB. Phase 3 adds a separate **digital** export for books without print bleed. Print books (with bleed) keep the old print flow unchanged, including preflight, the saddle-stitch rule and the raster PDF.

Each page is written in drawing order as a **hybrid**:

| Written as real PDF content | Drawn as a picture in its place |
|---|---|
| Page colour, gradients (real axial shadings), photo/PNG pictures, rectangles and circles | Pen drawings, paint, erasers, SVG/line-art filtered stickers, private (token) pictures shown through the editor |
| **Text in the book's web fonts**: real, selectable, searchable glyphs with subset-embedded TrueType fonts and ToUnicode maps | Text the PDF can't set honestly: system fonts (Arial…), hollow or bent letters, missing glyphs. The dialog says how many text boxes were kept as pictures. Nothing is hidden or OCR'd. |

- **Text** is taken from Konva's own drawing calls: font, size, colour, transform, letter spacing and baseline. Where it lands in the PDF is therefore where the editor draws it.
  - Mixed emphasis (colour and weight) is kept per run.
  - Justified lines, which Konva sets word by word, get real space characters, so copied text keeps its spaces.
  - Faces come from the app's existing Google Fonts stylesheet, chosen with CSS weight matching.
  - Synthetic italic and bold are used only where the browser also synthesizes them.
- **Pictures** are fetched once per source and crop and stored once even when shown several times. They are never upscaled.
- **Two profiles:**

| Profile | Pictures | Drawn parts | Notes |
|---|---|---|---|
| **Standard digital** | ≤ 200 ppi at their largest shown size, JPEG q0.84 | 200 ppi | A JPEG that needs no reduction is kept byte-for-byte. |
| **High quality digital** | ≤ 400 ppi, q0.93 | 300 ppi | Originals are kept. |

  - Line art and transparency are always lossless PNG.
- **Metadata:** only what the user typed. Title, author and language (`/Lang`) are optional fields in the dialog, prefilled from the book's real title and author and from the detected language. Empty means absent: no author, ISBN, publisher or date is invented. No URLs, storage paths, signed links or ids.
- **Page count:** exactly the book's pages. There is no multiple-of-4 rule and no added blank pages in digital export.

### fontkit fixes (no new package)
PDFKit's font engine, fontkit 2.0.4, fails on the files browsers get from Google Fonts. Three narrow fixes are in `src/utils/fontkitFixes.ts`, each with a unit test:

1. **WOFF2 subsetting:** a crash on accented letters (`Offset is outside the bounds of the DataView`), and wrong bytes for other glyphs. Glyphs are now written from their outlines.
2. **Variable fonts:** Google serves *one* file for Alegreya 500 and 800 (and Literata 500 and 700). fontkit can't apply weights to WOFF2, which made 800 titles come out at the default weight. The WOFF2 is now rebuilt losslessly as TrueType (all 111 test glyphs identical), and the weight is applied from that.
3. **One embedded font per weight:** PDFKit merged weights that share a PostScript name. Each weight now gets its own embedded font.

### §5 polish
- **Smooth fades:** the Immersive text fade is now one real gradient instead of 16 stepped bands, in the editor, the preview and the PDF. The benchmark confirms PDF shadings and no bands.
- **Body text:** Immersive story text rose from the 18 pt floor (Phase 2.1) to 24 pt (art share 0.76 → 0.70, text margin 40 → 28). Classic is 23–24 pt. The age minimum is unchanged.
- **Light-edged art on dark themes:** Immersive puts framed pictures on a cream plate (`plate`, theme data). Nothing is recoloured, cut out or regenerated.
- **Long titles:** a 77-character Greek cover title sets at 41 pt within 540 pt. A long English title fits the Modern band.
- **Manual positions are kept:** a dedication moved by hand stays where it was put after a re-theme.

## 2. Export experience
The digital book opens **"Export digital PDF"** (Greek and English, keyboard and screen-reader labelled, fits a 390 px phone). Screenshots are in `benchmark/phase-3/screenshots/export-dialog-*`. The dialog has:
- a quality choice (Standard / High) with a one-line explanation each;
- the exact page count;
- **"Preview pages"**, which draws the final pages through the existing page preview and shows them as a strip;
- optional title, author and language;
- step-by-step progress (pictures → page n of N → writing the file);
- clear failure messages: a named page that could not be drawn, a picture that could not be loaded, or a generic "nothing was downloaded — try again". The technical error goes to the console only.
- After a successful export: the file name, size, page count, and the number of pages with real text.

The download uses a temporary link that is released after 60 s.

## 3. Benchmark (zero cost): `docs/pagewright-2/benchmark/phase-3/`
Same six benchmark pictures (sha-checked unchanged), the same three books as Phase 2.1, run on isolated local staging. Every PDF was **reopened by an independent reader**, Apple PDFKit via `tests/tools/pdf-verify.swift`, a macOS system tool (nothing installed). The reader extracted the text, searched it, measured the pages and rendered every page.

| Book (all 8.5 × 8.5 in = 612 × 612 pt) | Pages | Phase 2.1 | Phase 3 Standard | Phase 3 High |
|---|---|---|---|---|
| Storybook Classic (Greek) | 12 | 57.1 MB | **1.50 MB** | 9.46 MB |
| Immersive (Greek, long title, interlude removed) | **11** | 70.5 MB (12 pp) | **1.72 MB** | — |
| Modern Editorial + Coloring page (English, long title) | **7** | 34.8 MB (8 pp) | **1.01 MB** | — |
| Legacy free-page book (Arial text) | 11 | — | 1.66 MB | — |

The target was ≤ 10–15 MB. Standard pictures stay at their native 1024 px (1344 × 768 panorama), so nothing was reduced. The saving comes from not rasterizing whole pages. At 300 dpi, Standard and High are visually indistinguishable on the benchmark art (`full-res/pdf-el-classic-{standard,high}-05.png`). High is larger because it keeps the original PNG bytes.

**Text and fonts (all three themed books):**
- The extracted text matches the book word for word, including tonos, dialytika, « » — ; and spaces.
- The reader's search finds the Greek words (Λάμψης, πυγολαμπίδες, Βότσαλα, Τέλος) and the English ones (Glow Lantern, Pebble Creek, Color the little animal).
- Every font is a subset embedded with ToUnicode: Alegreya and Literata (Classic), Alegreya 500 and 800 (Immersive), Geologica ExtraBold and Didact Gothic (Modern).
- No link, storage path, signed URL or user id appears in any file. No preview guide pixels reach the pages.

**Fidelity:** each Classic page was compared with the editor's own drawing of it, as a mean grey difference at 400 px. The result is 0.5–4.4 out of 255 (limit 6). The differences are JPEG noise and anti-aliasing. See `fidelity-editor-vs-pdf-classic.png`.

**Other checks:** pictures keep their proportions (approved crops noted), N2, N4, N5 and N6 compositions hold, the coloring page is pure black on white with lossless PNG lines, and no theme colour leaks onto it. The legacy book exports with all 11 pages; its Arial words are drawn as pictures, and the dialog says so.

Artifacts:
- `pdfs/*.pdf`: the downloadable benchmark PDFs;
- `contact-sheet-{classic,immersive,modern-coloring,legacy-free-pages}.png`;
- `before-after-{classic,immersive,modern-coloring}.png`: Phase 2.1 next to Phase 3;
- `full-res/`: 300 dpi pages;
- `pages/`: every page as the reader renders it;
- `editor/`;
- `screenshots/`: the dialog in EN, EL, dark, light and mobile, plus the panels;
- `run.json`: sizes and fidelity.

## 4. Privacy (§7)
- Private pictures use the existing owner-checked path. The private-export staging test (30 checks) exports through the new dialog and confirms that the owner's PDF **contains the picture as an image** (no link) and that other users and share links remain redacted (SQL 22).
- Thumbnails in the dialog are in-memory images of the owner's own pages.
- The PDF metadata holds only the user's title, author and language.
- No SQL change, so SQL 17–23 are untouched; the SQL suite passes.

## 5. Validation

| Check | Result |
|---|---|
| tsc | 0 errors |
| ESLint (`src tests scripts`) | 0 errors, 2 warnings (both from before this phase) |
| i18n | OK (new dialog strings translated) |
| Unit | **57/57 files**; digital-pdf 51 checks, incl. Apple PDFKit reopen, Greek search, WOFF2, variable fonts |
| SQL (PGlite) | **219 PASS**, ALL PASSED |
| `next build` | OK |
| Staging: editorial benchmark | **133/133** |
| Staging: api / private-export / styles | 85 / 30 / 15, all pass |
| E2E (:3000) | **58/58 files (774 PASS)**; print/bleed flows unchanged (bleed warnings, print-readiness, A4/Letter test print) |

**SQL count reconciled (§9):** the suite has exactly **219 checks** (lines starting `PASS `). Phase 2's "220" came from `grep -c PASS`, which also counts the final `ALL PASSED` line. No SQL check was added or removed between Phase 2 and 2.1.

Passing mock and staging tests prove structure (text, fonts, sizes, privacy, layout rules). They do **not** prove that the art looks good. That is what the human review is for.

### 5a. Completion checks
- Staging stopped: 0 listeners on 25548, 24197, 3001 and 4599; the user's dev server is back on :3000.
- Env files unchanged (hashes `b9407e21af60786a` / `7d1d1a96f6d93543`).
- Branch and HEAD unchanged, no stash. Child-photo feature still disabled.
- Benchmark originals untouched (sha-checked). Phase 2.1 artifacts are read-only.
- Free disk space: 11 GB (above the 10 GB threshold). The Phase 3 benchmark folder takes about 193M.

## 6. Files (Phase 3)
- **New:**
  - `src/utils/digitalPdf.ts` (page plan, profiles, writer);
  - `src/utils/digitalPdfCapture.ts` (browser capture: text, pictures, drawn parts, fonts);
  - `src/utils/webFonts.ts` (CSS @font-face parsing and weight matching);
  - `src/utils/fontkitFixes.ts`;
  - `src/types/fontkit.d.ts`;
  - `src/components/studio/editor/DigitalExportDialog.tsx`;
  - `tests/unit/digital-pdf.test.mts`;
  - `tests/tools/pdf-verify.swift`;
  - `tests/fixtures/commissioner-greek.woff2` (the Greek subset of the app's own UI font, SIL OFL, 15 KB, a test fixture only).
- **Changed:**
  - `EditorShell.tsx`: the digital route for books without bleed, plus progress and errors;
  - `CanvasEditor.tsx`: node ids and layer names for capture, rectangle gradients;
  - `editorialLayouts.ts`: one-gradient scrim, plate mount;
  - `typography.ts`: `plate`, Immersive art share and margin;
  - `editorialPreview.ts`: gradients;
  - `kidFonts.ts`: the exported stylesheet URL;
  - `types/editor.ts`: `ShapeData.gradient`;
  - `i18n-el.ts`, `check-i18n.mjs`;
  - tests: `editorial-engine`, `browser-editorial` (now the Phase 3 benchmark), `browser-private-export`.

## 7. Limitations
- **Fonts at export:** the web fonts are fetched from Google Fonts at export time, the same files the editor already loads. Offline, the text falls back to pictures (reported in the dialog).
- **Old books:** books whose text is in system fonts (Arial; the legacy free-page books) export with that text as pictures, so it is not selectable. Choosing a theme or a web font makes it real text.
- **Font names:** embedded weights of one variable family share the PostScript name (e.g. `Alegreya-Regular` for both 500 and 800). The glyphs are the correct weight; only the font's name in a reader's font list is generic.
- **Drawings:** pen drawings, paint and erasers make that part, or the whole page if painted, a 200 or 300 ppi picture.
- **Print checks in the side panel:** the "Check before print" panel still lists print rules (e.g. KDP page multiples) for a digital book. They are informational there and do not block the digital export.
- **Continuity and review:** character continuity, the Bold & Easy style and the human picture reviews (1E) are unchanged limitations. Mock tests ≠ image quality.

## 8. Release readiness

**Blockers (must be resolved by a human before any production release):**
1. SQL 17–23 have run only on local staging. Production needs a reviewed migration run with rollback per `sql/README.md` (22 = private-share redaction is privacy-critical).
2. Human visual approval of the benchmark PDFs and the Phase 2.1 + 3 themes.
3. Human release-readiness sign-off. The whole Pagewright 2.0 work (1A–3) is uncommitted on `pagewright-phase1a` and needs review, commit and a PR. Main and PR #4 are untouched.

**Final checklist:**
- [ ] Open `benchmark/phase-3/pdfs/*.pdf` in Preview/Acrobat: select, copy and search Greek text; check the fonts list.
- [ ] Review the contact and before/after sheets and the full-res pages.
- [ ] Try the export dialog in EL and EN (Standard and High, the preview, metadata, a deliberately offline export).
- [ ] Confirm a print (bleed) book still goes through print preflight.
- [ ] Approve the SQL 17–23 production plan, with backups and rollback.
- [ ] Code review, then commit and PR (not done in this phase).
- Out of scope, by the brief: PDF/X, CMYK, spine, KDP and commercial print.

## 9. Human review
**STOP: waiting for human visual and release-readiness review.** No deployment, and no further phase was started.

## 10. Review follow-up: legacy PDF and metadata
- **Legacy PDF (`legacy-free-pages-standard.pdf`): nothing was lost in export. The missing content is intentional in the fixture.** The benchmark's legacy copy is built as Phase 1 left books (`legacyPages` in `tests/staging/browser-editorial.test.mts`):
  - the `title` and `dedication` pages (2–3) are created with no objects;
  - the cover holds only the N5 picture;
  - the closing page holds only the N1 picture.
  The titles and "Τέλος" exist only once a layout is applied (the themed books). Every object that is in the source appears in the PDF page by page: pictures, Arial words drawn as pictures, emphasis colours. New unit regressions: every visible object of the legacy page shapes reaches the PDF exactly once, and an empty page stays empty (nothing invented). No code change, so no PDF was regenerated.
- **The `edmxufm51r` prefix in the benchmark Title metadata is test data.** It is the run tag (`RUN = "ed" + Date.now().toString(36)`) that the test puts in its book titles so it can delete its own books afterwards.
  - In production, the PDF Title is the dialog's Title field: prefilled with the user's book title, editable, and omitted when empty.
  - The document info of all five PDFs is only Producer/Creator "PDFKit", CreationDate and Title. There are no UUIDs, book or user ids, links or storage paths (checked in the files).
  - New unit check: the info holds only these keys, with no subject, keywords or ids.
- Unit digital-pdf: 54/54.
