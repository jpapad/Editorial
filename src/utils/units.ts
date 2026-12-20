// Units for page design. Points are the canonical unit everywhere in the
// editor (1 in = 72 pt): a page's `space`, every object's x/y/width/height,
// the PDF's own coordinates (pdfExport.ts places pages 1:1 in points). These
// helpers convert to the units people think in (mm, inches) and to pixels at
// a resolution — and back. Pure.

export const PT_PER_IN = 72;
export const MM_PER_IN = 25.4;

export const ptToIn = (pt: number) => pt / PT_PER_IN;
export const inToPt = (inch: number) => inch * PT_PER_IN;
export const ptToMm = (pt: number) => (pt / PT_PER_IN) * MM_PER_IN;
export const mmToPt = (mm: number) => (mm / MM_PER_IN) * PT_PER_IN;
/** Pixels a length takes at `dpi` (300 for print, ~96 for a screen). */
export const ptToPx = (pt: number, dpi: number) => (pt / PT_PER_IN) * dpi;
export const pxToPt = (px: number, dpi: number) => (px / dpi) * PT_PER_IN;

/**
 * The effective resolution of a picture placed on the page: its pixels over
 * the inches it covers there (the smaller of the two axes — a picture is
 * never stretched, so both agree unless it is cropped). Pixels per inch.
 */
export function effectivePpi(image: { width: number; height: number }, placedPt: { width: number; height: number }, crop?: { width: number; height: number }): number {
  const srcW = crop?.width ?? image.width;
  const srcH = crop?.height ?? image.height;
  if (placedPt.width <= 0 || placedPt.height <= 0) return 0;
  return Math.min(srcW / ptToIn(placedPt.width), srcH / ptToIn(placedPt.height));
}

/** The scale that fits a page into a viewport (CSS px per point), keeping `padding` px free around it. */
export function previewScale(page: { width: number; height: number }, viewport: { width: number; height: number }, padding = 0): number {
  const w = Math.max(1, viewport.width - 2 * padding);
  const h = Math.max(1, viewport.height - 2 * padding);
  return Math.min(w / page.width, h / page.height);
}

/** "210 mm", "8.5 in" — one decimal at most. */
export function formatLength(pt: number, unit: "mm" | "in" | "pt"): string {
  const v = unit === "mm" ? ptToMm(pt) : unit === "in" ? ptToIn(pt) : pt;
  return `${Math.round(v * 10) / 10} ${unit}`;
}
