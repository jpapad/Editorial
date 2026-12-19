"use client";

// Visual Style Bibles in the database (sql/19_visual_bibles.sql): the
// editable draft and the approved, immutable versions. Everything read back
// is cleaned (lib/visualBible.ts) and its fingerprint recomputed — a row is
// never trusted as stored. Null from a list means the tables aren't there
// yet (or signed out): picture books then work as before, without a Bible.

import { supabase } from "@/lib/supabase/client";
import type { Json } from "@/types/database";
import { bibleFingerprint, cleanBibleContent, freezeBible, type BibleContent, type BibleSnapshot } from "@/lib/visualBible";

export interface VisualBibleRow {
  id: string;
  name: string;
  seriesId: string | null;
  draft: BibleContent;
  latestVersion: number;
  updatedAt: string;
}

export interface BibleVersionInfo {
  version: number;
  fingerprint: string;
  approvedAt: string;
}

export const BIBLES_MISSING = "Visual Bibles aren't set up yet (sql/19_visual_bibles.sql).";
const isMissing = (message: string) => /(does not exist|schema cache|Could not find)/i.test(message);
const fail = (message: string): never => {
  throw new Error(isMissing(message) ? BIBLES_MISSING : message);
};

type Row = { id: string; name: string; series_id: string | null; draft: unknown; latest_version: number; updated_at: string };
const toRow = (r: Row): VisualBibleRow => ({ id: r.id, name: r.name, seriesId: r.series_id, draft: cleanBibleContent(r.draft), latestVersion: r.latest_version, updatedAt: r.updated_at });
const COLUMNS = "id, name, series_id, draft, latest_version, updated_at";

/** The user's Bibles, newest first — null when the tables aren't there yet (or signed out). */
export async function listBibles(): Promise<VisualBibleRow[] | null> {
  const { data, error } = await supabase.from("visual_bibles").select(COLUMNS).order("updated_at", { ascending: false }).limit(100);
  if (error) return isMissing(error.message) ? null : [];
  return ((data ?? []) as Row[]).map(toRow);
}

/** Creates (no id) or saves the draft of a Bible. Approved versions are never touched. */
export async function saveBibleDraft(draft: BibleContent, options: { id?: string; seriesId?: string | null } = {}): Promise<VisualBibleRow> {
  const clean = cleanBibleContent(draft);
  const row: Record<string, unknown> = { name: clean.name, draft: clean, updated_at: new Date().toISOString() };
  if (options.seriesId !== undefined) row.series_id = options.seriesId;
  const query = options.id ? supabase.from("visual_bibles").update(row as never).eq("id", options.id) : supabase.from("visual_bibles").insert(row as never);
  const { data, error } = await query.select(COLUMNS).single();
  if (error) fail(error.message);
  return toRow(data as unknown as Row);
}

/** Approves the content as the Bible's next version (numbered by the database) and returns it frozen. */
export async function approveBible(id: string, content: BibleContent): Promise<BibleSnapshot> {
  const clean = cleanBibleContent(content);
  const { data, error } = await supabase.rpc("approve_visual_bible", { target: id, content: clean as unknown as Json, content_fingerprint: bibleFingerprint(clean) });
  if (error) fail(error.message);
  return freezeBible(id, Number(data), clean);
}

/** The approved versions of a Bible, newest first. */
export async function listBibleVersions(id: string): Promise<BibleVersionInfo[]> {
  const { data, error } = await supabase.from("visual_bible_versions").select("version, fingerprint, approved_at").eq("bible_id", id).order("version", { ascending: false }).limit(200);
  if (error) fail(error.message);
  return ((data ?? []) as { version: number; fingerprint: string; approved_at: string }[]).map((v) => ({ version: v.version, fingerprint: v.fingerprint, approvedAt: v.approved_at }));
}

/** One approved version, frozen for a book. Null when it isn't there (deleted, or not yours). */
export async function loadBibleVersion(id: string, version: number): Promise<BibleSnapshot | null> {
  const { data, error } = await supabase.from("visual_bible_versions").select("content").eq("bible_id", id).eq("version", version).maybeSingle();
  if (error) fail(error.message);
  return data ? freezeBible(id, version, cleanBibleContent((data as { content: unknown }).content)) : null;
}

export async function deleteBible(id: string): Promise<void> {
  const { error } = await supabase.from("visual_bibles").delete().eq("id", id);
  if (error) fail(error.message);
}
