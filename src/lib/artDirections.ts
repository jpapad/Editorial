"use client";

// Approved art direction storyboards in the database
// (sql/20_art_directions.sql): immutable versions per book session. The
// editable draft lives in the session itself (utils/pictureBookSession.ts).
// Everything read back is cleaned (lib/artDirection.ts) and its fingerprint
// recomputed — a row is never trusted as stored.

import { supabase } from "@/lib/supabase/client";
import type { Json } from "@/types/database";
import { cleanStoryboard, freezeStoryboard, storyboardFingerprint, type Storyboard, type StoryboardSnapshot } from "@/lib/artDirection";

export const DIRECTIONS_MISSING = "Approving a storyboard isn't set up yet (sql/20_art_directions.sql).";
const isMissing = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);
const fail = (message: string): never => {
  throw new Error(isMissing(message) ? DIRECTIONS_MISSING : message);
};

/** Approves the storyboard as the book's next version (numbered by the database) and returns it frozen. */
export async function approveStoryboard(sessionId: string, content: Storyboard): Promise<StoryboardSnapshot> {
  const clean = cleanStoryboard(content);
  const { data, error } = await supabase.rpc("approve_art_direction", { target: sessionId, content: clean as unknown as Json, content_fingerprint: storyboardFingerprint(clean) });
  if (error) fail(error.message);
  return freezeStoryboard(sessionId, Number(data), clean);
}

/** One approved version. Null when it isn't there (deleted, or not yours). */
export async function loadStoryboardVersion(sessionId: string, version: number): Promise<StoryboardSnapshot | null> {
  const { data, error } = await supabase.from("art_direction_versions").select("content").eq("session_id", sessionId).eq("version", version).maybeSingle();
  if (error) fail(error.message);
  return data ? freezeStoryboard(sessionId, version, cleanStoryboard((data as { content: unknown }).content)) : null;
}
