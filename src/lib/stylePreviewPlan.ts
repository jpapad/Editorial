// Planning the Style Library's preview pictures (scripts/style-previews.mts):
// which presets need one, the exact prompts, stable file names, and what a
// run would cost. Pure — no network, no env — so it is unit-tested and the
// script's dry run never touches a paid API.

import { GOOGLE_IMAGE_MODELS, GOOGLE_PRICES } from "@/lib/googleCost";
import { previewPrompt, type StylePreset } from "@/lib/styleLibrary";

/**
 * Where a preview stands. Only a person approves: "approved" is set by human
 * review; a new picture starts as a "candidate", or as "failed-check" when
 * the automatic checks (lib/coloringCheck.ts, for coloring styles) find
 * problems. Rejected and failed pictures are kept (history) but never shown
 * as a style's preview.
 */
export interface PreviewReview {
  status: "approved" | "candidate" | "rejected" | "failed-check";
  by: "human" | "automatic";
  at: string;
  reasons?: string[];
  note?: string;
}

export interface PreviewManifestEntry {
  src: string;
  styleVersion: number;
  model: string;
  width: number;
  height: number;
  createdAt?: string;
  promptSha?: string;
  ratio?: string;
  originalMime?: string;
  /** Google's usage figures for the request, and the cost estimated from them. */
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  /** The bytes exactly as the model returned them (docs/pagewright-2/benchmark/…). */
  original?: string;
  review?: PreviewReview;
  /** The automatic coloring-page check, when one ran (lib/coloringCheck.ts). */
  check?: { passed: boolean; problems: string[]; metrics: Record<string, unknown> };
  /** Earlier pictures of this style (rejected or replaced), kept for reference and regression tests. */
  history?: PreviewManifestEntry[];
}
export type PreviewManifest = Record<string, PreviewManifestEntry>;

export type PreviewTier = "flash" | "pro-2k" | "pro-4k";

/**
 * Typical output tokens per picture — Google bills picture output by tokens:
 * Flash ~1290 for 1024 px; Pro ~1120 for 1K/2K and ~2000 for 4K (Google
 * Cloud pricing notes, December 2026). Prompts here are ~250 input tokens.
 */
export const PREVIEW_TIERS: Record<PreviewTier, { model: string; size?: "2K" | "4K"; outputTokens: number; label: string }> = {
  flash: { model: GOOGLE_IMAGE_MODELS.draft, outputTokens: 1290, label: "Flash, ~1024×768" },
  "pro-2k": { model: GOOGLE_IMAGE_MODELS.print, size: "2K", outputTokens: 1120, label: "Pro 2K, ~2048×1536" },
  "pro-4k": { model: GOOGLE_IMAGE_MODELS.print, size: "4K", outputTokens: 2000, label: "Pro 4K, ~4096×3072" },
};
const INPUT_TOKENS = 250;

/** The served path of a preset's preview: stable per style version and render, so nothing is ever overwritten. */
export const previewFile = (id: string, version: number, ext: "webp" | "png" = "webp", render = 1) => `/style-previews/${id}@v${version}${render > 1 ? `-r${render}` : ""}.${ext}`;

/**
 * Prompts written for a specific preview, replacing the generated one
 * (keyed "<id>@v<version>"). Bold & Easy Coloring's first preview put color
 * in a coloring page; this is the corrected prompt approved for its redraw.
 */
export const PREVIEW_PROMPT_OVERRIDES: Record<string, string> = {
  "bold-easy-coloring@v1": [
    "Create an original professional, bold and easy coloring-book illustration of a charming traditional Greek village café.",
    "Show: a traditional village house; a simple wooden door; two windows with shutters; a small round café table; two chairs; a few large flowerpots; a simple climbing plant; a small number of large paving stones.",
    "Art direction: black line art on a pure white background; thick, smooth, consistent black outlines; large, clearly enclosed areas for coloring; simple and easily recognizable shapes; low visual complexity; comfortable spacing between objects; balanced, attractive composition; clear separation between the main objects.",
    "Strict restrictions: no color anywhere; no colored doors, windows, shutters, flowers or objects; no grayscale shading; no gradients; no cross-hatching; no dense textures; no solid black decorative areas; no tiny paving patterns; no micro-details; no decorative page border; no rectangular frame; no background texture; no text, letters, logos or signatures; no cropped main objects.",
    "The final artwork must be immediately usable as an easy printable coloring page. Keep the artistic design attractive without increasing complexity.",
  ].join("\n"),
};

/** A preview whose picture may be shown in the gallery (approved, or a candidate awaiting review). */
export const previewShown = (e: PreviewManifestEntry | undefined) => Boolean(e && (!e.review || e.review.status === "approved" || e.review.status === "candidate"));

export interface PreviewJob {
  id: string;
  version: number;
  prompt: string;
  file: string;
  render: number;
  reason: "missing" | "outdated" | "asked" | "rejected";
}

/**
 * The previews a run would make: presets with a benchmark subject whose
 * preview is missing or drawn from an older version — or, with `only`, just
 * the named ones (re-drawn even when current only with `force`).
 */
export function planPreviews(presets: StylePreset[], manifest: PreviewManifest, options: { only?: string[]; force?: boolean } = {}): { jobs: PreviewJob[]; skipped: { id: string; why: string }[] } {
  const jobs: PreviewJob[] = [];
  const skipped: { id: string; why: string }[] = [];
  const only = options.only?.length ? new Set(options.only) : null;
  for (const p of presets) {
    if (only && !only.has(p.id)) continue;
    const prompt = PREVIEW_PROMPT_OVERRIDES[`${p.id}@v${p.version}`] ?? previewPrompt(p);
    if (!prompt) {
      skipped.push({ id: p.id, why: "no benchmark subject (classic or custom style)" });
      continue;
    }
    const have = manifest[p.id];
    const current = have && have.styleVersion === p.version;
    const turnedDown = current && (have.review?.status === "rejected" || have.review?.status === "failed-check");
    if (current && !turnedDown && !(only && options.force)) {
      skipped.push({ id: p.id, why: `preview of v${p.version} exists (${have.review?.status ?? "unreviewed"})` });
      continue;
    }
    // Each render of a version gets its own file; earlier ones (rejected ones included) are kept.
    const renders = [have, ...(have?.history ?? [])].filter((e) => e && e.styleVersion === p.version).length;
    const render = renders + 1;
    jobs.push({ id: p.id, version: p.version, prompt, file: previewFile(p.id, p.version, "webp", render), render, reason: turnedDown ? "rejected" : current ? "asked" : have ? "outdated" : "missing" });
  }
  if (only) for (const id of only) if (!presets.some((p) => p.id === id)) skipped.push({ id, why: "unknown style id" });
  return { jobs, skipped };
}

/** An estimate of a run; the worst case counts `retries` more requests per picture. */
export function estimatePreviewCost(count: number, tier: PreviewTier, retries = 1): { perPicture: number; expected: number; worstCase: number; requests: number; model: string } {
  const t = PREVIEW_TIERS[tier];
  const price = GOOGLE_PRICES[t.model];
  const perPicture = (INPUT_TOKENS * price.input + t.outputTokens * price.image) / 1_000_000;
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return { perPicture: round(perPicture), expected: round(perPicture * count), worstCase: round(perPicture * count * (1 + retries)), requests: count, model: t.model };
}
