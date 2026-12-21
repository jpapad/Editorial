// Nano Banana (Google Gemini image models) — which model draws what, what a
// picture costs, and in which order the image providers are tried. Pure
// functions only (no env, no network), so they are unit-tested and safe to
// import from client code (the admin credit card uses the formatting helpers).

export type ImageProvider = "google" | "fal" | "openai";
export type ImageQuality = "draft" | "print";

/** Flash: fast and cheap (~$0.04, 1024 px). Pro: keeps a character the same across pages, 2K (~$0.13). */
export const GOOGLE_IMAGE_MODELS = { draft: "gemini-2.5-flash-image", print: "gemini-3-pro-image" } as const;

/**
 * Text jobs. `smart`: planning a book or a story, a page from instructions —
 * Gemini 4 Carbon, Google's frontier model. `fast`: editor commands,
 * translations, listing/niche ideas — Gemini 3.5 Flash (~2-3 s).
 * (The 2.5 text models were retired on 2026-10-20; 3.8 Flash and the Lite
 * models need a paid account, not the free trial.)
 */
export const GOOGLE_TEXT_MODELS = { smart: "gemini-4-carbon", fast: "gemini-3.5-flash" } as const;
/**
 * The second try for a `smart` job when Carbon times out, is overloaded or
 * isn't available: Gemini 4 Neon, faster and a little cheaper, still able to
 * plan a whole book (GOOGLE_TEXT_MODEL_ALT overrides it).
 */
export const GOOGLE_TEXT_FALLBACK_MODEL = "gemini-4-neon";
/**
 * The last try for a `smart` job when Carbon and Neon are busy (HTTP 429) or
 * unavailable: Gemini 3.5 Flash — cheaper, a separate model's quota, and
 * already this app's model for structured JSON in the `fast` jobs
 * (GOOGLE_TEXT_MODEL_LAST overrides it).
 */
export const GOOGLE_TEXT_LAST_MODEL = GOOGLE_TEXT_MODELS.fast;
export type TextTier = keyof typeof GOOGLE_TEXT_MODELS;

/**
 * List prices in USD per 1M tokens, global endpoint, standard tier (Google
 * Cloud pricing page, December 2026). `image`: picture output tokens;
 * `text`: text and thinking output; `input`: prompt and pictures sent.
 */
export const GOOGLE_PRICES: Record<string, { input: number; text: number; image: number }> = {
  "gemini-2.5-flash-image": { input: 0.3, text: 2.5, image: 30 },
  "gemini-3-pro-image": { input: 2, text: 12, image: 120 },
  "gemini-3.5-flash": { input: 1.5, text: 9, image: 9 },
  "gemini-4-hydrogen": { input: 1.5, text: 7.5, image: 7.5 },
  "gemini-4-neon": { input: 3, text: 15, image: 15 },
  "gemini-4-carbon": { input: 4, text: 20, image: 20 },
  "gemini-4-argon": { input: 4, text: 20, image: 20 },
};

/** A model not in the table is costed at the dearest rate of each kind, so the counter errs on the high side. */
const UNKNOWN_PRICE = {
  input: Math.max(...Object.values(GOOGLE_PRICES).map((p) => p.input)),
  text: Math.max(...Object.values(GOOGLE_PRICES).map((p) => p.text)),
  image: Math.max(...Object.values(GOOGLE_PRICES).map((p) => p.image)),
};

/** The usageMetadata Google returns with each response (only the fields we read). */
export interface GoogleUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
}

export interface GoogleSpend {
  model: string;
  /** What was made — kept apart on the counter (pictures vs. text requests). */
  kind?: "image" | "text";
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/**
 * One response's estimated cost. Output tokens with no breakdown are counted
 * as picture tokens (the dearer kind) unless `kind` says the reply was text.
 */
export function estimateGoogleCost(model: string, usage: GoogleUsage | undefined, kind: "image" | "text" = "image"): GoogleSpend {
  const price = GOOGLE_PRICES[model] ?? UNKNOWN_PRICE;
  const input = Math.max(0, usage?.promptTokenCount ?? 0);
  const candidates = Math.max(0, usage?.candidatesTokenCount ?? 0);
  const thoughts = Math.max(0, usage?.thoughtsTokenCount ?? 0);
  const details = usage?.candidatesTokensDetails ?? [];
  const imageTokens = details.length ? details.filter((d) => d.modality === "IMAGE").reduce((s, d) => s + Math.max(0, d.tokenCount ?? 0), 0) : kind === "text" ? 0 : candidates;
  const textTokens = Math.max(0, candidates - imageTokens) + thoughts;
  const costUsd = (input * price.input + imageTokens * price.image + textTokens * price.text) / 1_000_000;
  return { model, kind, inputTokens: input, outputTokens: candidates + thoughts, costUsd: Math.round(costUsd * 100_000) / 100_000 };
}

/** Pro when the picture must match a character reference (or print quality was asked for), Flash otherwise. */
export function googleModelFor(quality: ImageQuality, hasReference: boolean, env: { GOOGLE_IMAGE_MODEL?: string; GOOGLE_IMAGE_MODEL_PRINT?: string } = {}): string {
  return quality === "print" || hasReference ? env.GOOGLE_IMAGE_MODEL_PRINT || GOOGLE_IMAGE_MODELS.print : env.GOOGLE_IMAGE_MODEL || GOOGLE_IMAGE_MODELS.draft;
}

/**
 * Pixel size asked of the Pro model. Pictures printed as pixels — color
 * pages and covers — get 4K (a full 8.5×11 page at 300+ DPI; ~1.8× the
 * price of 2K). Line art is traced to vector after it arrives
 * (lib/lineArt.ts), so 2K gives the trace all it needs; 2K store photos are
 * well past what Amazon needs for zoom.
 */
export type GoogleImageSize = "1K" | "2K" | "4K";
export function printImageSize(kind: "lineart" | "color" | "cover" | "photo"): GoogleImageSize {
  return kind === "color" || kind === "cover" ? "4K" : "2K";
}

/** Every ratio the Gemini image models accept, as [w, h]. */
export const GOOGLE_RATIOS: [number, number][] = [[1, 1], [2, 3], [3, 2], [3, 4], [4, 3], [4, 5], [5, 4], [9, 16], [16, 9], [21, 9]];

/** The accepted ratio closest to a picture's own shape ("3:4" for 900×1200), so an edited picture keeps its shape. */
export function nearestGoogleRatio(width: number, height: number): string {
  if (!(width > 0 && height > 0)) return "1:1";
  const target = Math.log(width / height);
  let best = GOOGLE_RATIOS[0];
  for (const r of GOOGLE_RATIOS) if (Math.abs(Math.log(r[0] / r[1]) - target) < Math.abs(Math.log(best[0] / best[1]) - target)) best = r;
  return `${best[0]}:${best[1]}`;
}

/** Google's aspect-ratio string for our coarse shape (a full page is portrait). */
export function googleAspectRatio(shape: "square" | "portrait" | "landscape" | undefined): "1:1" | "3:4" | "4:3" {
  return shape === "square" ? "1:1" : shape === "landscape" ? "4:3" : "3:4";
}

/**
 * Providers to try, in order: Google first while it's set up and the credit
 * lasts, then the requested provider, then any other with a key. `photo`:
 * only providers that can redraw a given picture (Fal's model can't).
 */
export function imageProviderOrder(available: { google: boolean; fal: boolean; openai: boolean }, options: { preferred?: "fal" | "openai"; photo?: boolean } = {}): ImageProvider[] {
  const order: ImageProvider[] = ["google", options.preferred ?? "fal", options.preferred === "openai" ? "fal" : "openai"];
  return order.filter((p) => available[p] && !(options.photo && p === "fal"));
}

/** Whole days from `now` until the end of `expiresOn` (YYYY-MM-DD); negative once it has passed. */
export function daysLeft(expiresOn: string | null | undefined, now: Date = new Date()): number | null {
  if (!expiresOn) return null;
  const end = new Date(`${expiresOn}T23:59:59`);
  if (Number.isNaN(end.getTime())) return null;
  return Math.floor((end.getTime() - now.getTime()) / 86_400_000);
}

/** "$12.34" — cents for the totals; sub-cent costs (a single picture) keep 3 decimals. */
export function formatUsd(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return `$${n !== 0 && Math.abs(n) < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
}
