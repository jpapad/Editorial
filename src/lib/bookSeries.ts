"use client";

// Series (sql/16_picture_books.sql → book_series): a picture book's look and
// cast — with their model sheets, kept in storage — saved to start the next
// book with the same characters drawn the same way.

import { supabase } from "@/lib/supabase/client";
import { uploadBookImage } from "@/lib/imageUploader";
import type { CastMember } from "@/services/pictureBook";
import type { StyleSnapshot } from "@/lib/styleLibrary";

export interface SeriesLook {
  style: string;
  palette: string;
  trim: string;
  storyFont: string;
  titleFont: string;
  emphasisColor: string;
  lang: string;
  age: string;
  /**
   * `sheet`: the model sheet's link (or data URL when storage isn't set up), with its size.
   * `asset`: its storage id — a sheet drawn from a child's photo lives in the private
   * bucket and its link is signed afresh each time the series is opened.
   */
  cast: (CastMember & { sheet?: { src: string; width: number; height: number; asset?: { id: string; private: boolean } } })[];
  /** The series' frozen style (lib/styleLibrary.ts): the next book continues with exactly this look. */
  styleSnapshot?: StyleSnapshot;
  /** The series' Visual Bible version (sql/19): the next book starts from it; a newer one is applied on purpose. */
  bible?: { id: string; version: number };
}

export interface BookSeries {
  id: string;
  name: string;
  look: SeriesLook;
  updatedAt: string;
}

const isMissing = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);

/** The user's series, newest first — null when the table isn't there yet (or signed out). */
export async function listSeries(): Promise<BookSeries[] | null> {
  const { data, error } = await supabase.from("book_series").select("id, name, look, updated_at").order("updated_at", { ascending: false }).limit(100);
  if (error) return isMissing(error.message) ? null : [];
  return (data ?? []).map((r: { id: string; name: string; look: SeriesLook; updated_at: string }) => ({ id: r.id, name: r.name, look: r.look, updatedAt: r.updated_at }));
}

/** Saves (or updates, by id) a series. The sheets go to storage first so the row stays small. Throws a user-facing message. */
export async function saveSeries(name: string, look: SeriesLook, id?: string): Promise<BookSeries> {
  const cast = await Promise.all(look.cast.map(async (c) => (c.sheet ? { ...c, sheet: { ...c.sheet, src: (await uploadBookImage(c.sheet.src).catch(() => null)) ?? c.sheet.src } } : c)));
  // Embedded sheets (no storage) would make the row too big: keep the words, drop the pictures.
  const small = { ...look, cast: cast.map((c) => (c.sheet?.src.startsWith("data:") ? { id: c.id, name: c.name, look: c.look } : c)) };
  const row = { name: name.trim().slice(0, 80) || "Series", look: small, updated_at: new Date().toISOString() };
  const query = id ? supabase.from("book_series").update(row as never).eq("id", id) : supabase.from("book_series").insert(row as never);
  const { data, error } = await query.select("id, name, look, updated_at").single();
  if (error) throw new Error(isMissing(error.message) ? "Series aren't set up yet (sql/16_picture_books.sql)." : error.message);
  const r = data as { id: string; name: string; look: SeriesLook; updated_at: string };
  return { id: r.id, name: r.name, look: r.look, updatedAt: r.updated_at };
}
