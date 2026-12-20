// What a generated picture really is — who drew it, with which model, at
// what size, for how much — measured, never assumed. The studio labels a
// picture "4K" only when its pixels are 4K, whatever was asked for.
// Pure: no I/O, safe in the browser and on the server.

import type { ImageQuality } from "@/lib/googleCost";

/** Bumped whenever the picture-book prompts change in a way that changes the pictures. */
export const PICTURE_BOOK_PROMPT_VERSION = "pb-2026.12.1";

export type SizeTier = "4K" | "2K" | "1K" | "small";

export interface ImageMeta {
  provider: "google" | "openai" | "fal";
  model: string;
  /** Measured from the picture's own bytes. */
  width: number;
  height: number;
  requestedQuality: ImageQuality;
  /** The pixel size asked of the model ("4K" for finals); absent when the model has no size choice. */
  requestedSize?: "1K" | "2K" | "4K";
  /** From the measured pixels. */
  deliveredSize: SizeTier;
  /** Estimated USD; null when the provider doesn't tell us (never a made-up 0). */
  costUsd: number | null;
  promptVersion: string;
  /** Storage ids (or "inline") of the pictures sent along: sheets, the draft, a photo ("photo", never stored). */
  referenceIds: string[];
  createdAt: string;
  /** Drawn with a Visual Bible (phase 1C): which version, and its content fingerprint. */
  bible?: { id: string; version: number; fingerprint: string };
  /** Bible entities that had no picture to send ("<entity id>:none|unavailable"). */
  missingReferences?: string[];
  /** Bible pictures left out to stay within the model's limit (storage ids). */
  droppedReferences?: string[];
  /** Drawn under an approved art direction (phase 1D): the book's session id, the storyboard version and its fingerprint. */
  direction?: { id: string; version: number; fingerprint: string };
}

export interface ImageAsset {
  /** "<bucket>/<user>/<sha256>.<ext>", or "inline" when storage isn't set up. */
  id: string;
  /** A public URL, a signed URL (private bucket), or the data URL itself (inline). */
  url: string;
  /** In the private bucket: open it through a signed URL only. */
  private: boolean;
  meta: ImageMeta;
}

/** The tier a picture really is, by its long side: 4K ≥ 3500 px, 2K ≥ 1800, 1K ≥ 900. */
export function sizeTier(width: number, height: number): SizeTier {
  const side = Math.max(width, height);
  return side >= 3500 ? "4K" : side >= 1800 ? "2K" : side >= 900 ? "1K" : "small";
}

const TIER_RANK: Record<SizeTier, number> = { small: 0, "1K": 1, "2K": 2, "4K": 3 };

/** True when what arrived is at least what was asked for (always true when nothing in particular was asked). */
export function meetsRequest(meta: Pick<ImageMeta, "requestedSize" | "deliveredSize">): boolean {
  return !meta.requestedSize || TIER_RANK[meta.deliveredSize] >= TIER_RANK[meta.requestedSize];
}

/** Pixels per inch when the picture fills a `widthIn` × `heightIn` area (the lower of the two axes). */
export function printDpi(width: number, height: number, widthIn: number, heightIn: number): number {
  if (!(widthIn > 0 && heightIn > 0)) return 0;
  return Math.floor(Math.min(width / widthIn, height / heightIn));
}

/** The label shown on a picture: its real tier and size, and a note when less arrived than was asked. */
export function qualityLabel(meta: Pick<ImageMeta, "width" | "height" | "requestedSize" | "deliveredSize">): { text: string; short: boolean } {
  const base = `${meta.deliveredSize === "small" ? "" : `${meta.deliveredSize} · `}${meta.width}×${meta.height}`;
  const short = !meetsRequest(meta);
  return { text: short ? `${base} (${meta.requestedSize} asked)` : base, short };
}

/** Width and height read from a PNG, JPEG or WebP's own bytes; null when unreadable. */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number; mime: string } | null {
  const b = bytes;
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  // PNG: the IHDR chunk.
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: u32(16), height: u32(20), mime: "image/png" };
  // JPEG: walk the segments to the first start-of-frame.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = u16(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: u16(i + 7), height: u16(i + 5), mime: "image/jpeg" };
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP, then VP8 / VP8L / VP8X.
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8 ") return { width: ((b[26] | (b[27] << 8)) & 0x3fff), height: ((b[28] | (b[29] << 8)) & 0x3fff), mime: "image/webp" };
    if (chunk === "VP8L") {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, mime: "image/webp" };
    }
    if (chunk === "VP8X") return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)), mime: "image/webp" };
  }
  return null;
}

/** Only well-formed metadata survives a round trip through the session store or a job's result. */
export function parseImageMeta(raw: unknown): ImageMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const width = num(m.width);
  const height = num(m.height);
  if (!width || !height || typeof m.model !== "string" || !["google", "openai", "fal"].includes(m.provider as string)) return null;
  const size = (v: unknown) => (v === "1K" || v === "2K" || v === "4K" ? v : undefined);
  return {
    provider: m.provider as ImageMeta["provider"],
    model: m.model.slice(0, 80),
    width,
    height,
    requestedQuality: m.requestedQuality === "print" ? "print" : "draft",
    requestedSize: size(m.requestedSize),
    // Re-measured from the numbers, never trusted as sent.
    deliveredSize: sizeTier(width, height),
    costUsd: num(m.costUsd),
    promptVersion: typeof m.promptVersion === "string" ? m.promptVersion.slice(0, 40) : "unknown",
    referenceIds: Array.isArray(m.referenceIds) ? m.referenceIds.filter((r): r is string => typeof r === "string").slice(0, 16).map((r) => r.slice(0, 200)) : [],
    createdAt: typeof m.createdAt === "string" ? m.createdAt.slice(0, 40) : new Date(0).toISOString(),
    ...bibleMeta(m),
  };
}

const ids = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((r): r is string => typeof r === "string").slice(0, max).map((r) => r.slice(0, 200)) : []);

/** The Visual Bible provenance, when there is one (absent for every older picture). */
function bibleMeta(m: Record<string, unknown>): Pick<ImageMeta, "bible" | "missingReferences" | "droppedReferences" | "direction"> {
  const b = m.bible && typeof m.bible === "object" ? (m.bible as Record<string, unknown>) : null;
  if (!b || typeof b.id !== "string" || !Number.isInteger(b.version) || typeof b.fingerprint !== "string") return {};
  const d = m.direction && typeof m.direction === "object" ? (m.direction as Record<string, unknown>) : null;
  return {
    bible: { id: b.id.slice(0, 64), version: b.version as number, fingerprint: b.fingerprint.slice(0, 16) },
    missingReferences: ids(m.missingReferences, 30),
    droppedReferences: ids(m.droppedReferences, 30),
    // An art direction is only ever drawn with a Bible (phase 1D).
    ...(d && typeof d.id === "string" && Number.isInteger(d.version) && typeof d.fingerprint === "string" ? { direction: { id: d.id.slice(0, 64), version: d.version as number, fingerprint: d.fingerprint.slice(0, 16) } } : {}),
  };
}

/**
 * The storage id behind one of our picture links (public or signed), so a
 * picture saved before ids were kept — a series' model sheet — can still be
 * sent as a reference by id. Null for anything else.
 */
export function assetIdFromUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const m = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/(book-images|book-private)\/([0-9a-f-]{36}\/[0-9a-f]{64}\.(?:png|jpg|webp))(?:\?|$)/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}
