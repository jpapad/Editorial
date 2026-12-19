// AI Line-Art Assistant — Sprint 5.
//
// Server-only (reads FAL_KEY / OPENAI_API_KEY from process.env; both
// providers are called via plain `fetch`, no SDK — this app has otherwise
// avoided pulling in dependencies it can do without, see pdfExporter.ts's
// hand-written svg-to-pdfkit types). Do NOT import this from a `"use
// client"` component — call it from a Route Handler or server action, the
// same Node-only boundary pdfExporter.ts documents.
//
// Honest limitation worth stating up front: Fal.ai and OpenAI's image
// endpoints return RASTER images (PNG), not vector paths. There is no API
// that outputs genuine SVG line art from a text prompt. This module does
// NOT pretend otherwise — `generateLineArtImage` returns a raster image
// (as a data: URI), wrapped in a minimal `<svg><image .../></svg>` shell
// only so the result is a drop-in string for the existing `svgMarkup`
// fields (SvgMainArtElement, SvgMiniItem, etc). That wrapper does not make
// it vector art: SvgNormalizer/pdfExporter's stroke-normalization has
// nothing to act on inside an `<image>`, and the preflight checker's
// THIN_STROKE rule can't see raster line weight at all. If a book needs to
// go through the same print-safety pipeline as hand-drawn SVG assets, a
// raster→vector trace step (e.g. potrace) would need to run on the
// generated PNG first — out of scope here; this module's job is prompting
// and generation only.
//
// Nano Banana (Google, services/googleImage.ts) is tried first while it's set
// up and its credit lasts — see generateLineArtWithFallback below — and any
// failure there falls through to Fal / OpenAI.

import { generateGoogleImage } from "@/services/googleImage";
import { classifyProviderError, withFailure, type ProviderFailure } from "@/lib/providerFailure";
import { realKey } from "@/services/googleClient";
import { imageDimensions } from "@/lib/imageAsset";
import { imageProviderOrder, printImageSize, type GoogleSpend, type ImageProvider, type ImageQuality } from "@/lib/googleCost";

export interface LineArtRequest {
  /** What to draw, e.g. "a friendly jellyfish". Kept separate from theme/style so callers can log/reuse it. */
  subject: string;
  /** e.g. "ocean", "space" — folded into the prompt for stylistic consistency across a book. */
  theme?: string;
  /** Physical aspect ratio hint — most providers only accept a coarse enum, not exact inches. */
  aspectRatio?: "square" | "portrait" | "landscape";
  /** The book's recurring character, described in detail — repeated in every prompt so they look the same on each page. */
  character?: string;
  /** "lineart" (default): a black outline to color in. "color": a finished, full-color picture for a color page. */
  style?: "lineart" | "color";
  /** Who colors it: sets line weight and how much detail (see AGE_STYLE). */
  age?: "3-5" | "6-8" | "9+";
  /** A redraw after the AI check found problems (lib/pageProblems.ts avoidFor): what must not happen again. */
  avoid?: string[];
  /**
   * A library style's art direction (lib/styleLibrary.ts composeStylePrompt).
   * Added to the base rules, never replacing them: a coloring page keeps its
   * black-outlines-on-white requirements whatever the style says.
   */
  styleNote?: string;
}

/** Line weight and amount of detail per age group — the same on every page of a book. */
export const AGE_STYLE: Record<NonNullable<LineArtRequest["age"]>, string> = {
  "3-5": "For ages 3–5: very thick, bold outlines and a few big, simple shapes with large areas to color; no small details.",
  "6-8": "For ages 6–8: bold outlines, a moderate amount of detail and medium-sized areas to color.",
  "9+": "For ages 9 and up: clean outlines of medium weight with richer detail and patterns, every area still closed for coloring.",
};

/** The age and "avoid" clauses every picture prompt ends with. */
function extraClauses(request: LineArtRequest): string[] {
  return [
    request.styleNote ? `Drawing style for the whole book: ${request.styleNote.replace(/\s*\n\s*/g, " ")}` : "",
    request.age && request.style !== "color" ? AGE_STYLE[request.age] : "",
    request.avoid?.length ? `Important — an earlier attempt went wrong, so make sure of this: ${request.avoid.slice(0, 6).join("; ")}.` : "",
  ];
}

export interface LineArtResult {
  provider: ImageProvider;
  /** `data:image/png;base64,...` wrapped in a minimal `<svg><image/></svg>` shell — see the module header for why this is raster, not vector. */
  svgMarkup: string;
  /** The exact prompt sent to the provider, for logging/debugging/regeneration. */
  promptUsed: string;
  /** Google only: the picture's estimated cost, for the credit counter (lib/aiSpend.ts). */
  spend?: GoogleSpend;
}

export interface RhymeRequest {
  letter: string; // e.g. "J" or "Β"
  vocabWord: string; // e.g. "Jellyfish"
  theme?: string;
}

export interface RhymeResult {
  /** Exactly two lines, no trailing punctuation guarantees beyond what the model produces. */
  lines: [string, string];
  promptUsed: string;
}

const FAL_MODEL_ENDPOINT = "https://fal.run/fal-ai/fast-sdxl"; // adjust to whatever text-to-image model your Fal.ai account has access to
const OPENAI_IMAGE_ENDPOINT = "https://api.openai.com/v1/images/generations";
export const OPENAI_CHAT_ENDPOINT = "https://api.openai.com/v1/chat/completions";
export const REQUEST_TIMEOUT_MS = 30_000;

// gpt-image-1 shuts down on 2026-10-23 (OpenAI deprecations page); its listed
// replacements are gpt-image-2.5-flare and gpt-image-2.5-sunburst. Quality is
// always sent: left out, the API picks one itself, and the price per picture
// differs more than tenfold between low and high.
export const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare";
export const OPENAI_IMAGE_QUALITY = process.env.OPENAI_IMAGE_QUALITY || "medium";
/** OpenAI's guide: "Complex prompts may take up to 2 minutes to process." */
const OPENAI_IMAGE_TIMEOUT_MS = 120_000;

/** The providers picked by API key alone (Google is chosen by credit, in imageProviderOrder). */
export type KeyedImageProvider = Exclude<ImageProvider, "google">;

/**
 * Which provider draws pictures: OpenAI when OPENAI_API_KEY is set, else
 * Fal; AI_IMAGE_PROVIDER=fal|openai forces one. Null when neither key is
 * set. Same shape as textProvider in textAi.ts.
 */
export function imageProvider(env: Record<string, string | undefined> = process.env): KeyedImageProvider | null {
  const has = { openai: Boolean(env.OPENAI_API_KEY), fal: Boolean(env.FAL_KEY) };
  const forced = env.AI_IMAGE_PROVIDER;
  if ((forced === "openai" || forced === "fal") && has[forced]) return forced;
  if (has.openai) return "openai";
  if (has.fal) return "fal";
  return null;
}

/**
 * The actual prompt-engineering: every clause here exists to push the
 * model away from its default behavior (filled color illustration) toward
 * something usable as a coloring-book page (pure outline, no shading, no
 * fill, thick clean lines that survive small print sizes).
 */
export function buildLineArtPrompt(request: LineArtRequest): string {
  const themeClause = request.theme ? ` in a ${request.theme}-themed scene` : "";
  if (request.style === "color") return buildColorPrompt(request, themeClause);
  return [
    `A simple black-and-white line art coloring book illustration of ${request.subject}${themeClause}.`,
    request.character ? `The main character is always drawn exactly like this, on every page of the book: ${request.character}. Same face, body shape, proportions, clothes and accessories — only the pose and expression may change.` : "",
    "Bold, thick, uniform black outlines only.",
    "Pure white background, no fill, no shading, no gradients, no color, no gray, no cross-hatching.",
    "Flat 2D vector-style illustration, clean closed outlines suitable for a child to color inside.",
    "No text, no watermark, no signature, no background scenery clutter — the subject only, centered.",
    ...extraClauses(request),
  ]
    .filter(Boolean)
    .join(" ");
}

/** A finished full-color picture (color pages): same subject rules, but colored, for children. */
function buildColorPrompt(request: LineArtRequest, themeClause: string): string {
  return [
    `A bright, friendly, full-color children's book illustration of ${request.subject}${themeClause}.`,
    request.character ? `The main character is always drawn exactly like this, on every page of the book: ${request.character}. Same face, body shape, proportions, clothes and accessories — only the pose and expression may change.` : "",
    "Soft cheerful colors, clean shapes, gentle shading, warm and inviting, suitable for young children.",
    "Plain white background, the subject only, centered. No text, no watermark, no signature.",
    ...extraClauses(request),
  ]
    .filter(Boolean)
    .join(" ");
}

/** For a picture drawn with a reference image of the book's character (the image edit endpoint). */
export function buildReferencePrompt(request: LineArtRequest): string {
  return [
    request.style === "color" ? "The attached image shows the main character of a children's picture book." : "The attached image shows the main character of a children's coloring book.",
    `Draw a NEW ${request.style === "color" ? "full-color picture" : "coloring page"} with that very same character — identical face, body, proportions, clothes and accessories — in this scene: ${request.subject}.`,
    "Keep the drawing style of the attached image too — the same line thickness and level of detail — so the pages belong to one book.",
    request.character ? `Character notes: ${request.character}.` : "",
    request.theme ? `Style: ${request.theme}.` : "",
    request.style === "color" ? "Bright, soft, cheerful colors, clean shapes, plain white background." : "Bold, thick, uniform black outlines only. Pure white background, no fill, no shading, no gradients, no color, no gray.",
    request.style === "color" ? "No text, no watermark." : "Clean closed outlines a child can color inside. No text, no watermark.",
    ...extraClauses(request),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * A page drawn from a reference picture of the character (OpenAI image
 * edit, OPENAI_IMAGE_MODEL): the strongest way to keep a character looking the
 * same across a book. Returns the same shape as generateLineArtImage.
 */
export async function generateLineArtFromReference(request: LineArtRequest, reference: { data: Buffer; mimeType: string }): Promise<LineArtResult> {
  const prompt = buildReferencePrompt(request);
  const size = request.aspectRatio === "landscape" ? "1536x1024" : request.aspectRatio === "square" ? "1024x1024" : "1024x1536";
  const [w, h] = size.split("x").map(Number);
  const dataUri = await openAiImageEdit([reference], prompt, size);
  return { provider: "openai", svgMarkup: wrapRasterAsSvg(dataUri, w, h), promptUsed: prompt };
}

/** OpenAI's image edit endpoint (gpt-image-1): pictures + instructions → a PNG data URI. */
async function openAiImageEdit(images: { data: Buffer; mimeType: string }[], prompt: string, size: "1024x1024" | "1024x1536" | "1536x1024"): Promise<string> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const form = new FormData();
  form.append("model", OPENAI_IMAGE_MODEL);
  form.append("quality", OPENAI_IMAGE_QUALITY);
  form.append("prompt", prompt);
  form.append("size", size);
  images.forEach((img, i) => form.append(images.length > 1 ? "image[]" : "image", new Blob([new Uint8Array(img.data)], { type: img.mimeType }), `image-${i}.png`));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OPENAI_IMAGE_TIMEOUT_MS);
  try {
    const response = await fetch(OPENAI_IMAGE_EDIT_ENDPOINT, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: controller.signal });
    if (!response.ok) throw await providerError("OpenAI", "image edit", response);
    const body = (await response.json()) as OpenAiImageResponse;
    const first = body.data?.[0];
    if (!first) throw new Error("OpenAI response contained no image data");
    return first.b64_json ? `data:image/png;base64,${first.b64_json}` : await fetchAsDataUri(first.url ?? "", controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

/** OpenAI's nearest size for a Google ratio string. */
function openAiSize(ratio: string): "1024x1024" | "1024x1536" | "1536x1024" {
  const [w, h] = ratio.split(":").map(Number);
  if (!(w > 0 && h > 0) || Math.abs(Math.log(w / h)) < 0.15) return "1024x1024";
  return w > h ? "1536x1024" : "1024x1536";
}

function aspectRatioToFalSize(aspectRatio: LineArtRequest["aspectRatio"]): string {
  switch (aspectRatio) {
    case "portrait":
      return "portrait_4_3";
    case "landscape":
      return "landscape_4_3";
    default:
      return "square_hd";
  }
}

/**
 * Said when a finished page of the same book comes along as the style to
 * follow. Models copy a reference picture wholesale unless told plainly that
 * it is only a sample, so this leads the prompt and is repeated after it.
 */
const STYLE_LEAD =
  "The attached image is ONLY a style sample: another page from the same coloring book. Create a completely NEW picture — a different scene, different background, different objects and a different layout. From the sample take nothing but the drawing style: the line thickness, the amount of detail, and the way faces, eyes and shapes are drawn.";
const STYLE_AFTER = "Remember: do not reuse the sample's background, scenery, objects or composition — only its drawing style, so the pages look like one book.";

/**
 * The prompt for Google with the pictures that go along: the character (first)
 * and/or a finished page whose style every page follows (last).
 */
export function buildGooglePrompt(request: LineArtRequest, refs: { character: boolean; style: boolean }): string {
  if (!refs.style) return refs.character ? buildReferencePrompt(request) : buildLineArtPrompt(request);
  if (!refs.character) return `${STYLE_LEAD} ${buildLineArtPrompt(request)} ${STYLE_AFTER}`;
  return `${buildReferencePrompt(request)} The last attached image is ONLY a style sample from another page of the book: match its line thickness and amount of detail, but not its scene. ${STYLE_AFTER}`;
}

/** Changing a picture in words (/api/edit-picture): the change, and everything else kept as it is. */
export function buildEditPrompt(instruction: string, style: "lineart" | "color", keep?: readonly string[]): string {
  return [
    style === "color" ? "This is a full-color illustration from a children's book." : "This is a black-and-white coloring book page.",
    `Change it like this: ${instruction.trim().slice(0, 500)}.`,
    "Keep everything else exactly as it is — the same drawing, characters, composition, size and position, and the same style and line thickness.",
    // A picture-book page drawn with a Visual Bible (phase 1D): its approved identities, spelled out (absent: the prompt is as before).
    ...(keep?.length ? keep : []),
    style === "color"
      ? "It must stay a bright, friendly children's illustration on the same background. No text or watermark unless the change asks for it."
      : "It must stay a coloring page: bold black outlines on pure white, closed shapes, no shading, no gray, no color. No text or watermark unless the change asks for it.",
  ].join(" ");
}

export type StorePhotoScene = "table" | "coloring" | "gift";
export const STORE_PHOTO_SCENES: StorePhotoScene[] = ["table", "coloring", "gift"];

/** A photo-style listing picture (Amazon, Etsy) made from the real cover — and a real page for "coloring". */
export function buildStorePhotoPrompt(scene: StorePhotoScene, withPage: boolean): string {
  const keep =
    "Use the attached cover exactly as it is: the same artwork, title and lettering, unchanged and fully readable — do not redraw, translate or re-letter it. The book is a paperback coloring book.";
  const sceneText: Record<StorePhotoScene, string> = {
    table:
      "A bright, professional product photo: the book lies at a slight angle on a light wooden table, with a few colored pencils and crayons beside it, soft natural daylight, shallow depth of field, cheerful and clean.",
    coloring: withPage
      ? "A bright, professional lifestyle photo seen from above: the book lies open on a table at the attached coloring page (the second image, reproduced exactly), which is partly colored in with colored pencils; a child's hand holds a pencil coloring it (only the hand and forearm visible); more pencils around, soft daylight. The closed cover is not needed if it doesn't fit."
      : "A bright, professional lifestyle photo seen from above: the book lies on a table next to an open page partly colored in with colored pencils; a child's hand holds a pencil (only the hand and forearm visible), soft daylight.",
    gift: "A warm, professional gift photo: the book standing upright, wrapped with a ribbon or next to a small gift box, with a few crayons, on a soft pastel background, gentle light.",
  };
  return [sceneText[scene], keep, "Square photo. No other text, no logos, no price, no watermark."].join(" ");
}

/**
 * A provider error safe to show a user: status + a plain hint. The raw
 * body goes to the server log only — providers echo request details back
 * (OpenAI's 401 even quotes part of the API key).
 */
export async function providerError(provider: string, what: string, response: Response): Promise<Error> {
  console.error(`[aiGenerator] ${provider} ${what} failed: HTTP ${response.status}`, await response.text().catch(() => ""));
  const hint =
    response.status === 401 || response.status === 403
      ? "the API key was rejected — check it in .env.local"
      : response.status === 429
        ? "rate limit or quota reached — try again later"
        : response.status >= 500
          ? "the provider had a problem — try again"
          : "the request was refused";
  return new Error(`${provider} ${what} failed (HTTP ${response.status}): ${hint}.`);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — see .env.local.example`);
  return value;
}

async function fetchAsDataUri(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Failed to download generated image (HTTP ${response.status})`);
  const contentType = response.headers.get("content-type") ?? "image/png";
  const buffer = Buffer.from(await response.arrayBuffer());
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

function wrapRasterAsSvg(dataUri: string, widthPx: number, heightPx: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${widthPx} ${heightPx}"><image href="${dataUri}" x="0" y="0" width="${widthPx}" height="${heightPx}" preserveAspectRatio="xMidYMid meet" /></svg>`;
}

interface FalImageResponse {
  images?: { url: string; width?: number; height?: number }[];
}

async function generateViaFal(prompt: string, aspectRatio: LineArtRequest["aspectRatio"]): Promise<LineArtResult> {
  const apiKey = requireEnv("FAL_KEY");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(FAL_MODEL_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, image_size: aspectRatioToFalSize(aspectRatio), num_images: 1 }),
      signal: controller.signal,
    });
    if (!response.ok) throw await providerError("Fal.ai", "request", response);

    const body = (await response.json()) as FalImageResponse;
    const image = body.images?.[0];
    if (!image?.url) throw new Error("Fal.ai response contained no image URL");

    const dataUri = await fetchAsDataUri(image.url, controller.signal);
    return { provider: "fal", svgMarkup: wrapRasterAsSvg(dataUri, image.width ?? 1024, image.height ?? 1024), promptUsed: prompt };
  } finally {
    clearTimeout(timeout);
  }
}

interface OpenAiImageResponse {
  data?: { b64_json?: string; url?: string }[];
}

async function generateViaOpenAi(prompt: string, aspectRatio: LineArtRequest["aspectRatio"]): Promise<LineArtResult> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const size = aspectRatio === "portrait" ? "1024x1536" : aspectRatio === "landscape" ? "1536x1024" : "1024x1024";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OPENAI_IMAGE_TIMEOUT_MS);

  try {
    const response = await fetch(OPENAI_IMAGE_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: OPENAI_IMAGE_MODEL, quality: OPENAI_IMAGE_QUALITY, prompt, size, n: 1 }),
      signal: controller.signal,
    });
    if (!response.ok) throw await providerError("OpenAI", "image request", response);

    const body = (await response.json()) as OpenAiImageResponse;
    const first = body.data?.[0];
    if (!first) throw new Error("OpenAI response contained no image data");

    const dataUri = first.b64_json ? `data:image/png;base64,${first.b64_json}` : await fetchAsDataUri(first.url ?? "", controller.signal);
    const [w, h] = size.split("x").map(Number);
    return { provider: "openai", svgMarkup: wrapRasterAsSvg(dataUri, w, h), promptUsed: prompt };
  } finally {
    clearTimeout(timeout);
  }
}

const OPENAI_IMAGE_EDIT_ENDPOINT = "https://api.openai.com/v1/images/edits";

/** Same line-art rules as buildLineArtPrompt, but for redrawing a given photo. */
export function buildPhotoToLineArtPrompt(note?: string): string {
  return [
    "Redraw this photo as a simple black-and-white coloring book page.",
    "Keep the main subject recognizable and its pose and proportions, but simplify details into clean, closed shapes a child can color.",
    "Bold, thick, uniform black outlines only. Pure white background, no fill, no shading, no gradients, no color, no gray.",
    "Drop busy background clutter; keep only what helps the picture.",
    note ? `Note from the creator: ${note}` : "",
    "No text, no watermark.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Photo → coloring page via OpenAI's image edit endpoint (OPENAI_IMAGE_MODEL),
 * which takes a source image plus instructions. Returns a PNG data URI.
 * UNVERIFIED AGAINST THE LIVE API in this repo (no key configured) — same
 * caveat as the rest of this module.
 */
export async function photoToLineArt(photo: { data: Buffer; mimeType: string }, note?: string): Promise<{ dataUri: string; promptUsed: string }> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const prompt = buildPhotoToLineArtPrompt(note);
  const form = new FormData();
  form.append("model", OPENAI_IMAGE_MODEL);
  form.append("quality", OPENAI_IMAGE_QUALITY);
  form.append("prompt", prompt);
  form.append("size", "1024x1536");
  form.append("image", new Blob([new Uint8Array(photo.data)], { type: photo.mimeType }), photo.mimeType === "image/png" ? "photo.png" : "photo.jpg");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OPENAI_IMAGE_TIMEOUT_MS);
  try {
    const response = await fetch(OPENAI_IMAGE_EDIT_ENDPOINT, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: controller.signal });
    if (!response.ok) throw await providerError("OpenAI", "image edit", response);
    const body = (await response.json()) as OpenAiImageResponse;
    const first = body.data?.[0];
    if (!first) throw new Error("OpenAI response contained no image data");
    const dataUri = first.b64_json ? `data:image/png;base64,${first.b64_json}` : await fetchAsDataUri(first.url ?? "", controller.signal);
    return { dataUri, promptUsed: prompt };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Generates a coloring-book-style line-art image for one subject. Uses the
 * provider asked for, else imageProvider()'s pick from the keys that are
 * set; throws if that provider's API key isn't set rather than silently
 * falling back, so a missing key fails loudly at the call site instead of
 * producing a confusing downstream error.
 */
export async function generateLineArtImage(request: LineArtRequest, provider: KeyedImageProvider | null = imageProvider()): Promise<LineArtResult> {
  if (!provider) throw new Error("No image AI key is set — add OPENAI_API_KEY or FAL_KEY to .env.local.");
  const prompt = buildLineArtPrompt(request);
  return provider === "fal" ? generateViaFal(prompt, request.aspectRatio) : generateViaOpenAi(prompt, request.aspectRatio);
}

interface OpenAiChatResponse {
  choices?: { message?: { content?: string } }[];
}

/**
 * Generates a two-line rhyming couplet for a letter page (e.g. "J is for
 * Jellyfish, swimming in the sea, / Floating with its friends so
 * carefree!"). Uses OpenAI's chat completions endpoint — there's no
 * equivalent text endpoint on Fal.ai, which is image-generation-only.
 */
export async function generateRhymingCouplet(request: RhymeRequest): Promise<RhymeResult> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const themeClause = request.theme ? ` The book's theme is ${request.theme}.` : "";
  const prompt = `Write a cheerful, G-rated, two-line rhyming couplet for a children's alphabet coloring book page about the letter "${request.letter}" and the word "${request.vocabWord}".${themeClause} Keep each line short enough for a young child to read aloud. Reply with exactly two lines and nothing else — no numbering, no quotes, no extra commentary.`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OPENAI_CHAT_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.8,
        max_tokens: 60,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw await providerError("OpenAI", "chat request", response);

    const body = (await response.json()) as OpenAiChatResponse;
    const content = body.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("OpenAI response contained no message content");

    const lines = content
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) throw new Error(`Expected a two-line couplet, got: ${JSON.stringify(content)}`);

    return { lines: [lines[0], lines[1]], promptUsed: prompt };
  } finally {
    clearTimeout(timeout);
  }
}

/** Which providers have what they need. `googleReady`: configured AND the credit lasts (the route checks both). */
function availableProviders(googleReady: boolean) {
  return { google: googleReady, fal: realKey(process.env.FAL_KEY), openai: realKey(process.env.OPENAI_API_KEY) };
}

const NO_PROVIDER = "No image provider is set up — add the GOOGLE_* variables, FAL_KEY or OPENAI_API_KEY to .env.local (see .env.local.example).";

/**
 * After one provider failed: may the next one be tried without asking
 * (phase 1E.1)? Only when the failed one certainly did no work — a refusal,
 * a 429, "unavailable". A timeout or a dropped connection may have drawn
 * (and billed) the picture, so it stops here and says so; the caller
 * records the outcome as unknown and only the user can ask again.
 */
function stopUnlessSafe(err: unknown, errors: string[]): void {
  const failure = classifyProviderError(err);
  if (!failure.fallbackAllowed) throw withFailure(new Error(errors.join(" · ")), failure);
}

/** Every provider failed: one error with each reason, carrying the last one's classification. */
function allFailed(errors: string[], last: unknown): Error {
  const failure: ProviderFailure | null = last === undefined ? null : classifyProviderError(last);
  const err = new Error(errors.join(" · "));
  return failure ? withFailure(err, failure) : err;
}

/**
 * One picture from the first provider that delivers: Google (Nano Banana)
 * while `googleReady`, then the preferred provider, then any other with a
 * key. A character reference goes to Google (Pro model, the best at keeping
 * a character the same) or OpenAI's edit endpoint; Fal ignores it. Throws
 * only when every provider failed, with each one's reason.
 */
export async function generateLineArtWithFallback(
  request: LineArtRequest,
  options: { googleReady: boolean; preferred?: "fal" | "openai"; reference?: { data: Buffer; mimeType: string } | null; styleRef?: { data: Buffer; mimeType: string } | null; quality?: ImageQuality }
): Promise<LineArtResult> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: options.preferred });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const reference = options.reference ?? null;
  // A finished page to match in style: only Google takes it (alongside the character, which comes first).
  const styleRef = options.styleRef ?? null;
  const errors: string[] = [];
  let last: unknown;
  for (const provider of order) {
    try {
      if (provider === "google") {
        const prompt = buildGooglePrompt(request, { character: Boolean(reference), style: Boolean(styleRef) });
        const images = [reference, styleRef].filter((x): x is { data: Buffer; mimeType: string } => Boolean(x));
        const r = await generateGoogleImage({ prompt, aspectRatio: request.aspectRatio, quality: options.quality, images: images.length ? images : undefined, usePro: Boolean(reference), size: printImageSize(request.style === "color" ? "color" : "lineart") });
        return { provider, svgMarkup: wrapRasterAsSvg(r.dataUri, r.width, r.height), promptUsed: prompt, spend: r.spend };
      }
      if (provider === "openai") return reference ? await generateLineArtFromReference(request, reference) : await generateViaOpenAi(buildLineArtPrompt(request), request.aspectRatio);
      return await generateViaFal(buildLineArtPrompt(request), request.aspectRatio);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}

/** Photo → coloring page from the first provider that can (Google, then OpenAI). Same contract as above. */
export async function photoToLineArtWithFallback(photo: { data: Buffer; mimeType: string }, note: string | undefined, options: { googleReady: boolean }): Promise<{ dataUri: string; promptUsed: string; spend?: GoogleSpend }> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: "openai", photo: true });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const errors: string[] = [];
  let last: unknown;
  for (const provider of order) {
    try {
      if (provider === "google") {
        const prompt = buildPhotoToLineArtPrompt(note);
        const r = await generateGoogleImage({ prompt, aspectRatio: "portrait", images: [photo] });
        return { dataUri: r.dataUri, promptUsed: prompt, spend: r.spend };
      }
      return await photoToLineArt(photo, note);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}

export interface CoverArtRequest {
  title: string;
  subtitle?: string;
  author?: string;
  /** What the book is about / what to show, in the user's words. */
  description?: string;
  /** Google's ratio string for the front panel, e.g. "3:4" (coverTemplates.coverArtRatio). */
  ratio?: string;
}

/** A finished, full-color front cover with the title (and subtitle/author) lettered into the art. */
export function buildCoverPrompt(request: CoverArtRequest): string {
  const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
  return [
    "Full-bleed print artwork for the front cover of a children's coloring book: the flat illustration itself, not a picture of a book. Full color, bright and cheerful, professional picture-book quality. The scene runs right to all four edges of the image — no border, frame, margin, backdrop, shadow, table or 3D book around it.",
    `The title text, spelled exactly and letter for letter: ${quote(request.title.trim().slice(0, 120))}, in big, bold, playful, highly readable letters in the top third.`,
    request.subtitle?.trim() ? `Smaller subtitle text, spelled exactly: ${quote(request.subtitle.trim().slice(0, 120))}.` : "",
    request.author?.trim() ? `Small author name at the bottom, spelled exactly: ${quote(request.author.trim().slice(0, 80))}.` : "",
    request.description?.trim() ? `The illustration shows: ${request.description.trim().slice(0, 400)}.` : "The illustration shows friendly characters that fit the title.",
    "Keep all lettering well inside the edges (a wide safe margin on every side, nothing near the borders). No other text, no barcode, no price, no watermark.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Cover art from Google (Pro, best at lettering) while it's ready, else OpenAI. Fal can't letter text, so it isn't tried. */
export async function generateCoverArtWithFallback(request: CoverArtRequest, options: { googleReady: boolean }): Promise<{ dataUri: string; width: number; height: number; provider: ImageProvider; spend?: GoogleSpend }> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: "openai", photo: true });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const prompt = buildCoverPrompt(request);
  const errors: string[] = [];
  let last: unknown;
  for (const provider of order) {
    try {
      if (provider === "google") {
        const r = await generateGoogleImage({ prompt, quality: "print", ratio: request.ratio ?? "3:4", size: printImageSize("cover") });
        return { dataUri: r.dataUri, width: r.width, height: r.height, provider, spend: r.spend };
      }
      const r = await generateViaOpenAi(prompt, "portrait");
      const uri = /href="([^"]+)"/.exec(r.svgMarkup)?.[1] ?? "";
      return { dataUri: uri, width: 1024, height: 1536, provider };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}

type ImageInput = { data: Buffer; mimeType: string };

/**
 * A picture changed in words (/api/edit-picture): Google first (Pro when
 * `quality` is print), then OpenAI's edit endpoint. `ratio` keeps the
 * picture's own shape (googleCost.nearestGoogleRatio).
 */
export async function editPictureWithFallback(
  picture: ImageInput,
  instruction: string,
  options: { googleReady: boolean; style: "lineart" | "color"; ratio: string; quality?: ImageQuality; keep?: readonly string[]; size?: "2K" }
): Promise<PictureBookArtResult> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: "openai", photo: true });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const prompt = buildEditPrompt(instruction, options.style, options.keep);
  const errors: string[] = [];
  let last: unknown;
  for (const provider of order) {
    try {
      if (provider === "google") {
        const r = await generateGoogleImage({ prompt, images: [picture], quality: options.quality, ratio: options.ratio, size: options.size ?? printImageSize(options.style) });
        return { dataUri: r.dataUri, width: r.width, height: r.height, provider, model: r.model, requestedSize: r.requestedSize, spend: r.spend };
      }
      const dataUri = await openAiImageEdit([picture], prompt, openAiSize(options.ratio));
      // Measured, not assumed from the size asked for.
      return { dataUri, ...measureDataUri(dataUri, "OpenAI"), provider, model: OPENAI_IMAGE_MODEL };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}

/**
 * A photo-style listing picture from the cover (and a page). Google's Pro
 * model keeps the cover's lettering best; when it fails, Google's fast model
 * tries, then OpenAI.
 */
export async function storePhotoWithFallback(
  scene: StorePhotoScene,
  coverImage: ImageInput,
  page: ImageInput | null,
  options: { googleReady: boolean }
): Promise<{ dataUri: string; width: number; height: number; provider: ImageProvider; spend: GoogleSpend[] }> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: "openai", photo: true });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const withPage = scene === "coloring" && Boolean(page);
  const prompt = buildStorePhotoPrompt(scene, withPage);
  const images = withPage && page ? [coverImage, page] : [coverImage];
  const errors: string[] = [];
  let last: unknown;
  const spend: GoogleSpend[] = [];
  for (const provider of order) {
    if (provider === "google") {
      for (const quality of ["print", "draft"] as const) {
        try {
          const r = await generateGoogleImage({ prompt, images, quality, ratio: "1:1", size: printImageSize("photo") });
          spend.push(r.spend);
          return { dataUri: r.dataUri, width: r.width, height: r.height, provider, spend };
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "Google failed");
          last = err;
          // A Pro timeout may have drawn (and billed) it: the fast model isn't asked in its place.
          stopUnlessSafe(err, errors);
        }
      }
      continue;
    }
    try {
      return { dataUri: await openAiImageEdit(images, prompt, "1024x1024"), width: 1024, height: 1024, provider, spend };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}

/** A data URI's real pixel size, read from its bytes. Throws when it isn't a readable picture. */
export function measureDataUri(dataUri: string, provider: string): { width: number; height: number } {
  const comma = dataUri.indexOf(",");
  const size = comma > 0 && /;base64$/.test(dataUri.slice(0, comma)) ? imageDimensions(Buffer.from(dataUri.slice(comma + 1), "base64")) : null;
  if (!size) throw new Error(`${provider} returned a picture that can't be read.`);
  return { width: size.width, height: size.height };
}

export interface PictureBookArtResult {
  dataUri: string;
  /** Measured from the bytes. */
  width: number;
  height: number;
  provider: ImageProvider;
  /** The model that really drew it (after any fallback). */
  model: string;
  /** The pixel size asked of the model, when it has a size choice (Google Pro). */
  requestedSize?: "1K" | "2K" | "4K";
  spend?: GoogleSpend;
}

/**
 * A picture-book picture (services/pictureBook.ts builds the prompt): a
 * character's model sheet, a page drawn from the sheets, or a page's final
 * repaint over its draft. Google first (the Pro model at 4K for "print"),
 * then OpenAI — its edit endpoint when pictures go along. Fal can't take
 * the sheets, so it isn't tried. What comes back says which provider and
 * model drew it and its real size, so a fallback picture is never passed
 * off as the 4K that was asked for.
 */
export async function pictureBookArtWithFallback(prompt: string, images: ImageInput[], options: { googleReady: boolean; ratio: string; quality: ImageQuality }): Promise<PictureBookArtResult> {
  const order = imageProviderOrder(availableProviders(options.googleReady), { preferred: "openai", photo: true });
  if (order.length === 0) throw new Error(NO_PROVIDER);
  const errors: string[] = [];
  let last: unknown;
  for (const provider of order) {
    try {
      if (provider === "google") {
        const r = await generateGoogleImage({ prompt, images: images.length ? images : undefined, quality: options.quality, ratio: options.ratio, size: printImageSize("color") });
        return { dataUri: r.dataUri, width: r.width, height: r.height, provider, model: r.model, requestedSize: r.requestedSize, spend: r.spend };
      }
      const size = openAiSize(options.ratio);
      const [w, h] = size.split("x").map(Number);
      const dataUri = images.length ? await openAiImageEdit(images.slice(0, 4), prompt, size) : (/href="([^"]+)"/.exec((await generateViaOpenAi(prompt, size === "1024x1024" ? "square" : w > h ? "landscape" : "portrait")).svgMarkup)?.[1] ?? "");
      return { dataUri, ...measureDataUri(dataUri, "OpenAI"), provider, model: OPENAI_IMAGE_MODEL };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${provider} failed`);
      last = err;
      stopUnlessSafe(err, errors);
    }
  }
  throw allFailed(errors, last);
}
