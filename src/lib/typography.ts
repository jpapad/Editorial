// Book-level editorial design (phase 2): text styles by role, page colours,
// framing and margins — the typography and page design of a book, kept apart
// from its illustration style (the Visual Style Bible says how the pictures
// look; this says how the pages are set). Pure data and helpers.
//
// Fonts: only faces already in the app (components/editor/kidFonts.ts —
// Google Fonts families under the SIL Open Font License, plus system faces),
// each with its declared Greek coverage. No font is downloaded or added here.

import { FONT_OPTIONS } from "@/components/editor/kidFonts";
import type { TextStyleRole } from "@/types/editor";

export type AgeGroup = "3-5" | "6-8" | "9+";

export interface TextStyle {
  fontFamily: string;
  fontWeight: number;
  italic?: boolean;
  /** Points. */
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing: number;
  align: "left" | "center" | "right";
  color: string;
  padding: number;
}

export interface BookDesign {
  version: 1;
  /** The preset it started from (styles may have been adjusted since). */
  preset: string;
  styles: Record<TextStyleRole, TextStyle>;
  colors: {
    /** The page colour behind text pages and framed pictures. */
    paper: string;
    ink: string;
    /** Accents: frames, ornaments, emphasised words. */
    accent: string[];
    /** Behind words laid over a picture: a soft panel. */
    panel: string;
  };
  /** "mat": a soft paper mount behind framed pictures (no hard border). */
  frame: { kind: "none" | "line" | "rounded" | "mat"; color: string; width: number };
  /** Distance of text from the trim, beyond the safe margin (points). */
  textMargin: number;
  /** Phase 2.1 editorial theme: page composition shared by every layout (absent: the phase 2 defaults). */
  layout?: DesignLayout;
}

/**
 * How a theme composes pages — read by every layout family, so one theme
 * gives the whole book one visual identity, for any story and any pictures.
 */
export interface DesignLayout {
  /** Distance of pictures from the page edge, points (digital PDF: no trimming, so it is a design choice). 0 = edge to edge. */
  margin: number;
  /** Share of the page height a picture takes when words share the page (image above / text above), 0.5–0.85. */
  artShare: number;
  /** Small decorative details on opening, text and closing pages. */
  ornament: "none" | "rule" | "dots";
  /** The cover layout the theme starts from. */
  cover: string;
  /** Cover title size relative to the title style (1–1.8). */
  coverTitleScale: number;
  /** A soft fade (not a box) behind words set over a picture: cover titles and full-page words. */
  scrim: boolean;
  /**
   * Phase 3: a light plate behind pictures that sit inside the page (framed, stacked, closing) — for dark
   * themes, where watercolour art with a white or cream edge would otherwise read as a pasted-on rectangle.
   * The picture itself is never recoloured or cut out; the plate gives its light edge a deliberate border.
   */
  plate?: string;
  /**
   * How a character's spoken line is set: "text" — as words on the page, in quotation marks (classic storybooks:
   * editable, read aloud, never over the picture); "bubble" (or absent) — a speech bubble on the picture.
   */
  dialogue?: "text" | "bubble";
}

export const DEFAULT_LAYOUT: DesignLayout = { margin: 36, artShare: 0.66, ornament: "none", cover: "cover.framed", coverTitleScale: 1, scrim: false };
export const layoutOf = (d: Pick<BookDesign, "layout">): DesignLayout => ({ ...DEFAULT_LAYOUT, ...(d.layout ?? {}) });

export const STYLE_ROLES: TextStyleRole[] = ["title", "subtitle", "heading", "body", "caption", "pageNumber"];

/**
 * The smallest size a role may be set at, by reader age (points) — layouts
 * never fit text below these; a user may still choose smaller, and the check
 * says so. Picture books for young readers are set large (body 18–24 pt).
 */
export const MIN_SIZE: Record<AgeGroup, Record<TextStyleRole, number>> = {
  "3-5": { title: 28, subtitle: 16, heading: 18, body: 18, caption: 11, pageNumber: 9 },
  "6-8": { title: 24, subtitle: 14, heading: 16, body: 14, caption: 10, pageNumber: 9 },
  "9+": { title: 20, subtitle: 12, heading: 14, body: 11, caption: 9, pageNumber: 8 },
};

const font = (label: string) => FONT_OPTIONS.find((f) => f.label === label)?.value ?? "Georgia, 'Times New Roman', serif";

const style = (family: string, size: number, extra: Partial<TextStyle> = {}): TextStyle => ({
  fontFamily: font(family),
  fontWeight: 400,
  fontSize: size,
  lineHeight: 1.3,
  letterSpacing: 0,
  paragraphSpacing: Math.round(size * 0.5),
  align: "center",
  color: "#2b2520",
  padding: 0,
  ...extra,
});

/** Body sizes by age — the starting point; layouts fit down to MIN_SIZE when a page needs it. */
export const BODY_SIZE: Record<AgeGroup, number> = { "3-5": 24, "6-8": 19, "9+": 15 };

export interface DesignPreset {
  id: string;
  label: string;
  description: string;
  make: (age: AgeGroup) => BookDesign;
}

function design(preset: string, body: TextStyle, title: TextStyle, colors: BookDesign["colors"], frame: BookDesign["frame"], age: AgeGroup, layout?: DesignLayout, textMargin = 18): BookDesign {
  const b = BODY_SIZE[age];
  return {
    version: 1,
    preset,
    styles: {
      title: { ...title, color: title.color ?? colors.ink },
      subtitle: { ...body, fontSize: Math.round(b * 0.85), italic: body.italic, color: colors.ink, paragraphSpacing: 0 },
      heading: { ...title, fontSize: Math.round(b * 1.15), color: colors.ink, letterSpacing: 0 },
      body: { ...body, fontSize: b, color: colors.ink },
      caption: { ...body, fontSize: Math.max(10, Math.round(b * 0.55)), lineHeight: 1.35, color: colors.ink, paragraphSpacing: 6 },
      pageNumber: { ...body, fontSize: 10, lineHeight: 1, color: colors.ink, paragraphSpacing: 0, letterSpacing: 1 },
    },
    colors,
    frame,
    textMargin,
    ...(layout ? { layout } : {}),
  };
}

export const DESIGN_PRESETS: DesignPreset[] = [
  {
    id: "classic-storybook",
    label: "Storybook Classic",
    description: "Warm and timeless: an elegant serif, cream paper, pictures on a soft mount, small terracotta rules on the opening and closing pages.",
    make: (age) =>
      design(
        "classic-storybook",
        style("Literata", BODY_SIZE[age], { fontWeight: 500, lineHeight: 1.45 }),
        style("Alegreya", Math.round(BODY_SIZE[age] * 2.2), { fontWeight: 800, lineHeight: 1.08 }),
        { paper: "#fbf6ec", ink: "#2b2520", accent: ["#b5523b", "#5c7d4e"], panel: "rgba(251,246,236,0.9)" },
        { kind: "mat", color: "#b5523b", width: 1.5 },
        age,
        { margin: 30, artShare: 0.7, ornament: "rule", cover: "cover.framed", coverTitleScale: 1.25, scrim: false, dialogue: "text" },
        12
      ),
  },
  {
    id: "immersive",
    label: "Immersive Picture Book",
    description: "Cinematic: pictures as large as the page allows, edge to edge, on deep night-blue pages; words in cream on protected areas; a full-bleed cover.",
    make: (age) =>
      design(
        "immersive",
        style("Alegreya", BODY_SIZE[age], { fontWeight: 500, lineHeight: 1.4, color: "#f5efe3" }),
        style("Alegreya", Math.round(BODY_SIZE[age] * 2.4), { fontWeight: 800, lineHeight: 1.04, color: "#f5efe3" }),
        { paper: "#16202f", ink: "#f5efe3", accent: ["#f2b84b", "#7fb8a4"], panel: "rgba(16,24,38,0.78)" },
        { kind: "none", color: "#f2b84b", width: 1 },
        age,
        { margin: 0, artShare: 0.7, ornament: "dots", cover: "cover.full-art", coverTitleScale: 1.35, scrim: true, plate: "#f4ede1", dialogue: "text" },
        28
      ),
  },
  {
    id: "modern-clean",
    label: "Modern Editorial",
    description: "Clean and structured: a clear sans-serif, a heavy left-aligned title, strong hierarchy and calm margins — for learning and information books too.",
    make: (age) => {
      const d = design(
        "modern-clean",
        style("Didact Gothic", BODY_SIZE[age], { lineHeight: 1.5, align: "left" }),
        style("Geologica", Math.round(BODY_SIZE[age] * 2), { fontWeight: 800, lineHeight: 1.04, letterSpacing: 0.3, align: "left" }),
        { paper: "#ffffff", ink: "#1f2328", accent: ["#3d5a80", "#ee6c4d"], panel: "rgba(255,255,255,0.92)" },
        { kind: "none", color: "#3d5a80", width: 1 },
        age,
        { margin: 40, artShare: 0.62, ornament: "rule", cover: "cover.band", coverTitleScale: 1.15, scrim: false },
        6
      );
      return d;
    },
  },
  {
    id: "coloring-plain",
    label: "Coloring Book",
    description: "Black text on white, no frames or panels — nothing to compete with the outlines.",
    make: (age) => design("coloring-plain", style("Didact Gothic", BODY_SIZE[age], { color: "#000000", lineHeight: 1.3 }), style("Geologica", BODY_SIZE[age] * 1.6, { fontWeight: 800, color: "#000000", lineHeight: 1.1 }), { paper: "#ffffff", ink: "#000000", accent: ["#000000"], panel: "rgba(255,255,255,0)" }, { kind: "none", color: "#000000", width: 1 }, age, { margin: 43, artShare: 0.7, ornament: "none", cover: "cover.framed", coverTitleScale: 1.1, scrim: false }),
  },
  {
    id: "playful-rounded",
    label: "Playful rounded",
    description: "Round friendly letters for the youngest readers, white paper.",
    make: (age) => design("playful-rounded", style("Comfortaa", BODY_SIZE[age], { fontWeight: 700, lineHeight: 1.35 }), style("M PLUS Rounded", BODY_SIZE[age] * 2, { fontWeight: 800, lineHeight: 1.1 }), { paper: "#ffffff", ink: "#1f2a44", accent: ["#e4572e", "#2a9d8f"], panel: "rgba(255,255,255,0.88)" }, { kind: "rounded", color: "#2a9d8f", width: 2 }, age, { margin: 30, artShare: 0.68, ornament: "dots", cover: "cover.framed", coverTitleScale: 1.2, scrim: false }),
  },
];

/**
 * The fonts and colours that themes themselves set (every preset, every age).
 * When a book is re-themed, a text box the user moved keeps its place, and
 * takes the new theme's face and colour only where it still wears a theme's
 * own value: a font or colour the user picked by hand is left alone.
 */
export function themeValues(...extra: BookDesign[]): { fonts: Set<string>; colors: Set<string> } {
  const fonts = new Set<string>(), colors = new Set<string>();
  const add = (d: BookDesign) => {
    for (const st of Object.values(d.styles)) {
      fonts.add(st.fontFamily);
      colors.add(st.color.toLowerCase());
    }
    colors.add(d.colors.ink.toLowerCase());
    for (const c of d.colors.accent) colors.add(c.toLowerCase());
  };
  for (const p of DESIGN_PRESETS) for (const age of ["3-5", "6-8", "9+"] as AgeGroup[]) add(p.make(age));
  for (const d of extra) add(d);
  return { fonts, colors };
}

export function makeDesign(presetId: string, age: AgeGroup): BookDesign {
  return (DESIGN_PRESETS.find((p) => p.id === presetId) ?? DESIGN_PRESETS[0]).make(age);
}

const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;

/**
 * Accent colours from a Visual Style Bible, where it names hex colours (its
 * palette, colour rules, characters' and places' colours). Words alone
 * ("warm amber") are not turned into colours — nothing is guessed.
 */
export function bibleAccents(bible: { identity?: { palette?: string; colorRules?: string[] }; characters?: { colors?: string[] }[]; locations?: { colors?: string[] }[] } | null | undefined): string[] {
  if (!bible) return [];
  const text = [bible.identity?.palette ?? "", ...(bible.identity?.colorRules ?? []), ...(bible.characters ?? []).flatMap((c) => c.colors ?? []), ...(bible.locations ?? []).flatMap((l) => l.colors ?? [])].join(" ");
  return [...new Set((text.match(HEX) ?? []).map((h) => h.toLowerCase()))].slice(0, 6);
}

/** A design with accents taken from a palette (the Bible's, or a book palette's swatches) — only when there are any. */
export function withAccents(d: BookDesign, accents: string[]): BookDesign {
  return accents.length ? { ...d, colors: { ...d.colors, accent: accents.slice(0, 4) } } : d;
}

// ---- Colour and contrast (WCAG 2.x relative luminance) ----

function parseColor(c: string): [number, number, number, number] | null {
  const s = c.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split("").map((x) => x + x).join("") : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  if (s === "white") return [255, 255, 255, 1];
  if (s === "black") return [0, 0, 0, 1];
  return null;
}

/** A colour over another (its alpha blended) as #rrggbb. */
export function blend(over: string, under: string): string | null {
  const a = parseColor(over);
  const b = parseColor(under);
  if (!a || !b) return null;
  const k = a[3];
  const mix = [0, 1, 2].map((i) => Math.round(a[i] * k + b[i] * (1 - k)));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Relative luminance 0–1 (WCAG). */
export function luminance(c: string): number | null {
  const p = parseColor(c);
  if (!p) return null;
  const [r, g, b] = p.slice(0, 3).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio from two luminances. */
export const contrastFromLuminance = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

export function contrastRatio(fg: string, bg: string): number | null {
  const a = luminance(fg);
  const b = luminance(bg);
  return a === null || b === null ? null : contrastFromLuminance(a, b);
}

/** WCAG AA: 4.5:1 for body text, 3:1 for large text (≥ 18 pt, or ≥ 14 pt bold). */
export function contrastNeeded(fontSize: number, fontWeight = 400): number {
  return fontSize >= 18 || (fontSize >= 14 && fontWeight >= 700) ? 3 : 4.5;
}

// ---- Glyph coverage ----

/** Scripts a character belongs to, for the fonts' declared coverage. */
export function scriptOf(ch: string): "latin" | "greek" | "common" | "other" {
  const cp = ch.codePointAt(0) ?? 0;
  // Line breaks, tabs and other white space are layout, not glyphs.
  if (/\s/u.test(ch)) return "common";
  if (/\p{Script=Greek}/u.test(ch)) return "greek";
  if (/\p{Script=Latin}/u.test(ch)) return "latin";
  // Punctuation, digits, spaces, symbols every text face has (General Punctuation, Latin-1 punctuation, combining accents).
  if (/[\p{P}\p{N}\p{Zs}\p{M}]/u.test(ch) && cp < 0x2070) return "common";
  // Currency (€), and the Latin-1 and general symbols text faces carry (©, ×, °, …).
  if (/\p{Sc}/u.test(ch) || (/\p{S}/u.test(ch) && cp < 0x2200)) return "common";
  return "other";
}

/**
 * Characters the style's font does not declare (Greek in a Latin-only face,
 * emoji or other scripts in any face): they would be drawn in a fallback
 * face, which in a printed book is a visible mistake. Declared coverage from
 * kidFonts.ts — a font list fact, not a pixel inspection.
 */
export function uncoveredCharacters(text: string, fontFamily: string): string[] {
  const opt = FONT_OPTIONS.find((f) => f.value === fontFamily);
  const greek = opt ? Boolean(opt.greek) : /georgia|arial|times|helvetica|serif|sans-serif/i.test(fontFamily);
  const out = new Set<string>();
  for (const ch of text.normalize("NFC")) {
    const s = scriptOf(ch);
    if (s === "other" || (s === "greek" && !greek)) out.add(ch);
  }
  return [...out];
}

/** Whether a font family is one the app ships (Google OFL or a system face). */
export function knownFont(fontFamily: string): boolean {
  return FONT_OPTIONS.some((f) => f.value === fontFamily);
}

/**
 * A stored design read back safely: the shape is checked and every style is
 * completed from its preset, so a damaged or older record can't break a page.
 * Null when there is none (or it isn't a design).
 */
export function cleanDesign(raw: unknown): BookDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<BookDesign> & { styles?: Partial<Record<TextStyleRole, Partial<TextStyle>>> };
  if (r.version !== 1 || typeof r.preset !== "string") return null;
  const base = makeDesign(r.preset, "6-8");
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const strv = (v: unknown, d: string) => (typeof v === "string" && v.length <= 200 ? v : d);
  const styles = {} as Record<TextStyleRole, TextStyle>;
  for (const role of STYLE_ROLES) {
    const s: Partial<TextStyle> = r.styles?.[role] ?? {};
    const b = base.styles[role];
    styles[role] = {
      fontFamily: strv(s.fontFamily, b.fontFamily),
      fontWeight: num(s.fontWeight, 100, 900, b.fontWeight),
      ...(s.italic ? { italic: true } : {}),
      fontSize: num(s.fontSize, 4, 200, b.fontSize),
      lineHeight: num(s.lineHeight, 0.8, 3, b.lineHeight),
      letterSpacing: num(s.letterSpacing, -5, 20, b.letterSpacing),
      paragraphSpacing: num(s.paragraphSpacing, 0, 100, b.paragraphSpacing),
      align: s.align === "left" || s.align === "right" || s.align === "center" ? s.align : b.align,
      color: strv(s.color, b.color),
      padding: num(s.padding, 0, 60, b.padding),
    };
  }
  const c = (r.colors ?? {}) as Partial<BookDesign["colors"]>;
  const fr = (r.frame ?? {}) as Partial<BookDesign["frame"]>;
  return {
    version: 1,
    preset: r.preset,
    styles,
    colors: { paper: strv(c.paper, base.colors.paper), ink: strv(c.ink, base.colors.ink), accent: Array.isArray(c.accent) ? c.accent.filter((x): x is string => typeof x === "string").slice(0, 6) : base.colors.accent, panel: strv(c.panel, base.colors.panel) },
    frame: { kind: fr.kind === "line" || fr.kind === "rounded" || fr.kind === "none" || fr.kind === "mat" ? fr.kind : base.frame.kind, color: strv(fr.color, base.frame.color), width: num(fr.width, 0, 12, base.frame.width) },
    textMargin: num(r.textMargin, 0, 72, base.textMargin),
    ...(r.layout && typeof r.layout === "object"
      ? (() => {
          const l = r.layout as Partial<DesignLayout>;
          const b = layoutOf(base);
          return {
            layout: {
              margin: num(l.margin, 0, 90, b.margin),
              artShare: num(l.artShare, 0.5, 0.85, b.artShare),
              ornament: l.ornament === "none" || l.ornament === "rule" || l.ornament === "dots" ? l.ornament : b.ornament,
              cover: typeof l.cover === "string" && /^cover\.[a-z-]{1,30}$/.test(l.cover) ? l.cover : b.cover,
              coverTitleScale: num(l.coverTitleScale, 1, 1.8, b.coverTitleScale),
              scrim: typeof l.scrim === "boolean" ? l.scrim : b.scrim,
              ...(typeof l.plate === "string" && /^#[0-9a-f]{6}$/i.test(l.plate) ? { plate: l.plate } : {}),
              ...(l.dialogue === "text" || l.dialogue === "bubble" ? { dialogue: l.dialogue } : b.dialogue ? { dialogue: b.dialogue } : {}),
            },
          };
        })()
      : {}),
  };
}
