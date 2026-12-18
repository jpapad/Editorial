// Narration: a book's story words read aloud (Google voices, /api/tts),
// one MP3 per page, listed in a small public JSON file next to them in the
// `book-audio` bucket (sql/16_picture_books.sql). A QR code in the book
// opens /listen/<owner>/<book>, which reads that list and plays the pages.
// Pure: what to read, where it lives, and checking a list read back.

import type { BookPage, TextData } from "@/types/editor";

export const AUDIO_BUCKET = "book-audio";
export const MAX_NARRATED_PAGES = 64;

export interface NarratedPage {
  /** The page's number in the book. */
  page: number;
  text: string;
  /** Public MP3 link. */
  audio: string;
}

export interface NarrationManifest {
  v: 1;
  title: string;
  lang: string;
  pages: NarratedPage[];
}

/** The words to read on each page, in reading order (top to bottom), with their language — pages without story words are skipped. */
export function narrationPages(pages: BookPage[], fallbackLang: string): { page: number; text: string; lang: string }[] {
  const out: { page: number; text: string; lang: string }[] = [];
  pages.forEach((p, i) => {
    const texts = p.objects.filter((o): o is TextData => o.kind === "text" && o.role === "storyText" && !o.hidden && o.text.trim().length > 0).sort((a, b) => a.y - b.y || a.x - b.x);
    if (texts.length === 0) return;
    out.push({ page: i + 1, text: texts.map((t) => t.text.replace(/\s+/g, " ").trim()).join(" "), lang: texts[0].lang ?? fallbackLang });
  });
  return out.slice(0, MAX_NARRATED_PAGES);
}

/** Where a book's page list is kept in the bucket. */
export const manifestPath = (ownerId: string, bookId: string) => `${ownerId}/${bookId}.json`;

/** The path a book's QR code opens. */
export const listenPath = (ownerId: string, bookId: string) => `/listen/${ownerId}/${bookId}`;

const ID = /^[0-9a-f-]{36}$/i;
/** Only real ids make a listen link (the path goes into a storage URL). */
export const validListenIds = (owner: unknown, book: unknown): boolean => typeof owner === "string" && typeof book === "string" && ID.test(owner) && ID.test(book);

/** A page list read back from storage, or null if it isn't one — every audio link must be one of ours (https, in the audio bucket). */
export function parseManifest(raw: unknown, storageBase: string): NarrationManifest | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== 1 || typeof m.title !== "string" || !Array.isArray(m.pages)) return null;
  const prefix = `${storageBase.replace(/\/$/, "")}/storage/v1/object/public/${AUDIO_BUCKET}/`;
  const pages: NarratedPage[] = [];
  for (const p of m.pages.slice(0, MAX_NARRATED_PAGES)) {
    if (!p || typeof p !== "object") continue;
    const { page, text, audio } = p as Record<string, unknown>;
    if (typeof page === "number" && typeof text === "string" && typeof audio === "string" && audio.startsWith(prefix) && !audio.includes("..")) pages.push({ page, text: text.slice(0, 2000), audio });
  }
  return pages.length ? { v: 1, title: m.title.slice(0, 200), lang: typeof m.lang === "string" ? m.lang.slice(0, 8) : "en", pages } : null;
}
