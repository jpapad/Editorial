"use client";

import { aiErrorText, type TFunction } from "@/lib/i18n";
import type { ImageSize } from "@/utils/imagePages";
import type { StyleSnapshot } from "@/lib/styleLibrary";
import { autoVectorizeOn, vectorizeImageSrc } from "@/lib/vectorizeImage";
import { nearestGoogleRatio } from "@/lib/googleCost";
import { avoidFor, betterAttempt, type PageProblem, type PictureStyle } from "@/lib/pageProblems";
import type { AgeValue } from "@/lib/imageInput";

/** Natural size of an image URL (data: URLs included). */
export function imageSize(src: string): Promise<ImageSize> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 });
    img.onerror = () => reject(new Error("Could not read the generated image"));
    img.src = src;
  });
}

/**
 * One AI line-art picture for a page (one credit). Throws a translated,
 * user-facing message on failure (limit reached, signed out, provider error).
 */
export interface CharacterOptions {
  /** A detailed description of the book's recurring character. */
  character?: string;
  /** A picture of the character (PNG data URL, see toPngDataUrl) to draw every page from. */
  characterRef?: string;
  /** The picture's shape (default portrait, a full page); square suits pictures in a grid. */
  aspectRatio?: "square" | "portrait" | "landscape";
  /** A finished color picture instead of an outline to color (color pages). Never traced to vector: that would drop the colors. */
  color?: boolean;
  /** "print": Google's Pro model — 2K line art, 4K color (about 3–6× the Google cost of "draft"). */
  quality?: "draft" | "print";
  /** Who colors it: line weight and amount of detail. */
  age?: AgeValue;
  /** A finished page of the same book (PNG data URL) whose style this one follows. */
  styleRef?: string;
  /** A redraw: what went wrong last time (lib/pageProblems.ts avoidFor). */
  avoid?: string[];
  /**
   * A style from the library (lib/styleLibrary.ts) — line-art styles for
   * coloring pages, color styles for color pages. It adds to the picture's
   * rules; it never replaces them (a coloring page stays outlines on white).
   */
  styleSpec?: StyleSnapshot;
}

/** The picture exactly as the AI drew it (an SVG data URL wrapping the PNG), before any tracing. */
async function drawRaw(subject: string, theme: string | undefined, t: TFunction, options: CharacterOptions): Promise<string> {
  const response = await fetch("/api/generate-line-art", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subject,
      theme: theme?.trim() || undefined,
      count: 1,
      aspectRatio: options.aspectRatio ?? "portrait",
      character: options.character?.trim() || undefined,
      characterRef: options.characterRef,
      styleRef: options.styleRef,
      style: options.color ? "color" : "lineart",
      quality: options.quality,
      age: options.age,
      avoid: options.avoid?.length ? options.avoid : undefined,
      styleSpec: options.styleSpec,
    }),
  });
  const body = (await response.json().catch(() => null)) as { results?: { ok: boolean; svgMarkup?: string; error?: string }[]; error?: string } | null;
  const first = body?.results?.[0];
  if (!response.ok || !first?.ok || !first.svgMarkup) throw new Error(aiErrorText(t, response.status, first?.error ?? body?.error ?? `HTTP ${response.status}`));
  return `data:image/svg+xml;utf8,${encodeURIComponent(first.svgMarkup)}`;
}

/** The PNG inside an AI picture's SVG wrapper (see aiGenerator.ts wrapRasterAsSvg), or the source itself. */
export function innerPicture(src: string): string {
  if (!src.startsWith("data:image/svg+xml")) return src;
  const svg = src.startsWith("data:image/svg+xml;utf8,") ? decodeURIComponent(src.slice("data:image/svg+xml;utf8,".length)) : "";
  return /<image href="(data:image\/(?:png|jpeg|webp);base64,[^"]+)"/.exec(svg)?.[1] ?? src;
}

export async function generateLineArtPicture(subject: string, theme: string | undefined, t: TFunction, options: CharacterOptions = {}): Promise<{ src: string; size: ImageSize }> {
  const raster = await drawRaw(subject, theme, t, options);
  const src = options.color ? raster : await sharpen(raster);
  return { src, size: await imageSize(src) };
}

/**
 * The AI look at a picture (/api/check-page): its problems, or null when the
 * check couldn't run (signed out, Google off, network) — the caller then just
 * carries on.
 */
export async function checkPicture(src: string, options: { style: PictureStyle; subject?: string; age?: AgeValue }): Promise<PageProblem[] | null> {
  try {
    const inner = innerPicture(src);
    const image = inner.startsWith("data:image/png;base64,") && inner.length < 3_000_000 ? inner : await toPngDataUrl(src, 1024);
    if (!image) return null;
    const response = await fetch("/api/check-page", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image, ...options }) });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as { problems?: PageProblem[] } | null;
    return Array.isArray(body?.problems) ? body.problems : null;
  } catch {
    return null;
  }
}

export interface BookPicture {
  src: string;
  size: ImageSize;
  /** A small PNG of the picture as drawn — the next pages' style reference. */
  styleSource: string | null;
  /** What the check still sees wrong (empty: fine, or not checked). */
  problems: PageProblem[];
  /** Drawn a second time because the first had problems (one more credit). */
  redrawn: boolean;
}

/**
 * One page of a book: drawn (in the book's style when `styleRef` is given),
 * looked at by the AI check when `check` is on, and drawn once more —
 * told what went wrong — when the check finds problems. The better of the
 * two attempts is kept.
 */
export async function makeBookPicture(subject: string, theme: string | undefined, t: TFunction, options: CharacterOptions & { check?: boolean }): Promise<BookPicture> {
  const style: PictureStyle = options.color ? "color" : "lineart";
  const look = (src: string) => (options.check ? checkPicture(src, { style, subject, age: options.age }) : Promise.resolve(null));
  let best = { raw: await drawRaw(subject, theme, t, options), problems: [] as PageProblem[] };
  best.problems = (await look(best.raw)) ?? [];
  let redrawn = false;
  if (best.problems.length > 0) {
    try {
      const raw = await drawRaw(subject, theme, t, { ...options, avoid: avoidFor(best.problems) });
      redrawn = true;
      const second = { raw, problems: (await look(raw)) ?? [] };
      best = betterAttempt(best, second);
    } catch {
      // the redraw failed (credits, provider): keep the first picture and say what's wrong with it
    }
  }
  const src = options.color ? best.raw : await sharpen(best.raw);
  return { src, size: await imageSize(src), styleSource: await toPngDataUrl(innerPicture(best.raw), 768), problems: best.problems, redrawn };
}

/**
 * A picture changed in words (/api/edit-picture), keeping its shape. Line art
 * comes back traced to vector like any new AI picture.
 */
export async function editPicture(
  src: string,
  instruction: string,
  t: TFunction,
  options: {
    style: PictureStyle;
    quality?: "draft" | "print";
    /** The studio's job ledger: the same key never draws or charges twice. */
    jobKey?: string;
    /** The picture's storage id: sent instead of its pixels. */
    imageAsset?: string;
    signal?: AbortSignal;
    /** A picture-book page drawn with a Visual Bible: its approved identities are kept through the change (phase 1D). */
    guard?: Record<string, unknown>;
    /** The user explicitly accepted drawing again after an unknown outcome (phase 1E.1) — never set automatically. */
    retryAuthorized?: boolean;
  }
): Promise<{ src: string; size: ImageSize; asset?: { id: string; private: boolean }; meta?: unknown }> {
  const before = await imageSize(src);
  const image = options.imageAsset ? undefined : await toPngDataUrl(innerPicture(src), 1280);
  if (!options.imageAsset && !image) throw new Error(t("This picture can't be read."));
  const response = await fetch("/api/edit-picture", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image, imageAsset: options.imageAsset, jobKey: options.jobKey, instruction, style: options.style, quality: options.quality, ratio: nearestGoogleRatio(before.width, before.height), ...(options.guard ? { guard: options.guard } : {}), ...(options.retryAuthorized ? { retry: "authorized" } : {}) }),
    signal: options.signal,
  });
  const body = (await response.json().catch(() => null)) as { src?: string; error?: string; width?: number; height?: number; asset?: { id: string; private: boolean }; meta?: unknown; authorize?: boolean; userBusy?: boolean; failure?: unknown; providerBilling?: string } | null;
  if (!response.ok || !body?.src) throw Object.assign(new Error(aiErrorText(t, response.status, body?.error ? t(body.error) : `HTTP ${response.status}`)), { status: response.status, authorize: body?.authorize === true, userBusy: body?.userBusy === true, failure: body?.failure, providerBilling: body?.providerBilling });
  if (body.asset && body.asset.id !== "inline") return { src: body.src, size: body.width && body.height ? { width: body.width, height: body.height } : await imageSize(body.src), asset: { id: body.asset.id, private: body.asset.private }, meta: body.meta };
  const out = options.style === "color" ? body.src : await sharpen(body.src);
  return { src: out, size: await imageSize(out) };
}

/**
 * AI pictures arrive as pixels; traced to vector they print crisp at any
 * size and the faint-line check can see them. Kept as pixels when the
 * user turned that off or the picture has nothing to trace.
 */
export async function sharpen(src: string): Promise<string> {
  if (!autoVectorizeOn()) return src;
  return (await vectorizeImageSrc(src))?.src ?? src;
}

/**
 * Any picture (SVG data URLs included) as a PNG data URL on white, at most
 * `maxSide` px — the form the image API takes as a character reference.
 */
export async function toPngDataUrl(src: string, maxSide = 1024): Promise<string | null> {
  try {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("unreadable"));
      img.src = src;
    });
    const w = img.naturalWidth || 1024;
    const h = img.naturalHeight || 1024;
    const k = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
