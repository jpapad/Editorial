"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Download, Loader2, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import { cn } from "@/utils/cn";
import { aiErrorText, useT } from "@/lib/i18n";
import { useAiUsage } from "@/lib/aiUsage";
import { toPngDataUrl } from "@/lib/lineArt";
import { colorPreview } from "@/components/studio/editor/regions";

type Scene = "book" | "flatlay" | "fan" | "features";
/** Photo-style pictures made by AI from the real cover (/api/store-photo). */
type PhotoScene = "table" | "coloring" | "gift";
const PHOTO_SCENES: PhotoScene[] = ["table", "coloring", "gift"];
const SCENES: Scene[] = ["book", "flatlay", "fan", "features"];
const BACKGROUNDS = ["#f6e7d8", "#dfeaf5", "#e4efdc", "#f3dfe6", "#2b2d42"];
const CRAYONS = ["#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa"];
const SIZE = 1600;

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable page"));
    img.src = src;
  });
}

/** The page as a child might have coloured it (see regions.ts), as a canvas. */
function colored(img: HTMLImageElement, seed: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.round(img.naturalWidth * k);
  canvas.height = Math.round(img.naturalHeight * k);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const out = colorPreview({ width: pixels.width, height: pixels.height, data: pixels.data }, seed);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
  return canvas;
}

type Art = HTMLImageElement | HTMLCanvasElement;
const ratio = (a: Art) => (a instanceof HTMLImageElement ? a.naturalWidth / a.naturalHeight : a.width / a.height);

/** A sheet of paper lying on the table: centred at (cx, cy), `h` tall, turned by `deg`, with a soft shadow. */
function sheet(ctx: CanvasRenderingContext2D, art: Art, cx: number, cy: number, h: number, deg: number) {
  const w = h * ratio(art);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.shadowColor = "rgba(0,0,0,0.28)";
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.shadowColor = "transparent";
  ctx.drawImage(art, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function crayon(ctx: CanvasRenderingContext2D, x: number, y: number, length: number, deg: number, color: string) {
  const t = length * 0.13;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.shadowColor = "rgba(0,0,0,0.25)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(0, -t / 2, length * 0.84, t, t * 0.18);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.moveTo(length * 0.84, -t * 0.42);
  ctx.lineTo(length, 0);
  ctx.lineTo(length * 0.84, t * 0.42);
  ctx.closePath();
  ctx.fill();
  // The paper wrapper.
  ctx.fillStyle = "rgba(255,255,255,0.32)";
  ctx.fillRect(length * 0.2, -t / 2, length * 0.44, t);
  ctx.restore();
}

/** A standing paperback seen slightly from the left: the cover sheared a little, a spine, a shadow on the floor. */
function book(ctx: CanvasRenderingContext2D, cover: Art, dark: boolean) {
  const h = SIZE * 0.66;
  const w = h * ratio(cover);
  const spine = Math.max(26, w * 0.06);
  const x = (SIZE - w - spine) / 2 + spine;
  const y = (SIZE - h) / 2 - 20;
  const shear = -0.045;
  // Floor shadow.
  ctx.save();
  ctx.fillStyle = dark ? "rgba(0,0,0,0.5)" : "rgba(0,0,0,0.2)";
  ctx.filter = "blur(26px)";
  ctx.beginPath();
  ctx.ellipse(x + w / 2 + 30, y + h + 28, w * 0.62, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Spine: the page edge in shade.
  ctx.save();
  ctx.transform(1, 0.16, 0, 1, x - spine, y - spine * 0.16 + 0);
  ctx.fillStyle = "#d9d4cb";
  ctx.fillRect(0, 0, spine, h);
  ctx.fillStyle = "rgba(0,0,0,0.12)";
  for (let i = 3; i < spine; i += 4) ctx.fillRect(i, 0, 1, h);
  ctx.restore();
  // Cover.
  ctx.save();
  ctx.transform(1, shear, 0, 1, x, y);
  ctx.shadowColor = "rgba(0,0,0,0.3)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetX = 18;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.shadowColor = "transparent";
  ctx.drawImage(cover, 0, 0, w, h);
  // A sheen down the binding edge.
  const sheen = ctx.createLinearGradient(0, 0, w * 0.12, 0);
  sheen.addColorStop(0, "rgba(0,0,0,0.16)");
  sheen.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w * 0.12, h);
  ctx.restore();
}

/** A coloured page beside the book's selling points, each on its own pill — the "what you get" picture of a listing. */
function features(ctx: CanvasRenderingContext2D, art: Art, heading: string, points: string[], dark: boolean) {
  ctx.fillStyle = dark ? "#ffffff" : "#1b1c22";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // Shrink the heading until it fits the width.
  let size = 92;
  do {
    ctx.font = `800 ${size}px "Fredoka", "Comic Sans MS", Arial, sans-serif`;
    size -= 4;
  } while (ctx.measureText(heading).width > SIZE - 200 && size > 36);
  ctx.fillText(heading, SIZE / 2, 170);
  sheet(ctx, art, SIZE * 0.31, SIZE * 0.6, SIZE * 0.6, -5);
  const list = points.map((p) => p.trim()).filter(Boolean).slice(0, 4);
  const pillH = 150;
  const gap = 44;
  const left = SIZE * 0.58;
  const width = SIZE * 0.36;
  const top = SIZE * 0.6 - (list.length * pillH + (list.length - 1) * gap) / 2;
  list.forEach((point, i) => {
    const y = top + i * (pillH + gap);
    const color = CRAYONS[[0, 2, 4, 5][i]]; // red, yellow, blue, purple
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(left, y, width, pillH, pillH / 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = color === "#fdd835" ? "#1b1c22" : "#ffffff"; // the yellow pill takes dark text
    let fs = 54;
    do {
      ctx.font = `700 ${fs}px "Fredoka", "Comic Sans MS", Arial, sans-serif`;
      fs -= 3;
    } while (ctx.measureText(point).width > width - 70 && fs > 22);
    ctx.fillText(point, left + width / 2, y + pillH / 2 + 2);
  });
}

function draw(canvas: HTMLCanvasElement, scene: Scene, background: string, pages: HTMLImageElement[], seed: number, heading: string, points: string[]) {
  const ctx = canvas.getContext("2d");
  if (!ctx || pages.length === 0) return;
  canvas.width = canvas.height = SIZE;
  const dark = background === BACKGROUNDS[4];
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, SIZE, SIZE);
  // A soft pool of light so the table isn't flat.
  const light = ctx.createRadialGradient(SIZE * 0.4, SIZE * 0.35, 80, SIZE / 2, SIZE / 2, SIZE * 0.8);
  light.addColorStop(0, "rgba(255,255,255,0.4)");
  light.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const at = (i: number) => pages[Math.min(i, pages.length - 1)];
  if (scene === "features") features(ctx, colored(at(0), seed), heading, points, dark);
  else if (scene === "book") book(ctx, at(0), dark);
  else if (scene === "flatlay") {
    sheet(ctx, at(2), SIZE * 0.36, SIZE * 0.47, SIZE * 0.62, -9);
    sheet(ctx, colored(at(1), seed), SIZE * 0.6, SIZE * 0.53, SIZE * 0.66, 6);
    CRAYONS.forEach((c, i) => crayon(ctx, SIZE * 0.08 + i * 26, SIZE * 0.86 - i * 14, SIZE * 0.3, -24 + i * 9, c));
  } else {
    sheet(ctx, at(1), SIZE * 0.25, SIZE * 0.52, SIZE * 0.54, -11);
    sheet(ctx, at(2), SIZE * 0.75, SIZE * 0.52, SIZE * 0.54, 11);
    sheet(ctx, colored(at(0), seed), SIZE * 0.5, SIZE * 0.5, SIZE * 0.62, 0);
  }
}

/**
 * Ready-made listing pictures from the book's own pages: a standing book,
 * a flat lay with crayons and a half-coloured page, and a fan of pages.
 * `images` are page renders in book order (the first is used as the cover).
 */
export default function MockupDialog({ images, cover = null, fileName, title, points: initialPoints, onClose }: { images: string[] | null; cover?: string | null; fileName: string; title: string; points: string[]; onClose: () => void }) {
  const t = useT();
  const { refresh } = useAiUsage();
  // An AI photo shown instead of the drawn scenes, and the photos made so far.
  const [photoScene, setPhotoScene] = useState<PhotoScene | null>(null);
  const [photos, setPhotos] = useState<Partial<Record<PhotoScene, string>>>({});
  const [making, setMaking] = useState<PhotoScene | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function makePhoto(scene: PhotoScene) {
    if (making) return;
    const coverSrc = cover ?? images?.[0];
    if (!coverSrc) return;
    setMaking(scene);
    setPhotoError(null);
    try {
      const coverPng = cover ?? (await toPngDataUrl(coverSrc, 1280));
      const pageSrc = images?.[1] ?? images?.[0];
      const page = scene === "coloring" && pageSrc ? await toPngDataUrl(pageSrc, 1024) : null;
      const response = await fetch("/api/store-photo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scene, cover: coverPng, page }) });
      const body = (await response.json().catch(() => null)) as { src?: string; error?: string } | null;
      if (!response.ok || !body?.src) throw new Error(aiErrorText(t, response.status, body?.error ?? `HTTP ${response.status}`));
      setPhotos((prev) => ({ ...prev, [scene]: body.src }));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : t("The photo failed"));
    } finally {
      setMaking(null);
      refresh();
    }
  }
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pages, setPages] = useState<HTMLImageElement[] | null>(null);
  const [scene, setScene] = useState<Scene>("book");
  const [background, setBackground] = useState(BACKGROUNDS[0]);
  const [failed, setFailed] = useState(false);
  const [points, setPoints] = useState(initialPoints);

  useEffect(() => {
    if (!images) return;
    let alive = true;
    Promise.all(images.map(load)).then(
      (loaded) => alive && setPages(loaded),
      () => alive && setFailed(true)
    );
    return () => {
      alive = false;
    };
  }, [images]);

  useEffect(() => {
    if (canvasRef.current && pages) draw(canvasRef.current, scene, background, pages, 3, title, points);
  }, [pages, scene, background, title, points]);

  const shownPhoto = photoScene ? photos[photoScene] : undefined;

  function download() {
    const link = document.createElement("a");
    if (photoScene) {
      if (!shownPhoto) return;
      link.href = shownPhoto;
      link.download = `${fileName}-photo-${photoScene}.${shownPhoto.startsWith("data:image/jpeg") ? "jpg" : "png"}`;
    } else {
      const canvas = canvasRef.current;
      if (!canvas) return;
      link.href = canvas.toDataURL("image/png");
      link.download = `${fileName}-mockup-${scene}.png`;
    }
    link.click();
  }

  const photoLabel: Record<PhotoScene, string> = { table: t("On a table"), coloring: t("Being colored"), gift: t("As a gift") };

  const label: Record<Scene, string> = { book: t("Standing book"), flatlay: t("On the table, with crayons"), fan: t("Three pages"), features: t("What you get") };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mk-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="flex max-h-full w-[640px] max-w-full flex-col gap-3 rounded-panel bg-panel p-5 shadow-panel"
      >
        <div className="flex items-center justify-between">
          <p id="mk-title" className="text-modal-title font-semibold tracking-[-0.02em] text-ink">
            {t("Listing mockups")}
          </p>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
            <X size={16} />
          </button>
        </div>
        <div role="radiogroup" aria-label={t("Scene")} className="flex gap-1.5">
          {SCENES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={!photoScene && scene === s}
              onClick={() => {
                setScene(s);
                setPhotoScene(null);
              }}
              className={cn("flex-1 whitespace-nowrap rounded-pill border px-1.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", !photoScene && scene === s ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}
            >
              {label[s]}
            </button>
          ))}
        </div>
        <div className="relative flex aspect-square min-h-0 w-full items-center justify-center overflow-hidden rounded-row bg-inset">
          <canvas ref={canvasRef} aria-label={t("Mockup preview")} className="h-full w-full" />
          {!pages && !failed && (
            <span className="absolute flex items-center gap-2 text-body text-ink-secondary">
              <Loader2 size={16} className="animate-spin" /> {t("Rendering your pages…")}
            </span>
          )}
          {failed && <span className="absolute text-body text-error">{t("The pages could not be rendered.")}</span>}
          {photoScene && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-inset p-6 text-center">
              {shownPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element -- an AI photo (data URL)
                <img src={shownPhoto} alt={t("AI photo: {scene}", { scene: photoLabel[photoScene] })} className="h-full w-full object-contain" />
              ) : making === photoScene ? (
                <span className="flex items-center gap-2 text-body text-ink-secondary">
                  <Loader2 size={16} className="animate-spin" /> {t("Making the photo… (up to a minute)")}
                </span>
              ) : (
                <>
                  <p className="max-w-[380px] text-body text-ink-secondary">{cover ? t("AI makes a real-looking photo of your book from its cover.") : t("No cover designed yet: page 1 stands in for it. Design the cover first for the best photo.")}</p>
                  <Button variant="primary" size="sm" icon={<Camera size={13} />} disabled={!images || making !== null} onClick={() => void makePhoto(photoScene)}>
                    {t("Make this photo")}
                  </Button>
                  <span className="text-helper text-ink-muted">{t("1 AI credit")}</span>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="flex shrink-0 items-center gap-1 text-helper font-semibold text-ink-secondary">
            <Camera size={13} aria-hidden /> {t("AI photos")}
          </span>
          <div role="radiogroup" aria-label={t("AI photo")} className="flex flex-1 gap-1.5">
            {PHOTO_SCENES.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={photoScene === p}
                onClick={() => setPhotoScene(p)}
                className={cn("flex-1 whitespace-nowrap rounded-pill border px-1.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", photoScene === p ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}
              >
                {photoLabel[p]}
                {photos[p] ? " ✓" : ""}
              </button>
            ))}
          </div>
        </div>
        {photoError && <p className="text-helper text-error">{photoError}</p>}
        {!photoScene && scene === "features" && (
          <div className="grid grid-cols-2 gap-1.5">
            {points.map((point, i) => (
              <input
                key={i}
                value={point}
                maxLength={28}
                aria-label={t("Selling point {n}", { n: i + 1 })}
                onChange={(e) => setPoints((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
                className="h-8 rounded-row-sm border border-hairline bg-panel px-2 text-helper text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="flex gap-1.5" role="group" aria-label={t("Background color")}>
            {BACKGROUNDS.map((c) => (
              <button key={c} type="button" aria-label={c} aria-pressed={background === c} onClick={() => setBackground(c)} className={cn("h-7 w-7 rounded-pill border outline-none focus-visible:ring-2 focus-visible:ring-accent", background === c ? "border-accent ring-2 ring-accent" : "border-hairline")} style={{ background: c }} />
            ))}
          </div>
          <Button variant="primary" size="sm" icon={<Download size={13} />} onClick={download} disabled={photoScene ? !shownPhoto : !pages}>
            {t("Download PNG")}
          </Button>
        </div>
        <p className="text-helper text-ink-muted">
          {photoScene
            ? t("Made by AI from your cover: check that the title reads exactly right before you use it. Square, up to 2048 px.")
            : t("1600 × 1600 px, made from your first pages (page 1 is the cover). The colors are only an example of a finished page.")}
        </p>
      </div>
    </div>
  );
}
