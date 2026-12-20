// The book's web fonts as files, for embedding in a digital PDF (phase 3).
//
// The editor loads its faces from one Google Fonts stylesheet (components/editor/kidFonts.ts:
// SIL Open Font License families, which allow embedding). That stylesheet lists each face as
// several files, one per script range (latin, latin-ext, greek…). The PDF must use exactly the
// files the browser drew with — the same outlines and advance widths — so a character is set in
// the file whose unicode-range holds it, and a face is chosen by the CSS font-matching rules.
// Pure: parsing and matching only. Fetching is the caller's (utils/digitalPdfCapture.ts).

export interface WebFontFace {
  family: string;
  style: "normal" | "italic";
  /** A static face has min === max. */
  weight: [number, number];
  url: string;
  ranges: [number, number][];
}

/** A CSS font family list, unquoted, in order. */
export function cssFamilies(fontFamily: string): string[] {
  return fontFamily
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, "").trim())
    .filter(Boolean);
}

/** "U+0000-00FF, U+0131, U+4??" → inclusive code point ranges. */
export function parseUnicodeRange(value: string): [number, number][] {
  const out: [number, number][] = [];
  for (const part of value.split(",")) {
    const m = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!m) continue;
    if (m[1].includes("?")) out.push([parseInt(m[1].replace(/\?/g, "0"), 16), parseInt(m[1].replace(/\?/g, "f"), 16)]);
    else out.push([parseInt(m[1], 16), parseInt(m[2] ?? m[1], 16)]);
  }
  return out;
}

/** The @font-face rules of a stylesheet (Google Fonts' format: one file per face and script range). */
export function parseFontFaces(css: string): WebFontFace[] {
  const faces: WebFontFace[] = [];
  for (const block of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = block[1];
    const prop = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(body)?.[1].trim();
    const family = prop("font-family")?.replace(/^["']|["']$/g, "");
    const url = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(prop("src") ?? "")?.[1];
    if (!family || !url) continue;
    const w = (prop("font-weight") ?? "400").split(/\s+/).map(Number).filter((n) => n > 0);
    const range = prop("unicode-range");
    faces.push({
      family,
      style: /italic|oblique/i.test(prop("font-style") ?? "") ? "italic" : "normal",
      weight: [w[0] ?? 400, w[1] ?? w[0] ?? 400],
      url,
      ranges: range ? parseUnicodeRange(range) : [[0, 0x10ffff]],
    });
  }
  return faces;
}

/** A canvas `font` string ("italic 500 24px "Literata", Georgia, serif") taken apart. */
export function parseCanvasFont(font: string): { italic: boolean; weight: number; size: number; families: string[] } | null {
  const m = /^\s*((?:(?:normal|italic|oblique|small-caps|bold|bolder|lighter|\d{3})\s+)*)([\d.]+)px(?:\s*\/\s*[\d.]+(?:px)?)?\s+(.+)$/i.exec(font);
  if (!m) return null;
  const words = m[1].trim().split(/\s+/).filter(Boolean);
  const num = words.find((x) => /^\d{3}$/.test(x));
  const weight = num ? Number(num) : words.includes("bold") ? 700 : 400;
  return { italic: words.some((x) => /italic|oblique/i.test(x)), weight, size: Number(m[2]), families: cssFamilies(m[3]) };
}

const distanceTo = (w: [number, number], want: number) => (want < w[0] ? w[0] - want : want > w[1] ? want - w[1] : 0);

/**
 * The weight the browser picks among those a family has (CSS Fonts 4, font-weight matching):
 * 400–500 looks up to 500 first, then lighter, then heavier; below 400 looks lighter first;
 * above 500 looks heavier first.
 */
export function matchWeight(available: [number, number][], want: number): [number, number] | null {
  if (!available.length) return null;
  const exact = available.find((w) => distanceTo(w, want) === 0);
  if (exact) return exact;
  const heavier = available.filter((w) => w[0] > want).sort((a, b) => a[0] - b[0]);
  const lighter = available.filter((w) => w[1] < want).sort((a, b) => b[1] - a[1]);
  if (want >= 400 && want <= 500) {
    const upTo500 = heavier.filter((w) => w[0] <= 500);
    return upTo500[0] ?? lighter[0] ?? heavier[0];
  }
  return want < 400 ? (lighter[0] ?? heavier[0]) : (heavier[0] ?? lighter[0]);
}

export interface FaceChoice {
  /** The face's files (one per script range), all of one weight and style. */
  files: WebFontFace[];
  /** The browser fakes what the family lacks: a slanted roman for italic, a thickened stroke for a much heavier weight. */
  syntheticItalic: boolean;
  syntheticBold: boolean;
}

/** The face a canvas font resolves to, among the stylesheet's faces — the first family of the list that the stylesheet has. */
export function chooseFace(faces: WebFontFace[], families: string[], weight: number, italic: boolean): FaceChoice | null {
  for (const family of families) {
    const own = faces.filter((f) => f.family.toLowerCase() === family.toLowerCase());
    if (!own.length) continue;
    const styled = own.filter((f) => f.style === (italic ? "italic" : "normal"));
    const pool = styled.length ? styled : own.filter((f) => f.style === "normal");
    if (!pool.length) return null;
    const w = matchWeight(
      [...new Map(pool.map((f) => [f.weight.join("-"), f.weight])).values()],
      weight
    );
    if (!w) return null;
    const files = pool.filter((f) => f.weight[0] === w[0] && f.weight[1] === w[1]);
    // Blink fakes bold when the wanted weight is well above the face's (more than 200 heavier).
    return { files, syntheticItalic: italic && !styled.length, syntheticBold: weight - w[1] > 200 };
  }
  return null;
}

/** The file of a face that holds a character (by its unicode-range, as the browser picks it), or null. */
export function fileFor(files: WebFontFace[], codePoint: number): WebFontFace | null {
  return files.find((f) => f.ranges.some(([a, b]) => codePoint >= a && codePoint <= b)) ?? null;
}
