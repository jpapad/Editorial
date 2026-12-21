"use client";

// The browser side of a picture book: asking for the story and the pictures
// (/api/plan-picture-book, /api/rewrite-page, /api/picture-book-art), and
// what the layout needs from the pictures — their brightness map (to find
// a calm place for the words), a glow to put behind words, and text
// measuring in the real fonts.

import { aiErrorText, type TFunction } from "@/lib/i18n";
import { imageSize } from "@/lib/lineArt";
import type { AgeValue } from "@/lib/imageInput";
import type { StoryLanguage } from "@/services/storyBook";
import type { CastMember, PictureBookPlan, RewriteAction } from "@/services/pictureBook";
import type { PageLayout, Shot, TextPlace } from "@/lib/pictureBookStyles";
import { findCalmArea, type CalmArea } from "@/utils/pictureBookLayout";
import { factsFromPixels, type ArtFacts } from "@/lib/artFacts";
import { assetIdFromUrl, parseImageMeta } from "@/lib/imageAsset";
import { classifyAppResponse } from "@/lib/providerFailure";
import type { PicArt } from "@/utils/pictureBookSession";
import type { StyleSnapshot } from "@/lib/styleLibrary";
import type { BibleOverrides, BibleSnapshot } from "@/lib/visualBible";
import type { AgeBand, DirectedPage, DirectionCategory, SceneDirection } from "@/lib/artDirection";

async function post<T>(url: string, body: unknown, t: TFunction, fallback: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    const d = (data ?? {}) as { authorize?: boolean; userBusy?: boolean; failure?: unknown; providerBilling?: string; reason?: string };
    // The server's classification travels with the error (phase 1E.1): the studio tells "may have been billed" from "nothing was drawn".
    throw Object.assign(new Error(aiErrorText(t, response.status, data?.error ? t(data.error) : fallback)), { status: response.status, authorize: d.authorize === true, userBusy: d.userBusy === true, reason: d.reason, failure: classifyAppResponse(response.status, data), providerBilling: d.providerBilling });
  }
  return data;
}

export async function planPictureBook(input: { idea: string; lang: StoryLanguage; pages: number; age?: AgeValue; hero?: { name: string; look?: string }; cast?: Pick<CastMember, "id" | "name" | "look">[] }, t: TFunction): Promise<PictureBookPlan> {
  return (await post<{ plan: PictureBookPlan }>("/api/plan-picture-book", input, t, t("Writing the story failed"))).plan;
}

export async function rewritePage(input: { text: string; action: RewriteAction; lang: StoryLanguage; age?: AgeValue; refrain?: string; context?: string }, t: TFunction): Promise<string> {
  return (await post<{ text: string }>("/api/rewrite-page", input, t, t("The rewrite failed"))).text;
}

export interface ArtLookInput {
  style: string;
  palette: string;
  age?: AgeValue;
  /** The book's frozen style (lib/styleLibrary.ts) — sent with every picture. */
  styleSpec?: StyleSnapshot;
  /** The book's frozen Visual Bible version (phase 1C) and its own overrides — absent: everything as before. */
  bible?: BibleSnapshot;
  bibleOverrides?: BibleOverrides;
  /** The approved storyboard version in force (phase 1D) — only the version: the server reads the storyboard itself. Never for the cover. */
  direction?: { sessionId: string; version: number };
}

/** Each picture request: its ledger key (lib/imageJobs.ts — the same key is never paid twice) and a way to cancel it. */
export interface ArtCall {
  jobKey?: string;
  signal?: AbortSignal;
  /**
   * The user explicitly asked to draw again a picture whose last attempt has
   * an unknown outcome (a timeout): the server then takes the key over,
   * knowing the provider may bill twice. Never set automatically.
   */
  retryAuthorized?: boolean;
}

interface ArtAnswer {
  src: string;
  width: number;
  height: number;
  asset?: { id: string; url: string; private: boolean };
  meta?: unknown;
}

/** Waits before trying a request again after its connection dropped (same key: no second charge). */
const RETRY_WAITS_MS = [1_500, 5_000];

async function art(body: Record<string, unknown>, t: TFunction, call: ArtCall): Promise<PicArt> {
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await post<ArtAnswer>("/api/picture-book-art", { ...body, jobKey: call.jobKey, ...(call.retryAuthorized ? { retry: "authorized" } : {}) }, t, t("Generation failed"), call.signal);
      const meta = parseImageMeta(data.meta) ?? undefined;
      const size = data.width > 0 && data.height > 0 ? { width: data.width, height: data.height } : await imageSize(data.src);
      return { src: data.src, ...size, ...(data.asset && data.asset.id !== "inline" ? { asset: { id: data.asset.id, private: data.asset.private } } : {}), ...(meta ? { meta } : {}) };
    } catch (err) {
      const status = (err as { status?: number }).status;
      const wait = RETRY_WAITS_MS[attempt];
      // Retried only with a key (so a picture finished meantime comes back free), and only for a lost connection or "still drawing".
      if (call.signal?.aborted || !call.jobKey || wait === undefined || !(status === undefined || status === 409)) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** A picture as a reference for the server: its storage id when it has one, else a small JPEG. */
async function reference(a: PicArt, maxSide: number, quality = 0.88): Promise<{ asset: string } | { src: string }> {
  const id = a.asset?.id ?? assetIdFromUrl(a.src);
  return id ? { asset: id } : { src: await toJpegDataUrl(a.src, maxSide, quality) };
}

/** A character's model sheet, from words only (photos of children are turned off for privacy: d9ea839). */
export function drawSheet(member: Pick<CastMember, "name" | "look">, look: ArtLookInput, t: TFunction, call: ArtCall = {}): Promise<PicArt> {
  return art({ kind: "sheet", member, ratio: "3:2", ...look }, t, call);
}

export interface PageArtInput {
  scene: string;
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
  /** With their ids: the sheets are matched to them by id. */
  cast: Pick<CastMember, "id" | "name" | "look">[];
  avoid?: string[];
  /** 1-based (0: the cover) — sent only with a Visual Bible. */
  pageNumber?: number;
  /** The front cover: its own composition with room for the title. */
  cover?: boolean;
}

/** The model sheets of the characters in the picture, by cast id (a character without one is drawn from words). */
async function sheetRefs(cast: PageArtInput["cast"], sheets: Record<string, PicArt>, maxSide: number) {
  return Promise.all(cast.filter((c) => sheets[c.id]).map(async (c) => ({ castId: c.id, ...(await reference(sheets[c.id], maxSide)) })));
}

/** A page's draft, drawn from the cast's model sheets. */
export async function drawPage(page: PageArtInput, sheets: Record<string, PicArt>, look: ArtLookInput, ratio: string, t: TFunction, call: ArtCall = {}): Promise<PicArt> {
  return art({ kind: "page", page, sheets: await sheetRefs(page.cast, sheets, 768), ratio, ...look }, t, call);
}

/** The finished picture, repainted over the approved draft (Google's Pro model, asked for 4K — what arrives is measured). */
export async function finishPage(page: PageArtInput, draft: PicArt, sheets: Record<string, PicArt>, look: ArtLookInput, ratio: string, t: TFunction, call: ArtCall = {}): Promise<PicArt> {
  const d = await reference(draft, 1280, 0.92);
  return art({ kind: "final", page, ...("asset" in d ? { draftAsset: d.asset } : { draft: d.src }), sheets: await sheetRefs(page.cast, sheets, 640), ratio, ...look }, t, call);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable"));
    img.src = src;
  });
}

/** A picture as a JPEG data URL, at most `maxSide` px — small enough to send along as a reference. */
export async function toJpegDataUrl(src: string, maxSide: number, quality = 0.88): Promise<string> {
  const img = await loadImage(src);
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * A picture's layout facts (flat bars, borders, where its drawn detail is), from a small copy of its
 * pixels. Null when it can't be read here (a private picture another browser can't load, a broken link).
 */
export async function artFactsOf(src: string): Promise<ArtFacts | null> {
  try {
    const img = await loadImage(src);
    const k = Math.min(1, 384 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(8, Math.round(img.naturalWidth * k));
    const h = Math.max(8, Math.round(img.naturalHeight * k));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const facts = factsFromPixels({ data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, channels: 4 });
    // Measured on the small copy; sizes are the picture's own.
    return { ...facts, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  }
}

/** Where the words go on a picture: its calmest part on the asked side. */
export async function calmAreaOf(src: string, place: TextPlace): Promise<CalmArea> {
  const img = await loadImage(src);
  const w = 96;
  const h = Math.max(8, Math.round((96 * img.naturalHeight) / img.naturalWidth));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return findCalmArea(lum, w, h, place);
}

/** A picture's average color, lightened toward paper — the back cover's color. */
export async function paperColorOf(src: string): Promise<string> {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += d[i + c];
  const mix = (v: number) => Math.round(v / 256 * 0.35 + 255 * 0.65);
  return `#${sum.map((v) => mix(v).toString(16).padStart(2, "0")).join("")}`;
}

let glows: { light: string; dark: string } | null = null;

/** Soft round glows (cream, and deep blue for white words) that fade to nothing at the edges. */
export function glowSources(): { light: string; dark: string } {
  if (glows) return glows;
  const make = (rgb: string, alpha: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 240;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(1, 0.6);
    const g = ctx.createRadialGradient(200, 200, 0, 200, 200, 200);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(0.55, `rgba(${rgb},${alpha * 0.85})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 400, 400);
    return canvas.toDataURL("image/png");
  };
  glows = { light: make("255,251,240", 0.92), dark: make("20,24,56", 0.7) };
  return glows;
}

let measurer: CanvasRenderingContext2D | null = null;

/** The width of a text in a font ("28px \"Comfortaa\", …"), once the font has loaded. */
export function measureText(text: string, font: string): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 10;
  measurer.font = `normal ${font}`;
  return measurer.measureText(text).width;
}

/**
 * AI-assisted art direction for some storyboard pages (/api/art-direction,
 * phase 1D): one text request, only ever on the user's click. Invented ids
 * come back in `rejected`; every scene is a draft to review.
 */
export async function suggestDirection(
  input: { bible: BibleSnapshot; bibleOverrides?: BibleOverrides | null; pages: readonly DirectedPage[]; targets: number[]; category: DirectionCategory; age?: AgeBand; names: Record<string, string> },
  t: TFunction,
): Promise<{ scenes: SceneDirection[]; rejected: string[] }> {
  return post<{ scenes: SceneDirection[]; rejected: string[] }>("/api/art-direction", input, t, t("The suggestion failed"));
}
