// Where a picture really lands on the printed page (Pagewright 2.0, phase
// 1E.2/1E.3), in the DELIVERED picture's own pixels. compositionGeometry()
// (artDirection.ts) describes the page in fractions of the picture that was
// asked for; the model delivers its own sizes (16:9 asked → 1344×768, which
// is 1.75:1), and the layout scales the picture to COVER the page plus bleed
// (or the two-page spread box), cropping what doesn't fit — exactly as
// utils/pictureBookLayout.ts storyPages() does. So a text zone or a fold
// drawn at fixed fractions of the picture is slightly wrong; this maps every
// zone through the real placement. Framed and spot pictures are fitted
// INSIDE their box (nothing cropped; the words sit outside the picture).
// Pure: no I/O. Numbers only — the overlays are drawn by the caller.

import { compositionGeometry, type Composition } from "@/lib/artDirection";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";
import { BLEED_PT, SAFE_MARGIN_PT } from "@/utils/pageGeometry";
import { getTrimSize } from "@/utils/trimSizes";

/** A rectangle in the picture's own pixels (top-left origin). */
export interface PxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placement {
  /** How the layout places the picture: scaled to cover the page box (cropped) or fitted inside its box. */
  fit: "cover" | "contain";
  layout: PageLayout;
  imageWidth: number;
  imageHeight: number;
  /** The page box the picture is placed in, in points (a spread: both pages plus the outer bleed). */
  boxPt: { w: number; h: number };
  /** Points per picture pixel at print size (uniform). */
  ptPerPx: number;
  /** Effective resolution at print size, pixels per inch (the same on both axes: the scale is uniform). */
  ppi: number;
  /** The part of the picture that is on the page (the rest is cropped away). */
  visible: PxRect;
  /** Share of the picture's area cropped away by the cover fit (0 for contain). */
  croppedShare: number;
  /** The trim (cut) line, and the safe area inside it (trim minus the safe margin), in picture pixels; null when the picture is fitted inside a box away from the edges. */
  trim: PxRect | null;
  safe: PxRect | null;
  /** The storyboard's text zone mapped onto the picture; null when the words sit outside the picture. */
  textZone: PxRect | null;
  /** Where the subject should be. */
  subjectZone: PxRect | null;
  /** A spread's gutter: the fold line's x and the band around it to keep free of anything important. */
  gutterX: number | null;
  fold: PxRect | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const rect = (x: number, y: number, w: number, h: number): PxRect => ({ x: r1(x), y: r1(y), w: r1(w), h: r1(h) });

/**
 * The placement of a `imageWidth`×`imageHeight` picture on a page of
 * `trimId` with `layout` (and the words at `textPlace`). `bleed`: the
 * interior has bleed (picture books do); without it the box is the trim.
 */
export function placementGeometry(input: { imageWidth: number; imageHeight: number; trimId: string; layout: PageLayout; textPlace: TextPlace; composition?: Composition; bleed?: boolean }): Placement {
  const { imageWidth: iw, imageHeight: ih, layout } = input;
  const trim = getTrimSize(input.trimId);
  const b = input.bleed === false ? 0 : BLEED_PT;
  const geo = compositionGeometry(input.trimId, layout, input.textPlace, input.composition ?? "thirds");
  if (layout === "full" || layout === "spread") {
    const pages = layout === "spread" ? 2 : 1;
    const boxW = pages * trim.widthPt + 2 * b;
    const boxH = trim.heightPt + 2 * b;
    // storyPages(): cover(art, box) — the larger scale, centred.
    const k = Math.max(boxW / iw, boxH / ih);
    const ox = (boxW - iw * k) / 2;
    const oy = (boxH - ih * k) / 2;
    const toPx = (xPt: number, yPt: number, wPt: number, hPt: number) => rect((xPt - ox) / k, (yPt - oy) / k, wPt / k, hPt / k);
    const visible = toPx(0, 0, boxW, boxH);
    const trimRect = toPx(b, b, boxW - 2 * b, boxH - 2 * b);
    const safeRect = toPx(b + SAFE_MARGIN_PT, b + SAFE_MARGIN_PT, boxW - 2 * b - 2 * SAFE_MARGIN_PT, boxH - 2 * b - 2 * SAFE_MARGIN_PT);
    // The storyboard's zones are fractions of the page box (the picture asked for is the page's shape).
    const zone = (z: { x: number; y: number; w: number; h: number } | null) => (z ? toPx(z.x * boxW, z.y * boxH, z.w * boxW, z.h * boxH) : null);
    const gutterPt = layout === "spread" ? b + trim.widthPt : null;
    const visibleArea = Math.min(iw, visible.w) * Math.min(ih, visible.h);
    return {
      fit: "cover",
      layout,
      imageWidth: iw,
      imageHeight: ih,
      boxPt: { w: boxW, h: boxH },
      ptPerPx: k,
      ppi: Math.floor(72 / k),
      visible,
      croppedShare: Math.max(0, Math.round((1 - visibleArea / (iw * ih)) * 1000) / 1000),
      trim: trimRect,
      safe: safeRect,
      textZone: zone(geo.textZone),
      subjectZone: zone(geo.subjectZone),
      gutterX: gutterPt === null ? null : r1((gutterPt - ox) / k),
      fold: zone(geo.fold),
    };
  }
  // framed / spot: fitted inside a box within the page's safe area (storyPages: contain()).
  const safeW = trim.widthPt - 2 * SAFE_MARGIN_PT;
  const safeH = trim.heightPt - 2 * SAFE_MARGIN_PT;
  const box = layout === "framed" ? { w: safeW, h: safeH * 0.7 } : { w: safeW - 2 * safeH * 0.04, h: safeH * 0.48 - 2 * safeH * 0.04 };
  const k = Math.min(box.w / iw, box.h / ih);
  return {
    fit: "contain",
    layout,
    imageWidth: iw,
    imageHeight: ih,
    boxPt: box,
    ptPerPx: k,
    ppi: Math.floor(72 / k),
    visible: rect(0, 0, iw, ih),
    croppedShare: 0,
    trim: null,
    safe: null,
    textZone: null,
    subjectZone: rect(0, 0, iw, ih),
    gutterX: null,
    fold: null,
  };
}

/** A rectangle clipped to the picture (or null when nothing of it is on the picture). */
export function clipToImage(r: PxRect | null, w: number, h: number): PxRect | null {
  if (!r) return null;
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(w, r.x + r.w), y1 = Math.min(h, r.y + r.h);
  return x1 > x0 && y1 > y0 ? rect(x0, y0, x1 - x0, y1 - y0) : null;
}
