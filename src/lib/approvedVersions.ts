// Server-side checks of approved, immutable versions, read under the
// signed-in user's own RLS (another user's rows are invisible):
//   * a Visual Bible version (sql/19) — the fingerprint the browser sends
//     must be the one approved;
//   * an art direction storyboard (sql/20) — read from the database itself
//     (never the browser's copy) and its stored fingerprint re-checked.
// Shared by /api/picture-book-art, /api/edit-picture and /api/art-direction.
// Node only.

import { cleanStoryboard, storyboardFingerprint, type StoryboardSnapshot } from "@/lib/artDirection";
import type { BibleSnapshot } from "@/lib/visualBible";

type Answer = PromiseLike<{ data: unknown; error: { message: string } | null }>;
interface Filter {
  eq(column: string, value: unknown): Filter;
  maybeSingle(): Answer;
}
/** The part of a Supabase client these checks use. */
export interface VersionReader {
  from(table: string): { select(columns: string): Filter };
}

export type Refusal = { error: string; status: number };
const isMissingTable = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);

/** Null when the version is the user's own and unchanged; else why not. */
export async function verifyBibleVersion(db: VersionReader, bible: Pick<BibleSnapshot, "bibleId" | "version" | "fingerprint">): Promise<Refusal | null> {
  const { data, error } = await db.from("visual_bible_versions").select("fingerprint").eq("bible_id", bible.bibleId).eq("version", bible.version).maybeSingle();
  if (error) return isMissingTable(error.message) ? { error: "Visual Bibles aren't set up yet (sql/19_visual_bibles.sql).", status: 400 } : { error: "The Visual Bible couldn't be checked — try again.", status: 503 };
  if (!data || (data as { fingerprint: string }).fingerprint !== bible.fingerprint) return { error: "This Visual Bible version isn't yours or doesn't match what was approved — apply it to the book again.", status: 400 };
  return null;
}

/** The approved storyboard version, as stored — or why it can't be used. */
export async function loadApprovedStoryboard(db: VersionReader, sessionId: string, version: number): Promise<StoryboardSnapshot | Refusal> {
  const { data, error } = await db.from("art_direction_versions").select("content, fingerprint").eq("session_id", sessionId).eq("version", version).maybeSingle();
  if (error) return isMissingTable(error.message) ? { error: "Approving a storyboard isn't set up yet (sql/20_art_directions.sql).", status: 400 } : { error: "The storyboard couldn't be checked — try again.", status: 503 };
  if (!data) return { error: "This storyboard version isn't yours or doesn't exist — approve the storyboard again.", status: 400 };
  const row = data as { content: unknown; fingerprint: string };
  const content = cleanStoryboard(row.content);
  const fingerprint = storyboardFingerprint(content);
  // A stored row whose content no longer matches what was approved is never used.
  if (fingerprint !== row.fingerprint) return { error: "This storyboard version doesn't match what was approved — approve the storyboard again.", status: 400 };
  return { sessionId, version, fingerprint, content };
}
