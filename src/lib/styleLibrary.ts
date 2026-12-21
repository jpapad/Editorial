// The visual style library (Pagewright 2.0, phase 1B): curated presets with
// a complete art direction each — what the image model is told, what it
// must avoid, the palette, light, texture, composition and where the words
// go — plus the user's own custom styles. A book records a SNAPSHOT of the
// style it was made with (id, version and every setting), so editing or
// updating a style never silently changes a book already in production.
//
// Every preset is original art direction described in words: never "in the
// style of" a named artist, studio, book, film or character (a unit test
// checks the prompts). Pure data and pure functions: safe in the browser
// and on the server.

import { ART_STYLES, PALETTES } from "@/lib/pictureBookStyles";
import { EL } from "@/lib/i18n-el";
import previewManifest from "../../public/style-previews/manifest.json";

/** Bump when the preset shape changes (stored snapshots carry it). */
export const STYLE_SCHEMA_VERSION = 1;

export type StyleFamily = "children" | "fantasy-editorial" | "coloring" | "culinary" | "classic" | "custom";
export type BookCategory = "picture-book" | "fairy-tale" | "coloring-book" | "activity-book" | "fantasy" | "non-fiction" | "history" | "cookbook";
export type Audience = "toddlers" | "children" | "middle-grade" | "teens" | "adults";
/** What a style draws: a finished color illustration, or outlines to color in. */
export type StyleOutput = "color" | "lineart";

export interface Localized {
  el: string;
  en: string;
}

export interface StylePalette {
  id: string;
  name: Localized;
  colors: string[];
  /** What the model is told about color ("" = leave it to the master prompt). */
  prompt: string;
}

export interface StylePreview {
  /** A path under /style-previews/ (a generated picture) — null until one is generated. */
  src: string | null;
  /**
   * "generated": a real picture made by the image model with this style and approved by a person.
   * "candidate": a real picture awaiting human review (shown as such). "placeholder": none yet,
   * or the only ones were rejected.
   */
  status: "generated" | "candidate" | "placeholder";
  /** The style version the preview was made for: an older preview is flagged as such. */
  styleVersion?: number;
  model?: string;
  width?: number;
  height?: number;
}

export interface StylePreset {
  schema: number;
  id: string;
  version: number;
  family: StyleFamily;
  name: Localized;
  description: Localized;
  preview: StylePreview;
  /** Further previews (other subjects) — none yet. */
  extraPreviews: StylePreview[];
  categories: BookCategory[];
  audiences: Audience[];
  output: StyleOutput;
  /** The art direction every picture gets. */
  masterPrompt: string;
  /** What the model must not do. */
  negative: string[];
  /** The first is the default. */
  palettes: StylePalette[];
  lighting: string;
  texture: string;
  rendering: string;
  detail: "low" | "medium" | "high";
  composition: string[];
  /** Where words sit well on these pictures. */
  textSafe: string;
  /** Google image ratios this style suits, best first. */
  aspectRatios: string[];
  /** "print" (Google's Pro model) where fine texture or detail needs it. */
  quality: "draft" | "print";
  /** Which references help this style most (character sheets, a finished page…). */
  references: string;
  /** Only facts checked for this preset; null when nothing specific is known. */
  commercialNotes: string | null;
  /** Two colors for compact swatches. */
  swatch: [string, string];
}

const NO_TEXT = "no text, letters, numbers, signatures or watermarks in the picture";
const NO_IMITATION = "no imitation of any named artist, studio, film, book or existing character";

const pal = (id: string, en: string, el: string, colors: string[], prompt: string): StylePalette => ({ id, name: { en, el }, colors, prompt });

/** The previews that exist (scripts/style-previews.mts writes the manifest). */
const PREVIEWS = previewManifest as Record<string, { src: string; styleVersion: number; model: string; width: number; height: number; review?: { status: string } }>;

function preview(id: string, version: number): StylePreview {
  const p = PREVIEWS[id];
  // A preview of an older version of the style no longer shows it truly; a rejected or failed one never stands for it.
  if (!p || p.styleVersion !== version) return { src: null, status: "placeholder" };
  const review = p.review?.status ?? "candidate";
  if (review !== "approved" && review !== "candidate") return { src: null, status: "placeholder" };
  return { src: p.src, status: review === "approved" ? "generated" : "candidate", styleVersion: p.styleVersion, model: p.model, width: p.width, height: p.height };
}

type PresetInput = Omit<StylePreset, "schema" | "preview" | "extraPreviews" | "commercialNotes"> & { commercialNotes?: string | null };
const preset = (p: PresetInput): StylePreset => ({ schema: STYLE_SCHEMA_VERSION, preview: preview(p.id, p.version), extraPreviews: [], commercialNotes: null, ...p });

export const STYLE_PRESETS: StylePreset[] = [
  // ---- children's illustration
  preset({
    id: "magical-watercolor",
    version: 1,
    family: "children",
    name: { en: "Magical Watercolor", el: "Μαγική ακουαρέλα" },
    description: { en: "Luminous transparent washes, soft blooms of color and glowing light — dreamy bedtime stories.", el: "Φωτεινές διάφανες πινελιές, απαλά «ανθίσματα» χρώματος και λαμπερό φως — ονειρικές ιστορίες για πριν τον ύπνο." },
    categories: ["picture-book", "fairy-tale"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: "Children's picture-book illustration in luminous traditional watercolor: transparent layered washes, soft wet-in-wet blooms at the edges of shapes, delicate fine ink or pencil linework only where it helps, gentle sparkle of light, rounded friendly characters with expressive eyes, a sense of quiet magic.",
    negative: ["no hard digital gradients or airbrush", "no 3D rendering", "no heavy black outlines", NO_TEXT, NO_IMITATION],
    palettes: [pal("dusk-glow", "Dusk glow", "Λάμψη σούρουπου", ["#f6d58e", "#e9a6a6", "#a7c7e7", "#6b7fb3"], "Color palette: warm golden light against soft rose, powder blue and twilight indigo."), pal("meadow", "Meadow", "Λιβάδι", ["#cde7b0", "#a3c4bc", "#f7e3af", "#f2a65a"], "Color palette: fresh meadow greens, soft teal, butter yellow and a touch of apricot.")],
    lighting: "Soft glowing light from one warm source, with luminous highlights left as bare paper.",
    texture: "Visible cold-press watercolor paper grain and natural pigment granulation.",
    rendering: "Hand-painted look; transparent layers; edges soft and occasionally lost.",
    detail: "medium",
    composition: ["one clear focal point", "generous breathing room around the characters", "background dissolving softly toward the edges"],
    textSafe: "Soft washed sky or paper-white areas — top third or bottom band.",
    aspectRatios: ["1:1", "3:4", "4:3"],
    quality: "print",
    references: "Character model sheets for every recurring character; one finished page as a style sample after the first.",
    swatch: ["#a7c7e7", "#f6d58e"],
  }),
  preset({
    // Composition-first (the Gold Standard pipeline): the painting fills the whole frame and leaves the page's
    // planned text area naturally quiet. A separate preset — Magical Watercolor and the books made with it are unchanged.
    id: "premium-watercolor",
    version: 1,
    family: "children",
    name: { en: "Premium Watercolor", el: "Premium ακουαρέλα" },
    description: { en: "Rich textured watercolor and gouache, detailed natural worlds, atmospheric light and cinematic depth — full-page storybook paintings with room for the words built into the scene.", el: "Πλούσια ακουαρέλα και γκουάς με υφή, λεπτομερείς φυσικοί κόσμοι, ατμοσφαιρικό φως και κινηματογραφικό βάθος — ολοσέλιδες εικόνες παραμυθιού με χώρο για τις λέξεις μέσα στη σκηνή." },
    categories: ["picture-book", "fairy-tale"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: "A premium hand-painted storybook illustration in rich, textured watercolor with opaque gouache accents: a detailed natural environment, atmospheric layered light, warm expressive characters and a cohesive harmonious palette, with cinematic depth — a distinct foreground, middle ground and background. The painting fills the whole frame: the environment continues to every edge.",
    negative: ["no vignette fade, white or paper margin, border or frame", "no picture of a book, page or print (no mock-up), no fold or gutter shadow", "no black or coloured bars", "no speech bubbles", "no 3D rendering", "no heavy black outlines", NO_TEXT, NO_IMITATION],
    palettes: [pal("moonlit-dusk", "Moonlit dusk", "Φεγγαρόφωτο σούρουπο", ["#f3c969", "#e8a87c", "#6c8ebf", "#23395b"], "Color palette: warm moon-gold and peach light against dusky blue and deep night indigo, with mossy forest greens."), pal("golden-forest", "Golden forest", "Χρυσό δάσος", ["#e9c46a", "#8ab17d", "#2a9d8f", "#5b4636"], "Color palette: golden-hour light, sage and moss greens, cool stream teal and warm bark browns.")],
    lighting: "Atmospheric, directional light with a clear warm source, glowing highlights and soft coloured shadows.",
    texture: "Visible watercolor paper grain, pigment granulation and the opaque touch of gouache in the light accents.",
    rendering: "Hand-painted; layered washes with crisp gouache details on the characters; the scene painted right to the edges of the picture.",
    detail: "high",
    composition: ["the composition the page asks for (camera, subject place and scale), never by default a centred portrait", "a clear focal point placed on the thirds", "depth from foreground to background", "the page's text area kept naturally quiet within the painted scene"],
    textSafe: "Exactly the area the page's composition names — open sky, mist, still water or shadowed ground, part of the painting.",
    aspectRatios: ["1:1", "3:4", "4:3"],
    quality: "print",
    references: "Character model sheets for every recurring character; their sheets attached to every page.",
    swatch: ["#6c8ebf", "#f3c969"],
  }),
  preset({
    id: "cinematic-3d",
    version: 1,
    family: "children",
    name: { en: "Cinematic 3D", el: "Κινηματογραφικό 3D" },
    description: { en: "Rounded 3D characters, warm cinematic lighting and depth of field — bright, modern, full of feeling.", el: "Στρογγυλεμένοι 3D χαρακτήρες, ζεστός κινηματογραφικός φωτισμός και βάθος πεδίου — φωτεινό, σύγχρονο, γεμάτο συναίσθημα." },
    categories: ["picture-book", "fairy-tale", "fantasy"],
    audiences: ["toddlers", "children", "middle-grade"],
    output: "color",
    masterPrompt: "Original stylized 3D children's book illustration: appealing rounded characters with slightly oversized heads and expressive eyes, soft subsurface skin and fur, believable small-scale materials, a cinematic camera with gentle depth of field, rich but friendly color and a warm, emotional mood.",
    negative: ["no photorealistic humans", "no uncanny or plastic-looking faces", "no harsh specular highlights", NO_TEXT, NO_IMITATION],
    palettes: [pal("golden-hour", "Golden hour", "Χρυσή ώρα", ["#ffb347", "#ff7f50", "#5d8aa8", "#2e4057"], "Color palette: golden-hour oranges and peach with cool blue shadows."), pal("candy", "Candy bright", "Ζαχαρωτό", ["#ff8fab", "#ffd166", "#06d6a0", "#118ab2"], "Color palette: bright candy pink, sunny yellow, mint and ocean blue.")],
    lighting: "Three-point cinematic light: a warm key light, soft fill and a rim light separating characters from the background.",
    texture: "Fine, believable material texture (felt, fur, wood, fabric) at a friendly, simplified scale.",
    rendering: "Polished stylized 3D render with soft global illumination and gentle depth of field.",
    detail: "high",
    composition: ["a strong silhouette for the main character", "depth: foreground, middle ground, background", "eye-level or slightly low camera"],
    textSafe: "Out-of-focus background or open sky — keep the words off faces.",
    aspectRatios: ["4:3", "1:1", "16:9"],
    quality: "print",
    references: "Model sheets matter most here: material and proportion drift is easy to see in 3D.",
    swatch: ["#ffb347", "#5d8aa8"],
  }),
  preset({
    id: "gouache-storybook",
    version: 1,
    family: "children",
    name: { en: "Gouache Storybook", el: "Γκουάς παραμυθιού" },
    description: { en: "Opaque matte paint, simple bold shapes and a warm mid-century charm.", el: "Αδιαφανές ματ χρώμα, απλά τολμηρά σχήματα και ζεστή γοητεία μιας άλλης εποχής." },
    categories: ["picture-book", "fairy-tale"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: "Children's picture-book illustration in opaque gouache: flat matte areas of color with subtle dry-brush texture, simplified stylized shapes and characters, a limited harmonious palette, shapes defined by color rather than outlines, cosy and timeless.",
    negative: ["no outlines around every shape", "no glossy or 3D look", "no photographic detail", NO_TEXT, NO_IMITATION],
    palettes: [pal("terracotta", "Terracotta & teal", "Τερακότα & πετρόλ", ["#e07a5f", "#f2cc8f", "#81b29a", "#3d405b"], "Color palette: terracotta, sand, sage and deep slate."), pal("orchard", "Orchard", "Περιβόλι", ["#f4a261", "#e9c46a", "#2a9d8f", "#264653"], "Color palette: orange, mustard, teal and dark petrol.")],
    lighting: "Even, gentle daylight; shadows as simple flat shapes of a darker tone.",
    texture: "Matte paint with dry-brush edges and slight paper tooth.",
    rendering: "Flat graphic shapes, layered like cut paint; little to no gradients.",
    detail: "low",
    composition: ["bold simple silhouettes", "pattern used for foliage and fabrics", "clear figure–ground separation"],
    textSafe: "Large flat color fields — sky, wall or grass.",
    aspectRatios: ["1:1", "4:3", "3:4"],
    quality: "draft",
    references: "Model sheets; a limited palette stays steadier with one finished page as a sample.",
    swatch: ["#e07a5f", "#3d405b"],
  }),
  preset({
    id: "colored-pencil",
    version: 1,
    family: "children",
    name: { en: "Colored Pencil", el: "Ξυλομπογιές" },
    description: { en: "Hand-drawn strokes, soft hatching and paper grain — tender, nostalgic and personal.", el: "Χειροποίητες γραμμές, απαλή διαγράμμιση και κόκκος χαρτιού — τρυφερό, νοσταλγικό και προσωπικό." },
    categories: ["picture-book", "fairy-tale", "non-fiction"],
    audiences: ["toddlers", "children", "middle-grade"],
    output: "color",
    masterPrompt: "Children's book illustration in colored pencil over light graphite: visible directional strokes, soft layered hatching, gentle color blending, slightly sketchy lively contour lines, warm and intimate.",
    negative: ["no smooth digital fills", "no airbrushed gradients", "no 3D render", NO_TEXT, NO_IMITATION],
    palettes: [pal("warm-sketch", "Warm sketchbook", "Ζεστό σκίτσο", ["#e8a87c", "#d5a6bd", "#85c1a8", "#5c6b73"], "Color palette: warm apricot, dusty pink, soft green and graphite gray.")],
    lighting: "Soft side light; shading built from denser hatching.",
    texture: "Strong paper grain showing through the pencil layers.",
    rendering: "Traditional pencil, strokes visible everywhere, white paper left around shapes.",
    detail: "medium",
    composition: ["vignette edges that fade into the paper", "characters drawn large", "simple suggested backgrounds"],
    textSafe: "The white paper around the vignette.",
    aspectRatios: ["1:1", "3:4", "4:3"],
    quality: "print",
    references: "Model sheets; a finished page keeps the stroke density steady.",
    swatch: ["#e8a87c", "#85c1a8"],
  }),
  preset({
    id: "paper-craft",
    version: 1,
    family: "children",
    name: { en: "Paper Craft", el: "Χαρτοκοπτική" },
    description: { en: "Layered cut paper with real depth and soft shadows — playful and handmade.", el: "Στρώσεις κομμένου χαρτιού με πραγματικό βάθος και απαλές σκιές — παιχνιδιάρικο και χειροποίητο." },
    categories: ["picture-book", "activity-book", "non-fiction"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: "Children's book illustration made of layered cut and torn paper: matte colored papers with subtle fiber texture, crisp cut edges and soft torn edges, real depth from soft drop shadows between layers, simple bold shapes, photographed flat from the front like a handmade diorama.",
    negative: ["no drawn outlines", "no glossy plastic", "no painterly brush strokes", NO_TEXT, NO_IMITATION],
    palettes: [pal("craft-box", "Craft box", "Κουτί χειροτεχνίας", ["#e76f51", "#f4a261", "#2a9d8f", "#e9c46a"], "Color palette: coral, apricot, teal and mustard papers."), pal("seaside", "Seaside", "Ακρογιαλιά", ["#8ecae6", "#219ebc", "#ffb703", "#fefae0"], "Color palette: sky blue, sea blue, sun yellow and cream papers.")],
    lighting: "Soft studio light from the upper left, casting short shadows between paper layers.",
    texture: "Paper fibers, slight deckle on torn edges.",
    rendering: "Physical paper diorama, shallow depth, everything made of paper.",
    detail: "low",
    composition: ["stacked layers from back to front", "big readable shapes", "a few small paper details for charm"],
    textSafe: "A plain paper layer (sky or ground) with nothing on it.",
    aspectRatios: ["4:3", "1:1"],
    quality: "draft",
    references: "Model sheets; keep each character's paper colors listed in their description.",
    swatch: ["#e76f51", "#2a9d8f"],
  }),
  preset({
    id: "clay-illustration",
    version: 1,
    family: "children",
    name: { en: "Clay Illustration", el: "Πηλός" },
    description: { en: "Hand-modelled clay characters and sets, with fingerprints and soft studio light.", el: "Χειροποίητοι χαρακτήρες και σκηνικά από πηλό, με αποτυπώματα δακτύλων και απαλό φως στούντιο." },
    categories: ["picture-book", "activity-book"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: "Children's book illustration of hand-modelled plasticine clay characters and a miniature clay set: soft rounded forms, visible fingerprints and tool marks, slightly imperfect handmade charm, photographed like a tabletop miniature.",
    negative: ["no smooth CGI plastic", "no realistic human skin", "no drawn outlines", NO_TEXT, NO_IMITATION],
    palettes: [pal("playdough", "Play clay", "Πλαστελίνη", ["#ffcad4", "#b0e0a8", "#ffe066", "#8ecae6"], "Color palette: soft pink, pistachio, lemon and sky-blue clay.")],
    lighting: "Soft studio key light with a gentle bounce; small contact shadows under every object.",
    texture: "Matte clay with fingerprints, tiny tool marks and slight dust.",
    rendering: "Miniature photography look, shallow depth of field.",
    detail: "medium",
    composition: ["a small stage-like set", "characters large in frame", "slightly high tabletop camera"],
    textSafe: "The plain backdrop or tabletop surface.",
    aspectRatios: ["4:3", "1:1"],
    quality: "print",
    references: "Model sheets; clay colors and shapes drift without them.",
    swatch: ["#ffcad4", "#b0e0a8"],
  }),
  // ---- fantasy and editorial
  preset({
    id: "cinematic-fantasy",
    version: 1,
    family: "fantasy-editorial",
    name: { en: "Cinematic Fantasy", el: "Κινηματογραφική φαντασία" },
    description: { en: "Epic painted worlds with atmosphere, scale and dramatic light — for older readers.", el: "Επικοί ζωγραφισμένοι κόσμοι με ατμόσφαιρα, κλίμακα και δραματικό φως — για μεγαλύτερους αναγνώστες." },
    categories: ["fantasy", "fairy-tale"],
    audiences: ["middle-grade", "teens", "adults"],
    output: "color",
    masterPrompt: "Original painterly fantasy illustration: an epic sense of scale, atmospheric perspective with mist and light shafts, rich detailed environments and architecture, dramatic but readable lighting, a painted digital finish with visible brushwork.",
    negative: ["no gore or frightening horror", "no photographic look", "no recognisable game or film franchise elements", NO_TEXT, NO_IMITATION],
    palettes: [pal("twilight", "Twilight realm", "Βασίλειο λυκόφωτος", ["#1d3557", "#457b9d", "#e9c46a", "#f1faee"], "Color palette: deep blue twilight, teal haze and golden magical light."), pal("ember", "Ember", "Θράκα", ["#3d0c11", "#9d0208", "#f48c06", "#ffba08"], "Color palette: dark crimson, ember red and glowing amber.")],
    lighting: "Dramatic directional light with volumetric shafts and glowing magical sources.",
    texture: "Painterly brushwork, softer in the distance.",
    rendering: "Concept-art quality painting with atmospheric depth.",
    detail: "high",
    composition: ["strong leading lines toward the focal point", "a small figure against a vast setting for scale", "layered depth with haze"],
    textSafe: "Misty sky or dark negative space — top or one side.",
    aspectRatios: ["16:9", "3:4", "4:3"],
    quality: "print",
    references: "Environment references for recurring places; character sheets for heroes.",
    swatch: ["#1d3557", "#e9c46a"],
  }),
  preset({
    id: "vintage-encyclopedia",
    version: 1,
    family: "fantasy-editorial",
    name: { en: "Vintage Encyclopedia", el: "Παλιά εγκυκλοπαίδεια" },
    description: { en: "Precise engraved line and gentle hand tinting on aged paper — for knowledge books.", el: "Ακριβής χαρακτική γραμμή και απαλός χειροποίητος χρωματισμός σε παλιωμένο χαρτί — για βιβλία γνώσεων." },
    categories: ["non-fiction", "history"],
    audiences: ["children", "middle-grade", "adults"],
    output: "color",
    masterPrompt: "Original educational plate in the manner of a classic natural-history illustration: precise fine engraved linework and cross-hatching, gentle transparent hand-tinted color, the subject shown clearly and accurately on a plain aged-paper background, calm and scholarly.",
    negative: ["no modern digital gloss", "no cartoon exaggeration", "no labels, captions or numbers drawn in", NO_TEXT, NO_IMITATION],
    palettes: [pal("aged-plate", "Aged plate", "Παλιά πινακίδα", ["#f3e9d2", "#c9ada7", "#7f5539", "#5e6472"], "Color palette: muted earth tones, faded greens and ochres on warm cream paper.")],
    lighting: "Even, diffuse light that shows form and detail.",
    texture: "Aged off-white paper with faint foxing; engraved line texture.",
    rendering: "Copperplate-like line art with light watercolor tinting.",
    detail: "high",
    composition: ["the subject isolated and centered", "clear silhouette and accurate proportions", "generous plain margins"],
    textSafe: "The plain paper margins (captions are set by the layout, never drawn).",
    aspectRatios: ["3:4", "1:1"],
    quality: "print",
    references: "A reference photo of the real subject improves accuracy.",
    swatch: ["#f3e9d2", "#7f5539"],
  }),
  preset({
    id: "historical-illustration",
    version: 1,
    family: "fantasy-editorial",
    name: { en: "Historical Illustration", el: "Ιστορική εικονογράφηση" },
    description: { en: "Rich, accurate scenes of the past with period detail — for history and heritage books.", el: "Πλούσιες, ακριβείς σκηνές του παρελθόντος με λεπτομέρειες εποχής — για βιβλία ιστορίας και παράδοσης." },
    categories: ["history", "non-fiction"],
    audiences: ["children", "middle-grade", "teens", "adults"],
    output: "color",
    masterPrompt: "Original detailed historical illustration: a lively, well-researched scene of everyday life in the past, accurate clothing, tools and architecture for the period described, natural poses, painted with traditional oil-and-gouache richness and clear storytelling.",
    negative: ["no anachronisms (no modern objects, clothes or buildings)", "no violence shown graphically", "no fantasy creatures unless asked", NO_TEXT, NO_IMITATION],
    palettes: [pal("earth", "Earth & stone", "Γη & πέτρα", ["#a68a64", "#6b705c", "#cb997e", "#3f4238"], "Color palette: natural earth pigments — ochre, umber, olive and stone gray.")],
    lighting: "Natural daylight appropriate to the place and season.",
    texture: "Traditional painted surface, subtle canvas texture.",
    rendering: "Narrative realism, slightly stylized for clarity.",
    detail: "high",
    composition: ["a readable main action", "secondary figures showing daily life", "architecture that sets time and place"],
    textSafe: "Sky or a quiet wall — top band.",
    aspectRatios: ["4:3", "16:9", "3:4"],
    quality: "print",
    references: "Period reference images (clothing, buildings) are the most useful.",
    swatch: ["#a68a64", "#3f4238"],
  }),
  // ---- coloring books (outlines to color in)
  preset({
    id: "bold-easy-coloring",
    version: 1,
    family: "coloring",
    name: { en: "Bold & Easy Coloring", el: "Χοντρή & εύκολη ζωγραφική" },
    description: { en: "Thick outlines and big simple shapes — easy, joyful coloring for little hands.", el: "Χοντρές γραμμές και μεγάλα απλά σχήματα — εύκολη, χαρούμενη ζωγραφική για μικρά χέρια." },
    categories: ["coloring-book", "activity-book"],
    audiences: ["toddlers", "children", "adults"],
    output: "lineart",
    masterPrompt: "Bold and easy coloring page: very thick, smooth, uniform black outlines, big simple closed shapes with large areas to color, a single clear subject with only a few supporting elements, friendly and uncluttered.",
    negative: ["no shading, gray, gradients or fills", "no tiny details or thin lines", "no color", NO_TEXT, NO_IMITATION],
    palettes: [pal("ink", "Black ink on white", "Μαύρο μελάνι σε λευκό", ["#111111", "#ffffff"], "")],
    lighting: "None — flat outlines only.",
    texture: "None — clean vector-like lines.",
    rendering: "Clean black line art on pure white.",
    detail: "low",
    composition: ["the subject large and centered", "everything inside the page with a white margin", "closed shapes only"],
    textSafe: "A white band above or below the subject.",
    aspectRatios: ["3:4", "1:1"],
    quality: "draft",
    references: "A finished page as a style sample keeps line weight steady across the book.",
    swatch: ["#111111", "#ffe066"],
  }),
  preset({
    id: "detailed-coloring",
    version: 1,
    family: "coloring",
    name: { en: "Detailed Coloring", el: "Λεπτομερής ζωγραφική" },
    description: { en: "Fine, intricate linework with patterns and texture — absorbing coloring for older kids and adults.", el: "Λεπτή, περίτεχνη γραμμή με μοτίβα και υφές — συναρπαστική ζωγραφική για μεγαλύτερα παιδιά και ενήλικες." },
    categories: ["coloring-book"],
    audiences: ["middle-grade", "teens", "adults"],
    output: "lineart",
    masterPrompt: "Detailed coloring page: clean fine-to-medium black outlines, intricate decorative patterns inside shapes (leaves, waves, florals, tiles), a full scene with foreground and background, every area closed so it can be colored.",
    negative: ["no shading, gray, gradients or solid black fills", "no color", "no broken or open outlines", NO_TEXT, NO_IMITATION],
    palettes: [pal("ink", "Black ink on white", "Μαύρο μελάνι σε λευκό", ["#111111", "#ffffff"], "")],
    lighting: "None — flat outlines only.",
    texture: "Pattern instead of texture: decorative line motifs.",
    rendering: "Crisp black line art on pure white.",
    detail: "high",
    composition: ["a full, balanced scene", "patterns that vary between areas", "a white margin around the edge"],
    textSafe: "A white margin band.",
    aspectRatios: ["3:4", "1:1"],
    quality: "print",
    references: "A finished page as a style sample keeps pattern density steady.",
    swatch: ["#111111", "#c39bd3"],
  }),
  // ---- culinary publishing
  preset({
    id: "culinary-editorial",
    version: 1,
    family: "culinary",
    name: { en: "Culinary Editorial", el: "Γαστρονομικό editorial" },
    description: { en: "Appetising painted food with natural light and elegant layouts — for cookbooks and recipe cards.", el: "Λαχταριστό ζωγραφισμένο φαγητό με φυσικό φως και κομψή διάταξη — για βιβλία μαγειρικής και κάρτες συνταγών." },
    categories: ["cookbook", "non-fiction"],
    audiences: ["children", "teens", "adults"],
    output: "color",
    masterPrompt: "Original editorial food illustration: appetising, accurate dishes and ingredients painted in rich gouache-and-watercolor, natural window light, fresh textures (crisp, glossy, flaky), simple props and linen, an elegant magazine-quality composition.",
    negative: ["no plastic-looking or oversaturated food", "no brand names or packaging logos", "no hands or faces unless asked", NO_TEXT, NO_IMITATION],
    palettes: [pal("mediterranean", "Mediterranean", "Μεσογειακή", ["#f4f1de", "#e07a5f", "#81b29a", "#3d405b"], "Color palette: warm cream, tomato red, olive green and deep blue ceramics.")],
    lighting: "Soft natural window light from the side, gentle shadows.",
    texture: "Food textures rendered lovingly; matte paper underneath.",
    rendering: "Painted editorial illustration, realistic proportions, slightly stylized.",
    detail: "high",
    composition: ["overhead or 45° view", "the dish as the hero with ingredients around it", "negative space for the recipe title"],
    textSafe: "Clean tablecloth or background area — one side or the top.",
    aspectRatios: ["4:5", "1:1", "3:4"],
    quality: "print",
    references: "A reference photo of the real dish helps accuracy.",
    swatch: ["#e07a5f", "#81b29a"],
  }),
];

/** The original 8 picture-book styles, kept under their ids (books, sessions and series use them). */
export const CLASSIC_PRESETS: StylePreset[] = ART_STYLES.map((s) =>
  preset({
    id: s.id,
    version: 1,
    family: "classic",
    name: { en: s.label, el: EL[s.label] ?? s.label },
    description: { en: "One of the original picture-book styles.", el: "Ένα από τα αρχικά στυλ εικονογραφημένου βιβλίου." },
    categories: ["picture-book", "fairy-tale"],
    audiences: ["toddlers", "children"],
    output: "color",
    masterPrompt: s.prompt,
    negative: [],
    // The shared color choices, "As the style" first — the same default as before.
    palettes: PALETTES.map((p) => pal(p.id, p.label, EL[p.label] ?? p.label, p.swatch, p.prompt)),
    lighting: "",
    texture: "",
    rendering: "",
    detail: "medium",
    composition: [],
    textSafe: "As the page layout asks.",
    aspectRatios: ["1:1", "4:3", "3:4"],
    quality: "draft",
    references: "Character model sheets.",
    swatch: s.swatch,
  })
);

export const ALL_PRESETS: StylePreset[] = [...STYLE_PRESETS, ...CLASSIC_PRESETS];

export const presetById = (id: unknown): StylePreset | undefined => ALL_PRESETS.find((p) => p.id === id);

export const FAMILY_LABEL: Record<StyleFamily, Localized> = {
  children: { en: "Children's illustration", el: "Παιδική εικονογράφηση" },
  "fantasy-editorial": { en: "Fantasy & editorial", el: "Φαντασία & editorial" },
  coloring: { en: "Coloring books", el: "Βιβλία ζωγραφικής" },
  culinary: { en: "Culinary", el: "Μαγειρική" },
  classic: { en: "Classic styles", el: "Κλασικά στυλ" },
  custom: { en: "My styles", el: "Τα στυλ μου" },
};

export const CATEGORY_LABEL: Record<BookCategory, Localized> = {
  "picture-book": { en: "Picture book", el: "Εικονογραφημένο" },
  "fairy-tale": { en: "Fairy tale", el: "Παραμύθι" },
  "coloring-book": { en: "Coloring book", el: "Ζωγραφική" },
  "activity-book": { en: "Activity book", el: "Δραστηριότητες" },
  fantasy: { en: "Fantasy", el: "Φαντασία" },
  "non-fiction": { en: "Non-fiction", el: "Γνώσεις" },
  history: { en: "History", el: "Ιστορία" },
  cookbook: { en: "Cookbook", el: "Μαγειρική" },
};

// ---------------------------------------------------------------- snapshots

/**
 * Everything a picture needs from a style, frozen into the book: the preset
 * (or custom style) id and version, and every setting after the book's own
 * overrides. Generation always uses the snapshot, never the live preset.
 */
export interface StyleSnapshot {
  schema: number;
  id: string;
  version: number;
  source: "preset" | "custom";
  name: string;
  output: StyleOutput;
  masterPrompt: string;
  negative: string[];
  /** The chosen palette's instruction ("" = the master prompt's own colors). */
  palette: string;
  paletteId: string;
  lighting: string;
  texture: string;
  rendering: string;
  composition: string[];
  quality: "draft" | "print";
}

/** The parts of a style a book may change for itself (they never touch the saved style). */
export type StyleOverrides = Partial<Pick<StyleSnapshot, "masterPrompt" | "negative" | "lighting" | "texture" | "composition" | "palette">>;

export function snapshotOf(preset: StylePreset, options: { paletteId?: string; overrides?: StyleOverrides; source?: "preset" | "custom" } = {}): StyleSnapshot {
  const p = preset.palettes.find((x) => x.id === options.paletteId) ?? preset.palettes[0];
  const o = options.overrides ?? {};
  return cleanSnapshot({
    schema: STYLE_SCHEMA_VERSION,
    id: preset.id,
    version: preset.version,
    source: options.source ?? (preset.family === "custom" ? "custom" : "preset"),
    name: preset.name.en,
    output: preset.output,
    masterPrompt: o.masterPrompt ?? preset.masterPrompt,
    negative: o.negative ?? preset.negative,
    palette: o.palette ?? p?.prompt ?? "",
    paletteId: p?.id ?? "",
    lighting: o.lighting ?? preset.lighting,
    texture: o.texture ?? preset.texture,
    rendering: preset.rendering,
    composition: o.composition ?? preset.composition,
    quality: preset.quality,
  })!;
}

const MAX = { prompt: 1200, line: 300, list: 10, name: 80, id: 64 };
const line = (v: unknown, max = MAX.line) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => line(x)).filter(Boolean).slice(0, MAX.list) : []);

/**
 * A snapshot as received from a browser or read back from storage: every
 * field bounded and cleaned. Null when it isn't one. The server composes
 * prompts only from cleaned snapshots.
 */
export function cleanSnapshot(raw: unknown): StyleSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const id = line(s.id, MAX.id).replace(/[^a-z0-9-]/gi, "");
  const masterPrompt = line(s.masterPrompt, MAX.prompt);
  if (!id || !masterPrompt) return null;
  const version = Number(s.version);
  return {
    schema: STYLE_SCHEMA_VERSION,
    id,
    version: Number.isInteger(version) && version > 0 && version < 100_000 ? version : 1,
    source: s.source === "custom" ? "custom" : "preset",
    name: line(s.name, MAX.name) || id,
    output: s.output === "lineart" ? "lineart" : "color",
    masterPrompt,
    negative: list(s.negative),
    palette: line(s.palette),
    paletteId: line(s.paletteId, MAX.id),
    lighting: line(s.lighting),
    texture: line(s.texture),
    rendering: line(s.rendering),
    composition: list(s.composition),
    quality: s.quality === "print" ? "print" : "draft",
  };
}

/** What the image model is told about the style, from a snapshot. */
export function composeStylePrompt(s: StyleSnapshot): string {
  return [
    s.masterPrompt,
    s.palette,
    s.lighting && `Lighting: ${s.lighting}`,
    s.texture && `Texture: ${s.texture}`,
    s.rendering && `Rendering: ${s.rendering}`,
    s.composition.length ? `Composition: ${s.composition.join("; ")}.` : "",
    s.negative.length ? `Avoid: ${s.negative.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------- custom styles

export interface CustomStyle {
  id: string;
  /** Bumped on every save: a book keeps the version it was made with. */
  version: number;
  name: string;
  description: string;
  output: StyleOutput;
  basedOn: string | null;
  masterPrompt: string;
  negative: string[];
  palette: { colors: string[]; prompt: string };
  lighting: string;
  texture: string;
  composition: string[];
  quality: "draft" | "print";
  updatedAt: string;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** A custom style as stored or edited: cleaned, or null when it has no name or no art direction. */
export function cleanCustomStyle(raw: unknown): CustomStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const name = line(c.name, MAX.name);
  const masterPrompt = line(c.masterPrompt, MAX.prompt);
  if (!name || !masterPrompt) return null;
  const palette = (c.palette && typeof c.palette === "object" ? c.palette : {}) as { colors?: unknown; prompt?: unknown };
  const version = Number(c.version);
  return {
    id: line(c.id, MAX.id).replace(/[^a-z0-9-]/gi, "") || "custom",
    version: Number.isInteger(version) && version > 0 ? version : 1,
    name,
    description: line(c.description, 400),
    output: c.output === "lineart" ? "lineart" : "color",
    basedOn: typeof c.basedOn === "string" ? line(c.basedOn, MAX.id) : null,
    masterPrompt,
    negative: list(c.negative),
    palette: { colors: (Array.isArray(palette.colors) ? palette.colors : []).filter((x): x is string => typeof x === "string" && HEX.test(x)).slice(0, 6), prompt: line(palette.prompt) },
    lighting: line(c.lighting),
    texture: line(c.texture),
    composition: list(c.composition),
    quality: c.quality === "print" ? "print" : "draft",
    updatedAt: typeof c.updatedAt === "string" ? c.updatedAt.slice(0, 40) : new Date(0).toISOString(),
  };
}

/** A custom style shown and used like a preset. */
export function customPreset(c: CustomStyle): StylePreset {
  const colors = c.palette.colors.length ? c.palette.colors : ["#9aa5b1", "#d9e2ec"];
  return {
    schema: STYLE_SCHEMA_VERSION,
    id: c.id,
    version: c.version,
    family: "custom",
    name: { en: c.name, el: c.name },
    description: { en: c.description, el: c.description },
    preview: { src: null, status: "placeholder" },
    extraPreviews: [],
    categories: c.output === "lineart" ? ["coloring-book"] : ["picture-book", "fairy-tale"],
    audiences: ["children"],
    output: c.output,
    masterPrompt: c.masterPrompt,
    negative: c.negative,
    palettes: [pal("own", "Own colors", "Δικά μου χρώματα", colors, c.palette.prompt)],
    lighting: c.lighting,
    texture: c.texture,
    rendering: "",
    detail: "medium",
    composition: c.composition,
    textSafe: "",
    aspectRatios: ["1:1", "3:4", "4:3"],
    quality: c.quality,
    references: "",
    commercialNotes: null,
    swatch: [colors[0], colors[1] ?? colors[0]],
  };
}

/** A new custom style that starts as a copy of a preset (the preset itself never changes). */
export function duplicateAsCustom(p: StylePreset, name: string): CustomStyle {
  return {
    id: `custom-${Math.random().toString(36).slice(2, 10)}`,
    version: 1,
    name: name.slice(0, MAX.name),
    description: p.description.en,
    output: p.output,
    basedOn: p.id,
    masterPrompt: p.masterPrompt,
    negative: [...p.negative],
    palette: { colors: [...(p.palettes[0]?.colors ?? [])], prompt: p.palettes[0]?.prompt ?? "" },
    lighting: p.lighting,
    texture: p.texture,
    composition: [...p.composition],
    quality: p.quality,
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- finding styles

export interface StyleFilter {
  query?: string;
  family?: StyleFamily | "all" | "favorites";
  category?: BookCategory | "all";
  output?: StyleOutput;
  favorites?: string[];
  lang?: "el" | "en";
}

/** Styles matching a search and filters, in library order. */
export function filterStyles(styles: StylePreset[], f: StyleFilter): StylePreset[] {
  const q = (f.query ?? "").trim().toLowerCase();
  const fav = new Set(f.favorites ?? []);
  return styles.filter(
    (s) =>
      (!f.output || s.output === f.output) &&
      (!f.family || f.family === "all" || (f.family === "favorites" ? fav.has(s.id) : s.family === f.family)) &&
      (!f.category || f.category === "all" || s.categories.includes(f.category)) &&
      (!q || [s.name.en, s.name.el, s.description.en, s.description.el, ...s.categories.map((c) => `${CATEGORY_LABEL[c].en} ${CATEGORY_LABEL[c].el}`)].some((text) => text.toLowerCase().includes(q)))
  );
}

/** The presets made for a kind of book, best first (for the "Recommended" badge). */
export function recommendedFor(category: BookCategory, output?: StyleOutput): string[] {
  return STYLE_PRESETS.filter((s) => s.categories[0] === category && (!output || s.output === output)).map((s) => s.id);
}

// ---------------------------------------------------------------- previews

/** One subject per family, so styles of a family are easy to compare side by side. */
export const PREVIEW_SUBJECTS: Record<Exclude<StyleFamily, "classic" | "custom">, string> = {
  children: "A small curious woodland fox in a knitted scarf, sitting on a mossy log at the edge of a forest clearing, looking up at a floating dandelion seed.",
  "fantasy-editorial": "An ancient stone archway standing alone on a hillside, its opening glowing with soft light that reveals a different landscape on the other side; a lone traveller with a lantern approaching.",
  // No colors named here: a coloring page leaves every area white (the first benchmark filled a "blue door" in blue).
  coloring: "A cozy traditional Greek village café: a small building with an arched door and window shutters, two little round tables with chairs under a pergola with a few large vine leaves, two flower pots and a cat sleeping on the step. Plain ground, no paving stones.",
  culinary: "An original Mediterranean dish: a rustic baked vegetable casserole with tomatoes, aubergine and herbs in a clay dish, with olive oil, lemon and fresh oregano around it on linen.",
};

/** The prompt for a style's preview picture (scripts/style-previews.mts). Only presets with a benchmark subject have one. */
export function previewPrompt(p: StylePreset): string | null {
  if (p.family === "classic" || p.family === "custom") return null;
  const subject = PREVIEW_SUBJECTS[p.family];
  const snap = snapshotOf(p);
  return [`A preview illustration showing this visual style. The subject: ${subject}`, composeStylePrompt(snap), p.output === "lineart" ? "Black outlines on pure white only: every area is left white for coloring — no color, gray or filled areas anywhere, no border around the page." : ""].filter(Boolean).join("\n");
}
