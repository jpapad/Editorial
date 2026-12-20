"use client";

// The user's own styles and starred styles (sql/18_style_library.sql). Until
// that migration runs — or when signed out — both are kept in this browser
// only, and `remote` says so (the gallery tells the user).

import { supabase } from "@/lib/supabase/client";
import { cleanCustomStyle, type CustomStyle } from "@/lib/styleLibrary";

const LOCAL_STYLES = "pagewright-custom-styles";
const LOCAL_FAVORITES = "pagewright-style-favorites";
const isMissing = (message: string) => /(user_styles|style_favorites|does not exist|schema cache|Could not find)/i.test(message);

function readLocal<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode: not remembered
  }
}

export interface StyleShelf {
  styles: CustomStyle[];
  favorites: string[];
  /** false: kept on this device only (sql/18 not run, or signed out). */
  remote: boolean;
}

export async function loadShelf(): Promise<StyleShelf> {
  const [styles, favorites] = await Promise.all([
    supabase.from("user_styles" as never).select("id, version, style, updated_at").order("updated_at", { ascending: false }).limit(200),
    supabase.from("style_favorites" as never).select("style_id").limit(500),
  ]);
  if (styles.error || favorites.error) {
    const message = styles.error?.message ?? favorites.error?.message ?? "";
    if (!isMissing(message)) console.warn("[styles] couldn't load:", message);
    const local = readLocal<unknown[]>(LOCAL_STYLES, []).map(cleanCustomStyle).filter((s): s is CustomStyle => Boolean(s));
    return { styles: local, favorites: readLocal<string[]>(LOCAL_FAVORITES, []).filter((x) => typeof x === "string"), remote: false };
  }
  const rows = (styles.data ?? []) as { id: string; version: number; style: unknown; updated_at: string }[];
  return {
    styles: rows.map((r) => cleanCustomStyle({ ...(r.style as object), id: r.id, version: r.version, updatedAt: r.updated_at })).filter((s): s is CustomStyle => Boolean(s)),
    favorites: ((favorites.data ?? []) as { style_id: string }[]).map((f) => f.style_id),
    remote: true,
  };
}

/** Saves a custom style as a NEW version (books keep the version they were made with). Returns it as saved. */
export async function saveCustomStyle(style: CustomStyle, shelf: StyleShelf): Promise<CustomStyle> {
  const existing = shelf.styles.find((s) => s.id === style.id);
  const next = cleanCustomStyle({ ...style, version: existing ? existing.version + 1 : 1, updatedAt: new Date().toISOString() });
  if (!next) throw new Error("A style needs a name and an art direction.");
  if (shelf.remote) {
    const { error } = await supabase.from("user_styles" as never).upsert({ id: next.id, name: next.name, version: next.version, style: next, updated_at: next.updatedAt } as never, { onConflict: "user_id,id" });
    if (error) throw new Error(error.message);
  } else {
    writeLocal(LOCAL_STYLES, [next, ...shelf.styles.filter((s) => s.id !== next.id)]);
  }
  return next;
}

export async function deleteCustomStyle(id: string, shelf: StyleShelf): Promise<void> {
  if (shelf.remote) {
    const { error } = await supabase.from("user_styles" as never).delete().eq("id", id);
    if (error) throw new Error(error.message);
  } else {
    writeLocal(LOCAL_STYLES, shelf.styles.filter((s) => s.id !== id));
  }
}

/** Stars or un-stars a style; returns the new list. */
export async function toggleFavorite(styleId: string, shelf: StyleShelf): Promise<string[]> {
  const on = !shelf.favorites.includes(styleId);
  const next = on ? [...shelf.favorites, styleId] : shelf.favorites.filter((x) => x !== styleId);
  if (shelf.remote) {
    const { error } = on ? await supabase.from("style_favorites" as never).insert({ style_id: styleId } as never) : await supabase.from("style_favorites" as never).delete().eq("style_id", styleId);
    if (error && !/duplicate|23505/i.test(error.message)) throw new Error(error.message);
  } else {
    writeLocal(LOCAL_FAVORITES, next);
  }
  return next;
}
