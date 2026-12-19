// Feature switches shared by the browser and the server.

/**
 * Photo to coloring page (AI Studio, /api/photo-to-line-art): temporarily
 * OFF for privacy. A plain constant, not an environment flag, so no setting
 * can turn it back on: the server refuses every request with 403 before it
 * reads the body (no credit, safety check, AI call or storage), and the AI
 * Studio hides the panel. The implementation stays for a later, reviewed
 * restore (private storage, guardian consent, accurate provider notice and
 * access-control tests first).
 */
export const PHOTO_TO_LINE_ART_ENABLED: boolean = false;
