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
import { findCalmArea, type Art, type CalmArea } from "@/utils/pictureBookLayout";

async function post<T>(url: string, body: unknown, t: TFunction, fallback: string): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(aiErrorText(t, response.status, data?.error ?? fallback));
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
}

async function art(body: Record<string, unknown>, t: TFunction): Promise<Art> {
  const data = await post<{ src: string }>("/api/picture-book-art", body, t, t("Generation failed"));
  const size = await imageSize(data.src);
  return { src: data.src, ...size };
}

/** A character's model sheet — from words, or from a photo of the child (JPEG/PNG data URL). */
export function drawSheet(member: Pick<CastMember, "name" | "look">, look: ArtLookInput, t: TFunction, photo?: string): Promise<Art> {
  return art({ kind: "sheet", member, photo, ratio: "3:2", ...look }, t);
}

export interface PageArtInput {
  scene: string;
  shot: Shot;
  layout: PageLayout;
  textPlace: TextPlace;
  cast: Pick<CastMember, "name" | "look">[];
  avoid?: string[];
}

/** A page's draft, drawn from the cast's model sheets (same order as `page.cast`). */
export async function drawPage(page: PageArtInput, sheets: string[], look: ArtLookInput, ratio: string, t: TFunction): Promise<Art> {
  return art({ kind: "page", page, sheets: await Promise.all(sheets.map((s) => toJpegDataUrl(s, 768))), ratio, ...look }, t);
}

/** The finished picture, repainted over the approved draft (Google's Pro model, 4K). */
export async function finishPage(page: PageArtInput, draft: string, sheets: string[], look: ArtLookInput, ratio: string, t: TFunction): Promise<Art> {
  return art({ kind: "final", page, draft: await toJpegDataUrl(draft, 1280, 0.92), sheets: await Promise.all(sheets.map((s) => toJpegDataUrl(s, 640))), ratio, ...look }, t);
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
