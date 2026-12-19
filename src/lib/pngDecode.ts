// A small PNG decoder for server-side inspection (Pagewright 2.0, phase
// 1E.2): Node's own zlib, no new dependency. Non-interlaced PNGs with 8- or
// 16-bit samples, grey / RGB / palette / grey+alpha / RGBA — what the image
// providers return. Anything else (interlaced, 1/2/4-bit, a broken file)
// comes back as an explained failure, never as made-up pixels. Node only.

import { inflateSync } from "node:zlib";

export interface DecodedPng {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel. */
  data: Uint8Array;
  channels: 4;
  /** The file's own colour type (0 grey, 2 RGB, 3 palette, 4 grey+alpha, 6 RGBA) and whether it can carry transparency. */
  colorType: number;
  bitDepth: number;
  hasAlphaChannel: boolean;
}

export type PngResult = { ok: true; png: DecodedPng } | { ok: false; reason: string };

/** The largest picture decoded (4096 × 4096 plus a margin): about 67 MB of RGBA. */
export const MAX_DECODE_PIXELS = 17_000_000;

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function decodePng(bytes: Uint8Array, maxPixels = MAX_DECODE_PIXELS): PngResult {
  if (bytes.length < 33 || SIG.some((v, i) => bytes[i] !== v)) return { ok: false, reason: "not a PNG file" };
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  let ended = false;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    if (pos + 12 + len > buf.length) return { ok: false, reason: `truncated ${type} chunk` };
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") {
      ended = true;
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height) return { ok: false, reason: "no IHDR" };
  if (!ended) return { ok: false, reason: "no IEND (truncated file)" };
  if (width * height > maxPixels) return { ok: false, reason: `too large to decode here (${width}×${height})` };
  if (interlace !== 0) return { ok: false, reason: "interlaced PNG (not decoded here)" };
  if (bitDepth !== 8 && bitDepth !== 16) return { ok: false, reason: `${bitDepth}-bit samples (not decoded here)` };
  const spp = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!spp || (colorType === 3 && (bitDepth !== 8 || !palette))) return { ok: false, reason: `unsupported colour type ${colorType}` };
  const bpp = spp * (bitDepth / 8);
  const stride = width * bpp;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height + 1024 });
  } catch (err) {
    return { ok: false, reason: `the picture data can't be inflated (${err instanceof Error ? err.message.slice(0, 80) : "zlib"})` };
  }
  if (raw.length < (stride + 1) * height) return { ok: false, reason: "picture data shorter than its size" };

  // Undo the per-row filters in place.
  const cur = Buffer.alloc(stride);
  const prev = Buffer.alloc(stride);
  const out = new Uint8Array(width * height * 4);
  const sample = (row: Buffer, i: number) => (bitDepth === 16 ? row[i * 2] : row[i]);
  for (let y = 0; y < height; y++) {
    const off = y * (stride + 1);
    const filter = raw[off];
    for (let x = 0; x < stride; x++) {
      const r = raw[off + 1 + x];
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v: number;
      switch (filter) {
        case 0: v = r; break;
        case 1: v = r + a; break;
        case 2: v = r + b; break;
        case 3: v = r + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = r + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          return { ok: false, reason: `unknown row filter ${filter}` };
      }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 0 || colorType === 4) {
        const g = sample(cur, x * spp);
        out[o] = out[o + 1] = out[o + 2] = g;
        out[o + 3] = colorType === 4 ? sample(cur, x * spp + 1) : 255;
      } else if (colorType === 2 || colorType === 6) {
        out[o] = sample(cur, x * spp);
        out[o + 1] = sample(cur, x * spp + 1);
        out[o + 2] = sample(cur, x * spp + 2);
        out[o + 3] = colorType === 6 ? sample(cur, x * spp + 3) : 255;
      } else {
        const idx = cur[x];
        out[o] = palette![idx * 3] ?? 0;
        out[o + 1] = palette![idx * 3 + 1] ?? 0;
        out[o + 2] = palette![idx * 3 + 2] ?? 0;
        out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
    cur.copy(prev);
  }
  return { ok: true, png: { width, height, data: out, channels: 4, colorType, bitDepth, hasAlphaChannel: colorType === 4 || colorType === 6 || (colorType === 3 && Boolean(trns)) } };
}
