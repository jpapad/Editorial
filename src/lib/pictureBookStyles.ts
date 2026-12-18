// The look of a picture book (a storybook in full color, the kind sold in
// bookshops): its art style, its colors, how each page is laid out and the
// shot each picture uses. Pure data, shared by the browser (the choices in
// PictureBookDialog) and the server (the prompts in services/pictureBook.ts).
//
// Every style is described in words only — never "in the style of" a named
// artist, studio or book.

export interface ArtStyle {
  id: string;
  /** English UI label (translated with t()). */
  label: string;
  /** What the image model is told, every page. */
  prompt: string;
  /** Two colors for the little swatch next to the label. */
  swatch: [string, string];
}

export const ART_STYLES: ArtStyle[] = [
  {
    id: "watercolor",
    label: "Watercolor",
    prompt: "Children's picture-book illustration in soft traditional watercolor: gentle washes, visible paper texture, loose pencil outlines, soft daylight, rounded friendly shapes and expressive faces. It looks hand-painted, like a published picture book — not digital 3D, not anime.",
    swatch: ["#a7c7e7", "#f6d58e"],
  },
  {
    id: "flat-cartoon",
    label: "Flat cartoon",
    prompt: "Bright flat cartoon illustration for a children's book: clean, even, bold black outlines, flat solid colors with at most one simple shadow tone, simple rounded characters with big expressive eyes, uncluttered backgrounds. Crisp vector-like finish.",
    swatch: ["#7ac943", "#ffcc33"],
  },
  {
    id: "soft-cartoon",
    label: "Soft shaded cartoon",
    prompt: "Polished children's book cartoon illustration with smooth airbrushed shading and soft highlights, thin dark outlines, glossy big eyes, cute rounded proportions and saturated cheerful colors, on simple soft backgrounds.",
    swatch: ["#ffb347", "#c39bd3"],
  },
  {
    id: "pencil",
    label: "Colored pencil",
    prompt: "Hand-drawn children's book illustration in colored pencil and graphite: visible pencil strokes and paper grain, gentle hatching, warm soft colors, slightly sketchy lively lines, cozy and nostalgic.",
    swatch: ["#e8a87c", "#85c1a8"],
  },
  {
    id: "paper-collage",
    label: "Paper collage",
    prompt: "Cut-paper collage illustration for a children's book: shapes cut from textured and painted papers, layered with soft shadows between the layers, bold simple forms, playful and handmade.",
    swatch: ["#e76f51", "#2a9d8f"],
  },
  {
    id: "gouache",
    label: "Gouache",
    prompt: "Children's picture-book illustration in opaque gouache: flat matte color areas with subtle brush texture, simple stylized shapes, warm mid-century charm, limited harmonious colors, no outlines.",
    swatch: ["#f4a261", "#264653"],
  },
  {
    id: "crayon",
    label: "Crayon & chalk",
    prompt: "Children's book illustration in wax crayon and soft pastel chalk: waxy textured strokes, bright joyful colors, naive charming shapes like a gifted child's drawing but tidy and readable.",
    swatch: ["#ff6b6b", "#4ecdc4"],
  },
  {
    id: "soft-3d",
    label: "Soft 3D",
    prompt: "Cute soft 3D children's book illustration: rounded clay-like characters with soft subsurface lighting, gentle ambient shadows, pastel and bright colors, simple stylized sets, warm and friendly.",
    swatch: ["#ffd6e0", "#9bf6ff"],
  },
];

export interface Palette {
  id: string;
  label: string;
  /** "" = leave the colors to the style. */
  prompt: string;
  swatch: string[];
}

export const PALETTES: Palette[] = [
  { id: "style", label: "As the style", prompt: "", swatch: [] },
  { id: "warm", label: "Warm", prompt: "Color palette: warm sunny tones — golden yellow, peach, coral, honey and warm greens.", swatch: ["#f9c74f", "#f8961e", "#f3722c", "#90be6d"] },
  { id: "cool", label: "Cool", prompt: "Color palette: cool calm tones — sky blue, teal, mint, lavender and soft gray.", swatch: ["#8ecae6", "#219ebc", "#b8e0d2", "#cdb4db"] },
  { id: "pastel", label: "Pastel", prompt: "Color palette: soft pastels — baby pink, butter yellow, mint, powder blue and lilac.", swatch: ["#ffc8dd", "#fdffb6", "#caffbf", "#a0c4ff"] },
  { id: "bright", label: "Bright", prompt: "Color palette: bright, saturated primary and secondary colors with strong contrast.", swatch: ["#ff595e", "#ffca3a", "#8ac926", "#1982c4"] },
  { id: "autumn", label: "Autumn", prompt: "Color palette: autumn — rust, ochre, olive, burgundy and warm brown.", swatch: ["#bc6c25", "#dda15e", "#606c38", "#9d0208"] },
  { id: "night", label: "Night", prompt: "Color palette: night-time — deep navy and indigo with glowing warm yellow lights and silver moonlight.", swatch: ["#14213d", "#3a0ca3", "#fca311", "#e5e5e5"] },
];

/**
 * How a story page is laid out:
 * - "full": the picture fills the page edge to edge, the text sits in a calm part of it;
 * - "framed": the picture above, the text below it on the paper;
 * - "spot": mostly text, with a small picture (a vignette) — quiet moments;
 * - "spread": one wide picture across two facing pages.
 */
export const PAGE_LAYOUTS = ["full", "framed", "spot", "spread"] as const;
export type PageLayout = (typeof PAGE_LAYOUTS)[number];

export const SHOTS = ["wide", "medium", "close"] as const;
export type Shot = (typeof SHOTS)[number];

/** Where the words go on the picture (for "full" and "spread"). */
export const TEXT_PLACES = ["top", "bottom", "left", "right"] as const;
export type TextPlace = (typeof TEXT_PLACES)[number];

export const LAYOUT_LABEL: Record<PageLayout, string> = { full: "Full-page picture", framed: "Picture above, text below", spot: "Text with a small picture", spread: "Double page" };
export const SHOT_LABEL: Record<Shot, string> = { wide: "Wide", medium: "Medium", close: "Close-up" };
export const TEXT_PLACE_LABEL: Record<TextPlace, string> = { top: "Text at the top", bottom: "Text at the bottom", left: "Text on the left", right: "Text on the right" };

export const artStyle = (id: unknown): ArtStyle => ART_STYLES.find((s) => s.id === id) ?? ART_STYLES[0];
export const palette = (id: unknown): Palette => PALETTES.find((p) => p.id === id) ?? PALETTES[0];
export const pageLayout = (v: unknown): PageLayout => ((PAGE_LAYOUTS as readonly unknown[]).includes(v) ? (v as PageLayout) : "full");
export const shot = (v: unknown): Shot => ((SHOTS as readonly unknown[]).includes(v) ? (v as Shot) : "medium");
export const textPlace = (v: unknown): TextPlace => ((TEXT_PLACES as readonly unknown[]).includes(v) ? (v as TextPlace) : "top");
