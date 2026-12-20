"use client";

// Unfinished picture books in picture_book_sessions (sql/17): listed when
// the studio opens, saved as work goes on, closed when the book is made or
// thrown away. Every call degrades to "not available" before the migration
// runs — the studio then works as before, just without resuming.

import { supabase } from "@/lib/supabase/client";
import { parseSession, serializeSession, sessionProgress, type PicArt, type SessionState } from "@/utils/pictureBookSession";

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  done: number;
  total: number;
  state: SessionState;
}

const isMissing = (message: string) => /(picture_book_sessions|does not exist|schema cache|Could not find)/i.test(message);
const table = () => supabase.from("picture_book_sessions" as never);

/** Open (unfinished) sessions, newest first; null when the table isn't there (or signed out). */
export async function listOpenSessions(): Promise<SessionSummary[] | null> {
  const { data, error } = await table().select("id, title, state, updated_at").eq("status", "active").order("updated_at", { ascending: false }).limit(10);
  if (error) return isMissing(error.message) ? null : [];
  const out: SessionSummary[] = [];
  for (const row of (data ?? []) as { id: string; title: string; state: unknown; updated_at: string }[]) {
    const state = parseSession(row.state);
    if (state) out.push({ id: row.id, title: row.title, updatedAt: row.updated_at, ...sessionProgress(state), state });
  }
  return out;
}

/** A new session; null when sessions aren't available. */
export async function createSession(state: SessionState, title: string): Promise<string | null> {
  const { data, error } = await table()
    .insert({ title: title.slice(0, 120), state: serializeSession(state) } as never)
    .select("id")
    .single();
  if (error) {
    if (!isMissing(error.message)) console.warn("[sessions] couldn't start one:", error.message);
    return null;
  }
  return (data as { id: string }).id;
}

/** Saves the state. Throws a message the studio shows (quietly) when it fails. */
export async function saveSession(id: string, state: SessionState, title: string): Promise<void> {
  const { error } = await table()
    .update({ title: title.slice(0, 120), state: serializeSession(state), updated_at: new Date().toISOString() } as never)
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/** Done (the book was made) or cancelled (thrown away): it no longer shows as unfinished. */
export async function closeSession(id: string, status: "done" | "cancelled"): Promise<void> {
  const { error } = await table()
    .update({ status, updated_at: new Date().toISOString() } as never)
    .eq("id", id);
  if (error && !isMissing(error.message)) console.warn("[sessions] couldn't close one:", error.message);
}

/** A private picture's signed link expires: a fresh one for showing it again. Public pictures come back as they are. */
export async function freshLink(art: PicArt): Promise<PicArt> {
  if (!art.asset?.private) return art;
  const [bucket, ...rest] = art.asset.id.split("/");
  const { data } = await supabase.storage.from(bucket).createSignedUrl(rest.join("/"), 60 * 60 * 24);
  return data?.signedUrl ? { ...art, src: data.signedUrl } : art;
}
