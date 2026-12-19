// Text-tool typefaces. The kid-friendly faces come from Google Fonts under
// their real family names ("Fredoka", not a build-hashed next/font name),
// because the family string is stored inside each saved TextData — it has
// to keep resolving in every future build, not just this one.
//
// Loaded on demand by the editor only (ensureKidFonts), then explicitly
// requested via document.fonts.load: Konva draws to a <canvas>, which never
// triggers a web font download on its own.

export interface FontOption {
  label: string;
  value: string;
  /** Google Fonts family for loading; absent for system fonts. */
  google?: string;
  /** Has Greek letters (with every accent). The others fall back to a system face for Greek. */
  greek?: boolean;
  /** What it suits, for the picture-book font picker. */
  use?: "story" | "title";
}

export const FONT_OPTIONS: FontOption[] = [
  { label: "Fredoka", value: '"Fredoka", "Comic Sans MS", cursive', google: "Fredoka:wght@600" },
  { label: "Baloo", value: '"Baloo 2", "Comic Sans MS", cursive', google: "Baloo+2:wght@700" },
  { label: "Chewy", value: '"Chewy", "Comic Sans MS", cursive', google: "Chewy" },
  { label: "Luckiest Guy", value: '"Luckiest Guy", Impact, sans-serif', google: "Luckiest+Guy" },
  { label: "Patrick Hand", value: '"Patrick Hand", "Comic Sans MS", cursive', google: "Patrick+Hand" },
  // Picture-book faces with full Greek (checked: every tonos and dialytika renders).
  { label: "Playpen Sans", value: '"Playpen Sans", "Comic Sans MS", cursive', google: "Playpen+Sans:wght@500;700", greek: true, use: "story" },
  { label: "Comfortaa", value: '"Comfortaa", "Arial Rounded MT Bold", sans-serif', google: "Comfortaa:wght@600;700", greek: true, use: "story" },
  { label: "Didact Gothic", value: '"Didact Gothic", Arial, sans-serif', google: "Didact+Gothic", greek: true, use: "story" },
  { label: "Mynerve", value: '"Mynerve", "Comic Sans MS", cursive', google: "Mynerve", greek: true, use: "story" },
  { label: "Literata", value: '"Literata", Georgia, serif', google: "Literata:wght@500;700", greek: true, use: "story" },
  { label: "Alegreya", value: '"Alegreya", Georgia, serif', google: "Alegreya:wght@500;800", greek: true, use: "story" },
  { label: "M PLUS Rounded", value: '"M PLUS Rounded 1c", "Arial Rounded MT Bold", sans-serif', google: "M+PLUS+Rounded+1c:wght@800", greek: true, use: "title" },
  { label: "Geologica", value: '"Geologica", Arial, sans-serif', google: "Geologica:wght@800", greek: true, use: "title" },
  { label: "Arial", value: "Arial, Helvetica, sans-serif", greek: true },
  { label: "Comic Sans", value: '"Comic Sans MS", "Comic Sans", cursive' },
  { label: "Serif", value: "Georgia, 'Times New Roman', serif", greek: true },
];

/** The fonts for a picture book's words and title. */
export const STORY_FONTS = FONT_OPTIONS.filter((f) => f.use === "story");
export const TITLE_FONTS = FONT_OPTIONS.filter((f) => f.use);

/** The one Google Fonts stylesheet with every face above — the digital PDF export reads the same files from it (utils/digitalPdfCapture.ts). */
export const KID_FONTS_STYLESHEET = `https://fonts.googleapis.com/css2?${FONT_OPTIONS.flatMap((f) => (f.google ? [`family=${f.google}`] : [])).join("&")}&display=swap`;

let loading: Promise<void> | null = null;

/** Letters that make the browser fetch a font's Greek part (with the accents). */
const GREEK_SAMPLE = "Aa ΑαΩω άέήίόύώ ϊΐϋΰ";

/** Adds the Google Fonts stylesheet once and asks the browser to actually fetch each face. Resolves when they're usable (or failed — system fallbacks then apply). */
export function ensureKidFonts(): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  if (loading) return loading;

  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = KID_FONTS_STYLESHEET;
  // The @font-face rules only exist once the stylesheet has loaded; asking
  // document.fonts.load() before that finds nothing to load.
  const sheetReady = new Promise<void>((resolve) => {
    link.onload = () => resolve();
    link.onerror = () => resolve();
  });
  document.head.appendChild(link);

  loading = sheetReady.then(() =>
    // With a sample of Greek too: without one only the Latin part of a font loads, and Greek words are measured
    // in a fallback face (then drawn wider in the real one, once it arrives — lines wrap where they weren't meant to).
    Promise.all(FONT_OPTIONS.filter((f) => f.google).map((f) => document.fonts.load(`32px ${f.value}`, f.greek ? GREEK_SAMPLE : "Aa").catch(() => []))).then(() => undefined)
  );
  return loading;
}
