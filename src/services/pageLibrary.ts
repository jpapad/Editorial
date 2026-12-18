// The ready-made page library (sql/15_page_library.sql): supervisors make
// coloring pages in bulk on /studio/admin while the Google credit lasts, and
// every user can add them to a book from the editor's "Add page" menu.
// This module: the prompt and parser for subject ideas (one text job), and
// the categories offered. Pure — no network.

export const LIBRARY_CATEGORIES = [
  "Animals",
  "Farm",
  "Ocean",
  "Dinosaurs",
  "Vehicles",
  "Space",
  "Seasons",
  "Holidays",
  "Fairy tales",
  "Food",
  "Letters",
  "Numbers",
] as const;

export const LIBRARY_IDEAS_MAX = 40;
const SUBJECT_MAX = 120;

export const LIBRARY_IDEAS_SCHEMA = {
  type: "object",
  properties: { subjects: { type: "array", items: { type: "string" } } },
  required: ["subjects"],
  additionalProperties: false,
};

/** Asks for `count` distinct, drawable subjects in a category, in English (the image models' best language). */
export function buildLibraryIdeasPrompt(category: string, count: number, avoid: string[] = []): string {
  const n = Math.max(1, Math.min(LIBRARY_IDEAS_MAX, Math.round(count)));
  return [
    `List ${n} different subjects for single coloring-book pages for young children (ages 3-8), all in the category "${category.slice(0, 80)}".`,
    "Each subject is one short English phrase describing exactly what to draw, with one clear main subject and maybe a simple setting, e.g. \"a smiling cow next to a red barn\".",
    "Keep them varied (different subjects, poses and settings), friendly, G-rated, and easy to draw with bold outlines. No text, letters or numbers in the picture unless the category is about letters or numbers.",
    avoid.length ? `Do not repeat any of these existing subjects: ${avoid.slice(0, 200).map((s) => s.slice(0, 80)).join("; ")}.` : "",
    `Reply as JSON: {"subjects": [${n} strings]}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The subjects from a model's reply: trimmed, de-duplicated (case-insensitive), bounded. */
export function parseLibraryIdeas(raw: unknown, count: number): string[] {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(o.subjects) ? o.subjects : Array.isArray(raw) ? (raw as unknown[]) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const s = item.trim().replace(/\s+/g, " ").slice(0, SUBJECT_MAX);
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= Math.min(LIBRARY_IDEAS_MAX, Math.max(1, count))) break;
  }
  if (out.length === 0) throw new Error("The AI returned no subjects — try again.");
  return out;
}
