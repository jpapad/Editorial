// fontkit ships without types; PDFKit already depends on it (no new package). Only what the digital PDF export uses.
declare module "fontkit" {
  export interface Font {
    unitsPerEm: number;
    ascent: number;
    descent: number;
    familyName: string;
    hasGlyphForCodePoint(codePoint: number): boolean;
    layout(text: string): { advanceWidth: number };
    /** Axes of a variable font (e.g. wght), with their ranges. */
    variationAxes: Record<string, { min: number; default: number; max: number }>;
  }
  export function create(buffer: Uint8Array, postscriptName?: string): Font;
}
