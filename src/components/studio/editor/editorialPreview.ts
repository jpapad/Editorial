// Browser helpers for the editorial design panel (phase 2): text measuring
// with the real fonts, pictures' natural sizes, and a small canvas renderer
// that draws a laid-out page the way the editor does (same typesetter) — for
// previews before anything is applied. Nothing here is exported into a PDF.

import type { BookPage, PageBackground, PageObject, PageSpace } from "@/types/editor";
import { graphemes, styleOfText, typeset, type Measure } from "@/utils/typeset";
import { tokenId } from "@/utils/privateAssets";
import { ensureKidFonts } from "@/components/editor/kidFonts";

let measureCtx: CanvasRenderingContext2D | null = null;

/** Measures text with the browser's fonts (after ensureKidFonts, the book's own faces). */
export const browserMeasure: Measure = (text, font) => {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 10;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
};

export function fontsReady(): Promise<void> {
  return ensureKidFonts();
}

const sizeCache = new Map<string, Promise<{ width: number; height: number } | null>>();
const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

export function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src || tokenId(src)) return Promise.resolve(null);
  let p = imageCache.get(src);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new window.Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    imageCache.set(src, p);
  }
  return p;
}

/** A picture's natural size in pixels; null when it can't be read (a private picture, a broken link). */
export function naturalSize(src: string): Promise<{ width: number; height: number } | null> {
  let p = sizeCache.get(src);
  if (!p) {
    p = loadImage(src).then((img) => (img && img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null));
    sizeCache.set(src, p);
  }
  return p;
}

export interface PreviewPage {
  objects: PageObject[];
  background?: PageBackground;
  space?: PageSpace;
}

export interface DrawOptions {
  /** Pixels per point. */
  scale: number;
  space: PageSpace;
  /** Safe-area guide (preview only, never exported). */
  guides?: { safe: { left: number; top: number; right: number; bottom: number }; gutter?: { left: number; right: number } | null };
  privateLabel: string;
}

/** Draws a page (pictures loaded first) — the same order and typesetting as the canvas editor. */
export async function drawPage(canvas: HTMLCanvasElement, page: PreviewPage, opts: DrawOptions): Promise<void> {
  const W = opts.space.width + 2 * opts.space.bleed;
  const H = opts.space.height + 2 * opts.space.bleed;
  const sources = [page.background?.image, ...page.objects.map((o) => (o.kind === "stamp" ? o.src : undefined))].filter((s): s is string => Boolean(s));
  const images = new Map<string, HTMLImageElement | null>();
  await Promise.all(sources.map(async (s) => images.set(s, await loadImage(s))));
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  canvas.width = Math.round(W * opts.scale * dpr);
  canvas.height = Math.round(H * opts.scale * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(opts.scale * dpr, 0, 0, opts.scale * dpr, 0, 0);
  const bg = page.background;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  if (bg?.gradient) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, bg.gradient[0]);
    g.addColorStop(1, bg.gradient[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  } else if (bg?.color) {
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, W, H);
  }
  if (bg?.image) {
    const img = images.get(bg.image);
    ctx.globalAlpha = bg.imageOpacity ?? 1;
    if (img) {
      const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      ctx.drawImage(img, (W - img.naturalWidth * k) / 2, (H - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
    } else privateBox(ctx, 0, 0, W, H, opts.privateLabel);
    ctx.globalAlpha = 1;
  }
  for (const o of page.objects) {
    if (o.hidden) continue;
    ctx.save();
    ctx.translate(o.x, o.y);
    if (o.rotation) ctx.rotate((o.rotation * Math.PI) / 180);
    ctx.scale(o.scaleX || 1, o.scaleY || 1);
    if (o.kind === "stamp") {
      const img = images.get(o.src);
      if (img) {
        if (o.crop) ctx.drawImage(img, o.crop.x, o.crop.y, o.crop.width, o.crop.height, 0, 0, o.width, o.height);
        else ctx.drawImage(img, 0, 0, o.width, o.height);
      } else privateBox(ctx, 0, 0, o.width, o.height, tokenId(o.src) ? opts.privateLabel : "");
    } else if (o.kind === "shape") {
      ctx.beginPath();
      if (o.shapeKind === "circle") ctx.ellipse(o.width / 2, o.height / 2, o.width / 2, o.height / 2, 0, 0, Math.PI * 2);
      else ctx.rect(0, 0, o.width, o.height);
      if (o.gradient?.length) {
        const g = ctx.createLinearGradient(0, 0, 0, o.height);
        for (const [at, col] of o.gradient) g.addColorStop(Math.min(1, Math.max(0, at)), col);
        ctx.fillStyle = g;
        ctx.fill();
      } else if (o.fill && o.fill !== "transparent") {
        ctx.fillStyle = o.fill;
        ctx.fill();
      }
      if (o.strokeWidth > 0 && o.stroke && o.stroke !== "transparent") {
        ctx.strokeStyle = o.stroke;
        ctx.lineWidth = o.strokeWidth;
        ctx.stroke();
      }
    } else if (o.kind === "text") {
      const set = typeset(o.text, o.emphasis ?? [], styleOfText(o), o.width, browserMeasure, o.height);
      const ls = o.letterSpacing ?? 0;
      ctx.font = set.font;
      ctx.textBaseline = "middle";
      for (const line of set.lines) {
        let x = line.x;
        for (const word of line.words) {
          ctx.fillStyle = word.em ? o.emphasisColor || "#c2410c" : o.fill;
          if (ls) {
            for (const ch of graphemes(word.text)) {
              ctx.fillText(ch, x, line.y);
              x += ctx.measureText(ch).width + ls;
            }
          } else {
            ctx.fillText(word.text, x, line.y);
            x += word.width;
          }
          x += set.space;
        }
      }
    }
    ctx.restore();
  }
  if (opts.guides) {
    const g = opts.guides.safe;
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1 / opts.scale;
    ctx.strokeStyle = "rgba(37, 99, 235, 0.85)";
    ctx.strokeRect(g.left, g.top, g.right - g.left, g.bottom - g.top);
    if (opts.guides.gutter) {
      ctx.fillStyle = "rgba(220, 38, 38, 0.12)";
      ctx.fillRect(opts.guides.gutter.left, 0, opts.guides.gutter.right - opts.guides.gutter.left, H);
    }
    ctx.restore();
  }
}

function privateBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string) {
  ctx.fillStyle = "#e5e7eb";
  ctx.fillRect(x, y, w, h);
  if (!label) return;
  ctx.fillStyle = "#6b7280";
  ctx.font = `${Math.max(8, Math.min(18, w / 12))}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + w / 2, y + h / 2);
  ctx.textAlign = "left";
}

/** The page's space, falling back to the book's. */
export const spaceOf = (page: Pick<BookPage, "space">, book: PageSpace): PageSpace => page.space ?? book;
