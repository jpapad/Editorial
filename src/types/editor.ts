// Core data model for the coloring book editor.

// "fill" added for Color mode's raster bucket-fill (merged Pagewright
// editor) — a click paints a flood-filled region on the paint layer
// beneath the ink, rather than drawing a line.
// "brush" paints freehand on that same paint layer (under the ink, like a
// marker that can't cover the outlines).
// "lasso" picks drawn pen strokes (to move or delete them); "curve" draws a
// smooth line through clicked points.
export type DrawingTool = "pen" | "eraser" | "select" | "stamp" | "shape" | "text" | "fill" | "brush" | "lasso" | "curve";

/** What the paint bucket lays down: flat color, or a two-tone pattern in that color. */
export type FillStyle = "solid" | "stars" | "stripes" | "dots" | "hearts";

export interface LineData {
  id: string;
  // A line is only ever produced by the pen (draws ink) or the eraser
  // (punches through ink via destination-out compositing).
  tool: Extract<DrawingTool, "pen" | "eraser">;
  strokeWidth: number;
  points: number[]; // flattened [x1, y1, x2, y2, ...], Konva's native Line format
  style?: LineStyle; // absent = a solid line
}

/** Pen line styles: dashed for lines to trace over or cut along, dotted for guides. */
export type LineStyle = "dashed" | "dotted";

// Every placeable object shares position/rotation/scale so a single
// Transformer instance can resize, rotate, and move any of them uniformly.
interface Placeable {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX: number; // negative = flipped horizontally (see EditorShell's flip handlers)
  scaleY: number; // negative = flipped vertically
  locked?: boolean; // can't be selected/moved on the canvas — only from the Layers list
  hidden?: boolean; // not rendered, so not exported either
  groupId?: string; // objects sharing a groupId select and move together
  // "pageNumber": the automatic page number (utils/pageNumbers.ts), re-stamped when pages move.
  // "coverLayout": placed by a ready-made cover layout (utils/coverTemplates.ts), swapped out when another is chosen.
  // "storyText": the words of a story page — what "Read it to me" reads aloud (utils/storyPack.ts).
  // "pageBackground": a background scene drawn as outlines to color (utils/pageBackground.ts) — locked, at the back, edge to edge.
  role?: "pageBackground" | "pageNumber" | "coverLayout" | "storyText";
  repeatId?: string; // copies of one element repeated on every page share this (utils/pageNumbers.ts)
  // Phase 2: which slot of the page's editorial layout placed this object ("art", "text", "title"…) — see lib/editorialLayouts.ts.
  // Objects without a slot are the user's own and are never touched by a layout.
  slot?: string;
}

// "lineArt" runs Konva's Grayscale + Threshold filter pipeline on the image
// node (cached once, re-used every frame) to turn a photo/colored upload
// into printable black-and-white line art.
export type StampFilter = "none" | "lineArt";

export interface StampData extends Placeable {
  kind: "stamp";
  src: string; // image src — a data URI for built-in/uploaded SVG or PNG art
  filter?: StampFilter;
  threshold?: number; // 0-1, only meaningful when filter is "lineArt"
  pastMargin?: boolean; // runs past the safe margin on purpose (a full-bleed picture-book illustration, a soft glow behind words) — not flagged
  isFrame?: boolean; // a page frame from the Frames picker — at most one per page, always kept at the back
  frameId?: string; // which frameLibrary frame, so the picker can show it as selected
  label?: string; // what the picture shows (AI pictures carry their subject) — lets later AI commands refer to it
  // Phase 2: the part of the source picture shown, in source pixels (Konva's own crop) — non-destructive: `src` never changes.
  crop?: CropRect;
}

// Every kind is drawn inside its own width x height box (see
// shapeGeometry.ts), so the shared Transformer/preflight/clamp math treats
// them all the same way. "line"/"arrow" are open strokes: they ignore `fill`.
export type ShapeKind = "rectangle" | "circle" | "triangle" | "star" | "heart" | "hexagon" | "line" | "arrow";

export interface ShapeData extends Placeable {
  kind: "shape";
  shapeKind: ShapeKind;
  fill: string;
  stroke: string;
  strokeWidth: number;
  /** Phase 3: a top-to-bottom fade instead of the flat fill — [offset 0–1, CSS colour (rgba for see-through)] stops. Rectangles only. */
  gradient?: [number, string][];
}

export type TextAlign = "left" | "center" | "right";

export interface TextData extends Placeable {
  kind: "text";
  text: string;
  fontFamily: string;
  fontSize: number;
  align: TextAlign;
  fill: string;
  isDragging: boolean;
  outline?: boolean; // hollow "colorable" letters: white fill with a `fill`-colored outline
  template?: string; // the wording with its {name} placeholder, kept so the book can be personalised again (utils/personalize.ts)
  arc?: number; // degrees the line of text is bent: > 0 arches up, < 0 sags (absent/0 = straight)
  dashed?: boolean; // tracing letters: a dashed outline only (worksheets)
  lang?: string; // the language the text is written in (e.g. "el", "de"), for reading it aloud
  emphasis?: string[]; // words printed in `emphasisColor` (a picture book's key words) — see utils/richText.ts
  emphasisColor?: string;
  lineHeight?: number; // line spacing as a multiple of fontSize (default 1, Konva's)
  // Phase 2 editorial typography. Text carrying any of these is set by utils/typeset.ts (the same routine the checks use);
  // text without them renders exactly as before.
  textStyle?: TextStyleRole; // the book design style it follows (lib/typography.ts)
  fontWeight?: number; // 100–900
  italic?: boolean;
  letterSpacing?: number; // points after each character
  paragraphSpacing?: number; // points between paragraphs
  padding?: number; // points inside the box
  verticalAlign?: "top" | "middle" | "bottom"; // within the box's height
}

/** A book design's text roles (lib/typography.ts). */
export type TextStyleRole = "title" | "subtitle" | "heading" | "body" | "caption" | "pageNumber";

/** A part of a source picture, in its own pixels. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Phase 2: the editorial layout a page was laid out with (lib/editorialLayouts.ts). Absent on every page made
 * before phase 2 (they render exactly as before). `placed` records each slot's box as the layout placed it, so a
 * later re-layout can tell an object the user moved (kept) from one still where the layout put it (replaced).
 */
export interface PageEditorial {
  layout: string;
  version: number;
  params?: Record<string, string | number | boolean>;
  placed?: Record<string, { x: number; y: number; width: number; height: number }>;
  /** The words and picture the layout's slots hold — the source the layout is re-applied from. */
  content?: EditorialContent;
}

export interface EditorialContent {
  text?: string;
  emphasis?: string[];
  heading?: string;
  title?: string;
  subtitle?: string;
  author?: string;
  series?: string;
  lang?: string;
  /** The picture: its source and natural size in pixels. */
  /** `crop`: the usable part of the picture (e.g. without letterbox bars), in its own pixels — layouts treat it as the whole picture; the source is untouched. */
  art?: { src: string; width: number; height: number; label?: string; crop?: CropRect };
}

// Everything a user can click-select, resize, rotate, and reorder on a page.
export type PageObject = StampData | ShapeData | TextData;

/** The canvas a page was drawn on, in points (see utils/pageGeometry.ts). Absent = the old fixed 595×842 canvas. */
export interface PageSpace {
  width: number;
  height: number;
  /** Canvas extending past the trim on every side (0 = no bleed). */
  bleed: number;
}

/** A faded picture behind a page to draw over. Editor-only: never exported, previewed or in thumbnails. */
export interface TraceImage {
  src: string;
  opacity: number; // 0–1
}

export interface BookPage {
  id: string;
  pageNumber: number;
  space?: PageSpace;
  lines: LineData[];
  objects: PageObject[]; // stamps/shapes/text, in z-order — index 0 is the back
  backgroundPatternId?: string | null; // preset tiled pattern behind everything else
  traceImage?: TraceImage;
  isCover?: boolean; // page 1 can be flagged as the book's front cover
  coverBackgroundColor?: string; // solid RGB fill, only used while isCover is true
  fillDataUrl?: string; // Color mode's raster paint layer (rasterFloodFill.ts), serialized as a PNG data URL so it survives page navigation/reload/autosave
  completedAt?: string; // the child tapped "I'm done!" in the coloring view — earns a sticker, shows in their gallery
  isBlankBack?: boolean; // an intentionally empty reverse side (single-sided coloring pages) — inserted/removed as a set by the filmstrip's "Blank backs" action
  background?: PageBackground; // color / gradient / picture under everything (pattern and objects included)
  inColor?: boolean; // a finished color page (not for coloring in) — prints with color ink, see ProfitDialog
  editorial?: PageEditorial; // phase 2: the editorial layout this page follows (absent: a free page, as before)
  thumbnailDataUrl?: string; // Low-res snapshot of the full rendered page (ink + fills + objects), captured on page-switch/export — real preview art for Library/Assemble instead of the striped placeholder
}

/** What's painted under a page, edge to edge (bleed included) — its own canvas layer, below the pattern and the objects. */
export interface PageBackground {
  color?: string;
  /** Top to bottom. */
  gradient?: [string, string];
  /** A full-page picture (an AI scene), fitted to cover the page. */
  image?: string;
  /** 0–1; faded pictures keep what's on top readable. Default 1. */
  imageOpacity?: number;
}

export type PageTemplate = "blank" | "storybook" | "border-frame" | "belongs-to" | "color-test" | "copyright" | "certificate" | "stickers";

/** Mirror drawing for the pen/eraser: every stroke is repeated across the page's center axes or rotated around its center. */
export type SymmetryMode = "off" | "mirror-x" | "mirror-y" | "quad" | "radial-6" | "radial-8";

// What the Sidebar has "armed" for the next canvas click to place.
export type PendingPlacement =
  | { kind: "stamp"; src: string; naturalSize?: { width: number; height: number }; filter?: StampFilter; threshold?: number }
  | { kind: "shape"; shapeKind: ShapeKind }
  | { kind: "text"; fontFamily: string; fontSize: number; fill?: string };

/** Any subset of a placed object's editable fields — one entry of a batched canvas update (a multi-object drag/transform commits as a single undo step). */
export type ObjectChanges = Partial<Omit<StampData, "kind" | "id">> & Partial<Omit<ShapeData, "kind" | "id">> & Partial<Omit<TextData, "kind" | "id">>;

export interface ObjectUpdate {
  id: string;
  changes: ObjectChanges;
}

/** KDP paper stock — sets the spine width (see utils/coverGeometry.ts). */
export type PaperType = "white" | "cream" | "color";

/**
 * The wrap-around paperback cover: one canvas spanning back + spine + front
 * (+ bleed). `spineWidth` records the spine it was laid out for, so content
 * can follow when the page count (and so the spine) changes.
 */
export interface CoverDesign {
  page: BookPage;
  spineWidth: number;
}
