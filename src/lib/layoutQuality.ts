// Layout quality (phase 2): checks of how a page is SET — words, boxes,
// placement, contrast, picture scale — kept apart from the phase-1E image
// reviews (which judge the picture itself and hold people's decisions). A
// layout change never touches an image review. Pure: the browser passes the
// text measurer, the pictures' natural sizes and, optionally, a sampler of
// the picture's brightness under a box.

import type { Finding } from "@/lib/qualityReview";
import type { BookPage, PageObject, PageSpace, StampData, TextData } from "@/types/editor";
import { objectRect, pageZones, rectInside, rectsOverlap, type Rect } from "@/utils/pageGeometry";
import { typeset, type Measure } from "@/utils/typeset";
import { effectivePpi } from "@/utils/units";
import { contrastFromLuminance, contrastNeeded, luminance, MIN_SIZE, uncoveredCharacters, blend, type AgeGroup } from "@/lib/typography";
import { tokenId } from "@/utils/privateAssets";

export interface LayoutCheckInput {
  page: BookPage;
  space: PageSpace;
  age: AgeGroup;
  measure: Measure;
  /** Natural size of each picture by src, when known. */
  sizes?: Record<string, { width: number; height: number } | undefined>;
  /** The page faces another across a fold (print spreads). */
  side?: "left" | "right";
  /** Mean relative luminance (0–1) of what is drawn under a box (pictures and background), when the browser can sample it. */
  sampleLuminance?: (r: Rect) => number | null;
  /** Digital PDF (default) or print: the resolution bar differs. */
  output?: "digital" | "print";
}

const f = (code: string, result: Finding["result"], severity: Finding["severity"], method: Finding["method"], message: string, evidence?: Record<string, unknown>, hard = false): Finding => ({ code, category: "editorial", result, severity, method, message, ...(evidence ? { evidence } : {}), ...(hard ? { hard } : {}) });

const isEditorialText = (t: TextData) => t.textStyle !== undefined || t.paragraphSpacing !== undefined || t.letterSpacing !== undefined || t.padding !== undefined || t.verticalAlign !== undefined || t.fontWeight !== undefined;

/** Resolution bars (ppi at the placed size): digital PDF pages are read on screens and printed at home. */
/** The least distance of words from the edge of a digital PDF page (0.25 in: home printers' own margin). */
export const DIGITAL_TEXT_MARGIN_PT = 18;

export const PPI = { digital: { fail: 100, warn: 150 }, print: { fail: 150, warn: 300 } } as const;

export function checkLayout(input: LayoutCheckInput): Finding[] {
  const { page, space } = input;
  const z = pageZones(space, input.side ? { side: input.side } : {});
  // A digital PDF page is never trimmed: words only need a reading margin (and room for a home printer's own margin).
  const readable = pageZones(space, { safeMarginPt: DIGITAL_TEXT_MARGIN_PT, ...(input.side ? { side: input.side } : {}) }).safe;
  const out: Finding[] = [];
  const visible = page.objects.filter((o) => !o.hidden);
  const coloring = Boolean(page.editorial?.layout.startsWith("coloring."));

  // ---- Words
  for (const o of visible) {
    if (o.kind !== "text") continue;
    const t = o;
    const label = t.slot ?? t.textStyle ?? "text";
    const rect = objectRect(t);
    const placeholder = /^\[[^\]]*\]$/.test(t.text.trim());
    if (!t.text.trim() || placeholder) {
      out.push(f(`layout.empty_text.${t.id}`, "warning", "major", "automatic", placeholder ? `The ${label} still holds its placeholder "${t.text.trim()}" — write it or remove the box.` : `An empty ${label} box.`, { object: t.id, slot: t.slot }));
      continue;
    }
    if (isEditorialText(t)) {
      const set = typeset(t.text, t.emphasis ?? [], { fontFamily: t.fontFamily, fontSize: t.fontSize, fontWeight: t.fontWeight, italic: t.italic, letterSpacing: t.letterSpacing, lineHeight: t.lineHeight, paragraphSpacing: t.paragraphSpacing, padding: t.padding, align: t.align }, t.width, input.measure);
      if (set.height > t.height * Math.abs(t.scaleY) + 0.5) out.push(f(`layout.text_overflow.${t.id}`, "failed", "major", "automatic", `The words need ${Math.round(set.height)} pt but their box is ${Math.round(t.height)} pt tall — the last lines would run out of it.`, { object: t.id, needed: Math.round(set.height), box: Math.round(t.height) }));
      if (set.brokenWords.length) out.push(f(`layout.long_word.${t.id}`, "warning", "minor", "automatic", `A word is wider than its line and is broken mid-word: ${set.brokenWords.slice(0, 3).join(", ")}.`, { object: t.id, words: set.brokenWords.slice(0, 6) }));
    }
    // Clipped by the page edge (automatic), or outside the safe area (automatic warning).
    if (!rectInside(rect, z.trim)) out.push(f(`layout.text_clipped.${t.id}`, "failed", "critical", "automatic", "Words run past the edge of the page — they will be cut off.", { object: t.id, box: rect, trim: z.trim }, true));
    else if (t.role !== "pageNumber" && !rectInside(rect, (input.output ?? "digital") === "print" ? z.safe : readable)) out.push(f(`layout.text_unsafe.${t.id}`, "warning", "major", "automatic", (input.output ?? "digital") === "print" ? "Words sit outside the safe area, too close to the edge." : "Words sit closer than 0.25 in to the page edge — hard to read, and cut off by home printers.", { object: t.id, box: rect, safe: (input.output ?? "digital") === "print" ? z.safe : readable }));
    if (z.gutter && rectsOverlap(rect, z.gutter)) out.push(f(`layout.text_gutter.${t.id}`, "warning", "major", "automatic", "Words reach into the fold of the spread.", { object: t.id }));
    // Readable size for the age.
    const role = t.textStyle ?? (t.role === "pageNumber" ? "pageNumber" : "body");
    const min = MIN_SIZE[input.age][role];
    const size = t.fontSize * Math.abs(t.scaleY);
    if (size < min - 0.01) out.push(f(`layout.min_size.${t.id}`, "warning", "major", "automatic", `${Math.round(size * 10) / 10} pt is below the readable minimum for ${role} text at ages ${input.age} (${min} pt).`, { object: t.id, size, min }));
    // Glyphs the font doesn't declare.
    const missing = uncoveredCharacters(t.text, t.fontFamily);
    if (missing.length) out.push(f(`layout.missing_glyphs.${t.id}`, "failed", "major", "automatic", `The font doesn't cover ${missing.slice(0, 8).join(" ")} — they would print in a fallback face. (From the font's declared coverage.)`, { object: t.id, characters: missing.slice(0, 20), font: t.fontFamily }));
    // Contrast: against solid colour exactly, against a picture by sampling (heuristic).
    const under = colourUnder(page, visible, t, rect);
    if (under.kind === "solid" && under.colour) {
      const fg = luminance(t.fill);
      const bg = luminance(under.colour);
      if (fg !== null && bg !== null) {
        const ratio = contrastFromLuminance(fg, bg);
        const need = contrastNeeded(size, t.fontWeight);
        if (ratio < need) out.push(f(`layout.contrast.${t.id}`, "warning", "major", "automatic", `Contrast ${ratio.toFixed(1)}:1 against the paper/panel — ${need}:1 is the minimum for this size (WCAG AA).`, { object: t.id, ratio: Math.round(ratio * 10) / 10, need }));
      }
    } else if (under.kind === "picture") {
      const lum = input.sampleLuminance?.(rect);
      const fg = luminance(t.fill);
      if (lum === null || lum === undefined || fg === null) out.push(f(`layout.contrast.${t.id}`, "not_evaluated", "minor", "not_evaluated", "Words sit on a picture and its colours under them weren't sampled — check by eye that they read clearly.", { object: t.id }));
      else {
        const ratio = contrastFromLuminance(fg, lum);
        const need = contrastNeeded(size, t.fontWeight);
        out.push(f(`layout.contrast.${t.id}`, ratio < need ? "warning" : "passed", ratio < need ? "major" : "info", "heuristic", ratio < need ? `Words over the picture: about ${ratio.toFixed(1)}:1 against its average colour there (heuristic — a busy picture can read worse) — add a panel or move them.` : `Words over the picture: about ${ratio.toFixed(1)}:1 against its average colour there (heuristic). Check by eye on busy parts.`, { object: t.id, ratio: Math.round(ratio * 10) / 10, need }));
      }
    }
  }

  // ---- Pictures
  const pictures = visible.filter((o): o is StampData => o.kind === "stamp" && !o.isFrame && o.label !== "glow" && o.role !== "pageBackground");
  for (const s of pictures) {
    if (!s.src) {
      out.push(f(`layout.missing_art.${s.id}`, "failed", "critical", "automatic", "A picture box with no picture.", { object: s.id }, true));
      continue;
    }
    if (tokenId(s.src)) {
      out.push(f(`layout.art_private.${s.id}`, "not_evaluated", "info", "not_evaluated", "A private picture: only its owner sees it, so its scale isn't checked here.", { object: s.id }));
      continue;
    }
    const nat = input.sizes?.[s.src];
    if (!nat) {
      out.push(f(`layout.art_unmeasured.${s.id}`, "not_evaluated", "minor", "not_evaluated", "The picture's own size isn't known yet, so its resolution and proportions weren't checked.", { object: s.id }));
      continue;
    }
    const src = s.crop ?? { x: 0, y: 0, width: nat.width, height: nat.height };
    const shown = Math.abs(s.width * s.scaleX) / Math.abs(s.height * s.scaleY);
    const own = src.width / src.height;
    const distortion = Math.abs(shown / own - 1);
    if (distortion > 0.01) out.push(f(`layout.distortion.${s.id}`, "failed", "major", "automatic", `The picture is stretched ${Math.round(distortion * 100)}% out of its own proportions.`, { object: s.id, shown: Math.round(shown * 1000) / 1000, own: Math.round(own * 1000) / 1000 }, true));
    const rect = objectRect(s);
    const vis: Rect = { left: Math.max(rect.left, 0), top: Math.max(rect.top, 0), right: Math.min(rect.right, space.width), bottom: Math.min(rect.bottom, space.height) };
    if (vis.right > vis.left && vis.bottom > vis.top) {
      const ppi = effectivePpi(nat, { width: rect.right - rect.left, height: rect.bottom - rect.top }, s.crop);
      const bar = PPI[input.output ?? "digital"];
      const result = ppi < bar.fail ? "failed" : ppi < bar.warn ? "warning" : "passed";
      out.push(f(`layout.resolution.${s.id}`, result, result === "passed" ? "info" : "major", "automatic", `${Math.round(ppi)} ppi at its size on the page (${input.output ?? "digital"} PDF: ${bar.warn}+ wanted, below ${bar.fail} not usable).`, { object: s.id, ppi: Math.round(ppi) }));
    } else out.push(f(`layout.missing_art.${s.id}`, "failed", "major", "automatic", "The picture lies entirely off the page.", { object: s.id }));
    // A picture inside the page (not edge to edge on purpose) that crosses the safe line.
    // Print only: a digital PDF page is never trimmed, so how close a picture comes to the edge is the theme's design choice.
    if (input.output === "print" && !s.pastMargin && !rectInside(rect, z.safe)) out.push(f(`layout.art_unsafe.${s.id}`, "warning", "minor", "automatic", "The picture crosses the safe line — something at its edge may be trimmed or too close to the edge.", { object: s.id }));
    if (z.gutter && rectsOverlap(rect, z.gutter)) out.push(f(`layout.art_gutter.${s.id}`, "needs_human", "minor", "manual", "The picture reaches the fold: check by eye that no face or key object sits in it.", { object: s.id }));
  }
  if (page.editorial && ["pb.full-art", "pb.image-above", "pb.text-above", "pb.framed", "pb.vignette", "pb.panorama", "cover.full-art", "cover.framed", "cover.band", "coloring.full", "coloring.titled"].includes(page.editorial.layout) && !pictures.some((p) => p.slot === "art") && !(page.editorial.params?.part === "text")) {
    out.push(f("layout.missing_art", "failed", "major", "automatic", "This layout has a place for a picture, but there is none on the page."));
  }

  // ---- Coloring pages: black on white, nothing competing with the outlines.
  if (coloring) {
    const bg = page.background?.color ?? "#ffffff";
    if ((luminance(bg) ?? 1) < 0.95 || page.background?.image || page.background?.gradient) out.push(f("layout.coloring_background", "failed", "major", "automatic", "A coloring page must be white behind the outlines.", { background: page.background }));
    for (const o of visible) {
      if (o.kind === "text" && (luminance(o.fill) ?? 1) > 0.05) out.push(f(`layout.coloring_text_colour.${o.id}`, "failed", "major", "automatic", "Words on a coloring page must be black.", { object: o.id, fill: o.fill }));
      if (o.kind === "shape" && !o.slot) continue;
      if (o.kind === "shape") out.push(f(`layout.coloring_decor.${o.id}`, "warning", "minor", "automatic", "A decorative shape on a coloring page.", { object: o.id }));
    }
    const cz = pageZones(space, { safeMarginPt: 36 });
    for (const s of pictures) if (!rectInside(objectRect(s), cz.safe)) out.push(f(`layout.coloring_margin.${s.id}`, "warning", "major", "automatic", "The outline picture comes closer than 0.5 in to the edge — keep a wide white margin.", { object: s.id }));
  }
  return out;
}

/** What is drawn under a text box: a solid colour we can compute exactly, or a picture we can only sample. */
function colourUnder(page: BookPage, objects: PageObject[], text: TextData, rect: Rect): { kind: "solid"; colour: string | null } | { kind: "picture" } {
  const index = objects.indexOf(text);
  const below = objects.slice(0, index).reverse();
  for (const o of below) {
    const r = objectRect(o);
    if (!rectsOverlap(r, rect)) continue;
    if (o.kind === "shape" && o.shapeKind === "rectangle" && rectInside(rect, r, 2) && o.fill && o.fill !== "transparent") {
      // A translucent panel over a picture: its colour counts only when nearly opaque.
      if (/rgba\(/.test(o.fill) && Number(/,\s*([\d.]+)\s*\)$/.exec(o.fill)?.[1] ?? 1) < 0.8) return { kind: "picture" };
      return { kind: "solid", colour: blend(o.fill, page.background?.color ?? "#ffffff") };
    }
    if (o.kind === "stamp") return { kind: "picture" };
  }
  if (page.background?.image || page.background?.gradient) return { kind: "picture" };
  return { kind: "solid", colour: page.background?.color ?? "#ffffff" };
}

export interface LayoutSummary {
  pages: number;
  checked: number;
  failed: number;
  warnings: number;
  notEvaluated: number;
}

/** A book's layout status: counts only — it never marks the book approved (that is the people's review, kept apart). */
export function summarise(findingsByPage: Finding[][]): LayoutSummary {
  const all = findingsByPage.flat();
  return {
    pages: findingsByPage.length,
    checked: findingsByPage.filter((x) => x.length).length,
    failed: all.filter((x) => x.result === "failed").length,
    warnings: all.filter((x) => x.result === "warning" || x.result === "needs_human").length,
    notEvaluated: all.filter((x) => x.result === "not_evaluated").length,
  };
}
