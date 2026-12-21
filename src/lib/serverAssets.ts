// Generated pictures go straight from the AI route into Supabase Storage,
// with the signed-in user's own client (RLS keeps them in their folder), so
// a 4K picture never travels back through a function response as base64 —
// Vercel caps a response at ~4.5 MB. And the pictures sent along as
// references (model sheets, the approved draft) come in as storage ids the
// server reads back from the user's own folder, not as base64 bodies.
//
// Node only (AI routes). `StorageLike` is the slice of the Supabase client
// used here, so tests can pass a fake.

import { createHash } from "node:crypto";
import { imageDimensions } from "@/lib/imageAsset";
import type { JobResult } from "@/lib/imageJobs";

export const PUBLIC_BUCKET = "book-images";
/** Pictures drawn from a child's photo: opened through signed URLs only (sql/17). */
export const PRIVATE_BUCKET = "book-private";
/** How long a signed link to a private picture opens. */
export const SIGNED_SECONDS = 60 * 60 * 24;
/** Bucket limit (sql/07): a bigger PNG is stored as a high-quality JPEG. */
const MAX_STORED_BYTES = 10 * 1024 * 1024;
/** Above this a picture can't come back inline from a Vercel function. */
export const MAX_INLINE_BYTES = 3_500_000;

type StorageResult<T> = Promise<{ data: T | null; error: { message: string } | null }>;
export interface StorageLike {
  storage: {
    from(bucket: string): {
      upload(path: string, body: Blob | Buffer, options: { contentType: string; cacheControl?: string; upsert?: boolean }): StorageResult<unknown>;
      download(path: string): StorageResult<Blob>;
      getPublicUrl(path: string): { data: { publicUrl: string } };
      createSignedUrl(path: string, seconds: number): StorageResult<{ signedUrl: string }>;
    };
  };
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function decodeDataUri(dataUri: string): { bytes: Buffer; mime: string } | null {
  // The header is matched alone and the payload checked for any stray character: one regex over a 4K picture's
  // whole data URL (tens of MB) overflows the regex engine's stack ("Maximum call stack size exceeded").
  const m = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(dataUri.slice(0, 40));
  if (!m) return null;
  const payload = dataUri.slice(m[0].length);
  if (!payload || /[^A-Za-z0-9+/=\s]/.test(payload)) return null;
  return { bytes: Buffer.from(payload, "base64"), mime: m[1] };
}

/** sharp ships with Next.js; loaded only when a picture must be shrunk, and its absence is survivable. */
async function reencode(bytes: Buffer, options: { maxSide?: number; quality: number }): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    let img = sharp(bytes);
    if (options.maxSide) img = img.resize({ width: options.maxSide, height: options.maxSide, fit: "inside", withoutEnlargement: true });
    return await img.flatten({ background: "#ffffff" }).jpeg({ quality: options.quality, mozjpeg: true }).toBuffer();
  } catch (err) {
    console.warn("[serverAssets] couldn't re-encode a picture:", err instanceof Error ? err.message : err);
    return null;
  }
}

export interface StoredPicture {
  /** "<bucket>/<user>/<sha256>.<ext>" */
  id: string;
  url: string;
  private: boolean;
  bytes: number;
}

/**
 * Stores a generated picture in the user's folder, named by its content
 * (the same picture twice is one file). Returns null when storage isn't
 * usable (no bucket yet, no permission) — the caller decides what then.
 */
export async function storePicture(client: StorageLike, userId: string, dataUri: string, options: { private?: boolean } = {}): Promise<StoredPicture | null> {
  const decoded = decodeDataUri(dataUri);
  if (!decoded) return null;
  let { bytes } = decoded;
  // The type is what the bytes are, not what the data URL claims.
  let mime = imageDimensions(bytes)?.mime;
  if (!mime) return null;
  if (bytes.length > MAX_STORED_BYTES) {
    const jpeg = await reencode(bytes, { quality: 93 });
    if (!jpeg || jpeg.length > MAX_STORED_BYTES) return null;
    bytes = jpeg;
    mime = "image/jpeg";
  }
  const bucket = options.private ? PRIVATE_BUCKET : PUBLIC_BUCKET;
  const path = `${userId}/${createHash("sha256").update(bytes).digest("hex")}.${EXT[mime]}`;
  const store = client.storage.from(bucket);
  const { error } = await store.upload(path, bytes, { contentType: mime, cacheControl: "31536000", upsert: false });
  if (error && !/already exists|duplicate|409/i.test(error.message)) {
    console.warn(`[serverAssets] upload to ${bucket} failed:`, error.message);
    return null;
  }
  let url: string;
  if (options.private) {
    const signed = await store.createSignedUrl(path, SIGNED_SECONDS);
    if (signed.error || !signed.data) return null;
    url = signed.data.signedUrl;
  } else {
    url = store.getPublicUrl(path).data.publicUrl;
  }
  return { id: `${bucket}/${path}`, url, private: Boolean(options.private), bytes: bytes.length };
}

/** "book-images/<uid>/<hash>.png" → its bucket and path, only inside `userId`'s own folder of our buckets. */
export function ownAssetPath(id: unknown, userId: string): { bucket: string; path: string } | null {
  if (typeof id !== "string") return null;
  const m = /^(book-images|book-private)\/([0-9a-f-]{36})\/([0-9a-f]{64}\.(?:png|jpg|webp))$/.exec(id);
  if (!m || m[2] !== userId) return null;
  return { bucket: m[1], path: `${m[2]}/${m[3]}` };
}

/** A storage id in the private bucket: anything drawn from it is private too. */
export const isPrivateId = (id: string) => id.startsWith(`${PRIVATE_BUCKET}/`);

/**
 * The exact stored bytes of a picture in `userId`'s own folder (null: not theirs, or not readable).
 * The public bucket has no read policy (sql/07: it is read through public links); the private one is read as its owner.
 */
export async function readOwnAsset(client: StorageLike, userId: string, id: unknown): Promise<Buffer | null> {
  const own = ownAssetPath(id, userId);
  if (!own) return null;
  if (own.bucket === PUBLIC_BUCKET) {
    const response = await fetch(client.storage.from(own.bucket).getPublicUrl(own.path).data.publicUrl, { cache: "no-store" }).catch(() => null);
    if (!response?.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  }
  const { data, error } = await client.storage.from(own.bucket).download(own.path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

export interface Reference {
  data: Buffer;
  mimeType: string;
  /** The storage id it came from, or "inline". */
  id: string;
}

/**
 * A picture sent along with a request, by storage id (read from the user's
 * own folder) or — for a project without storage — as a data URL. Shrunk to
 * `maxSide` as a JPEG when it is bigger than `maxBytes`. Null: not usable.
 */
export async function loadReference(client: StorageLike, userId: string, ref: { asset?: unknown; src?: unknown }, options: { maxBytes: number; maxSide: number }): Promise<Reference | null> {
  let bytes: Buffer;
  let mime: string;
  let id = "inline";
  const own = ownAssetPath(ref.asset, userId);
  if (own) {
    const read = await readOwnAsset(client, userId, ref.asset);
    if (!read) return null;
    bytes = read;
    const dims = imageDimensions(bytes);
    if (!dims) return null;
    mime = dims.mime;
    id = `${own.bucket}/${own.path}`;
  } else if (typeof ref.src === "string") {
    const decoded = decodeDataUri(ref.src);
    if (!decoded || decoded.bytes.length > options.maxBytes * 2) return null;
    ({ bytes, mime } = decoded);
  } else {
    return null;
  }
  if (bytes.length > options.maxBytes) {
    const small = await reencode(bytes, { maxSide: options.maxSide, quality: 88 });
    if (!small || small.length > options.maxBytes) return null;
    bytes = small;
    mime = "image/jpeg";
  }
  return { data: bytes, mimeType: mime, id };
}

/** A stored picture as the studio's routes answer with it: its reference and metadata, a private one's link signed afresh. */
export async function pictureAnswer(storage: StorageLike, userId: string, result: JobResult, replayed: boolean) {
  let url = result.asset.url;
  const own = result.asset.private ? ownAssetPath(result.asset.id, userId) : null;
  if (own && own.bucket === PRIVATE_BUCKET) {
    const signed = await storage.storage.from(own.bucket).createSignedUrl(own.path, SIGNED_SECONDS);
    if (signed.data) url = signed.data.signedUrl;
  }
  return { asset: { ...result.asset, url }, meta: result.meta, src: url, width: result.meta.width, height: result.meta.height, provider: result.meta.provider, replayed };
}
