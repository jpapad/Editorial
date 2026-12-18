"use client";

// Narrating a book (utils/narration.ts): each page read by Google's voice
// (/api/tts), uploaded to the `book-audio` bucket (named by content, so a
// page that didn't change isn't uploaded again), then the page list, and
// the QR code for the /listen link.

import QRCode from "qrcode";
import { supabase } from "@/lib/supabase/client";
import { AUDIO_BUCKET, listenPath, manifestPath, narrationPages, type NarrationManifest } from "@/utils/narration";
import type { TFunction } from "@/lib/i18n";
import type { BookPage } from "@/types/editor";

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const notSetUp = (message: string) => /bucket not found|not found|row-level security|policy/i.test(message);

/**
 * Reads the book's story pages aloud and publishes them. Returns the full
 * /listen link. Throws a user-facing Error (voices or storage not set up,
 * signed out…).
 */
export async function narrateBook(input: { bookId: string; title: string; lang: string; pages: BookPage[] }, t: TFunction, onProgress?: (done: number, total: number) => void): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const owner = data.session?.user.id;
  if (!owner) throw new Error(t("Sign in to add narration."));
  const pages = narrationPages(input.pages, input.lang);
  if (pages.length === 0) throw new Error(t("There are no story words to read."));
  const bucket = supabase.storage.from(AUDIO_BUCKET);
  const narrated: NarrationManifest["pages"] = [];
  for (const [i, p] of pages.entries()) {
    onProgress?.(i, pages.length);
    const response = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: p.text, lang: p.lang }) });
    if (response.status === 503) throw new Error(t("Read-aloud voices aren't set up (Cloud Text-to-Speech)."));
    if (!response.ok) throw new Error(t("Reading page {n} aloud failed.", { n: p.page }));
    const bytes = new Uint8Array(await response.arrayBuffer());
    const path = `${owner}/${await sha256(bytes)}.mp3`;
    const { error } = await bucket.upload(path, new Blob([bytes as BlobPart], { type: "audio/mpeg" }), { contentType: "audio/mpeg", cacheControl: "31536000", upsert: false });
    if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(notSetUp(error.message) ? t("Narration storage isn't set up yet (sql/16_picture_books.sql).") : error.message);
    narrated.push({ page: p.page, text: p.text, audio: bucket.getPublicUrl(path).data.publicUrl });
  }
  onProgress?.(pages.length, pages.length);
  const manifest: NarrationManifest = { v: 1, title: input.title, lang: input.lang, pages: narrated };
  const { error } = await bucket.upload(manifestPath(owner, input.bookId), new Blob([JSON.stringify(manifest)], { type: "application/json" }), { contentType: "application/json", cacheControl: "60", upsert: true });
  if (error) throw new Error(notSetUp(error.message) ? t("Narration storage isn't set up yet (sql/16_picture_books.sql).") : error.message);
  return `${window.location.origin}${listenPath(owner, input.bookId)}`;
}

/** A QR code for a link, as an SVG data URL (prints sharp at any size). */
export async function qrCode(url: string): Promise<string> {
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } });
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
