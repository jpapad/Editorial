// Feature flags for Pagewright 2.0 modules (set in .env.local / Vercel; read
// at build time, so the browser and the server agree). Everything a flag
// turns off falls back to how the app worked before the module existed.

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return fallback;
}

export const FEATURES = {
  /**
   * A personalised picture book drawn from a PHOTO of the child. Off by
   * default: the pictures it makes are private (sql/17 `book-private`, signed
   * links), which the owner's editor and exports handle, but shared links,
   * classrooms and collaborators can't show them yet. Describing the child in
   * words works either way. NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO=1 would show it,
   * but the privacy containment (d9ea839) keeps it off regardless: the UI has
   * no photo picker and /api/picture-book-art refuses any `photo` with 403
   * before anything else. Turning it back on is a reviewed code change.
   */
  photoHero: flag(process.env.NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO, false),
  /** The visual style library and gallery (phase 1B). NEXT_PUBLIC_PAGEWRIGHT_STYLE_LIBRARY=0 brings back the plain style buttons. */
  styleLibrary: flag(process.env.NEXT_PUBLIC_PAGEWRIGHT_STYLE_LIBRARY, true),
} as const;

/**
 * Photo to coloring page (AI Studio, /api/photo-to-line-art): temporarily
 * OFF for privacy. A plain constant, not an environment flag, so no setting
 * can turn it back on: the server refuses every request with 403 before it
 * reads the body (no credit, safety check, AI call or storage), and the AI
 * Studio hides the panel. The implementation stays for a later, reviewed
 * restore — see docs/pagewright-2/photo-features-restore-requirements.md.
 */
export const PHOTO_TO_LINE_ART_ENABLED: boolean = false;
