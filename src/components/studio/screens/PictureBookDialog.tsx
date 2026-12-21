"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookOpen, Bookmark, CheckCircle2, Circle, History, Library, Loader2, PenLine, RefreshCw, Search, Sparkles, Trash2, Wand2, X, XCircle } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import Toggle from "@/components/studio/ui/Toggle";
import { cn } from "@/utils/cn";
import { aiErrorText, useLanguage, useT } from "@/lib/i18n";
import { useAiUsage } from "@/lib/aiUsage";
import { checkPicture, editPicture } from "@/lib/lineArt";
import { avoidFor, PAGE_PROBLEMS, type PageProblem } from "@/lib/pageProblems";
import { addMedia } from "@/lib/mediaStore";
import { uploadBookImage } from "@/lib/imageUploader";
import { artFactsOf, calmAreaOf, drawPage, drawSheet, finishPage, glowSources, measureText, paperColorOf, planPictureBook, rewritePage, toJpegDataUrl, type PageArtInput } from "@/lib/pictureBookArt";
import { closeSession, createSession, freshLink, listOpenSessions, saveSession, type SessionSummary } from "@/lib/pictureBookSessions";
import { attemptName, checkBook, COVER, jobKey, type JobState, type PicArt, type SessionState } from "@/utils/pictureBookSession";
import { parseImageMeta, qualityLabel } from "@/lib/imageAsset";
import { FEATURES } from "@/lib/features";
import StyleGallery from "@/components/studio/screens/StyleGallery";
import { presetById, snapshotOf, type StyleOverrides, type StylePreset, type StyleSnapshot } from "@/lib/styleLibrary";
import { ART_STYLES, LAYOUT_LABEL, PAGE_LAYOUTS, PALETTES, SHOT_LABEL, SHOTS, TEXT_PLACE_LABEL, TEXT_PLACES, type PageLayout, type Shot, type TextPlace } from "@/lib/pictureBookStyles";
import { ensureKidFonts, STORY_FONTS, TITLE_FONTS } from "@/components/editor/kidFonts";
import { COVER_SCENE_MAX, coverPageOf, MAX_BUBBLE, MAX_PAGE_TEXT, PICTURE_BOOK_PAGES, REWRITE_ACTIONS, type CastMember, type PictureBookPage, type PictureBookPlan, type RewriteAction } from "@/services/pictureBook";
import { MAX_STORY_INPUT, STORY_LANGUAGES, isStoryLanguage, type StoryLanguage } from "@/services/storyBook";
import { AGE_OPTIONS, FAIRY_TALES, taleRequest, type FairyTale, type StoryAge } from "@/data/fairyTales";
import { artRatio, assemblePictureBook } from "@/utils/pictureBookAssemble";
import { BASE_SIZE } from "@/utils/pictureBookLayout";
import { createBook, saveBook } from "@/utils/storage";
import { assembleEditorialBook, designWithChoices } from "@/utils/editorialBookAssemble";
import { DESIGN_PRESETS, type AgeGroup } from "@/lib/typography";
import { interiorSpace } from "@/utils/pageGeometry";
import { browserMeasure } from "@/components/studio/editor/editorialPreview";
import { makeId } from "@/components/editor/pageTemplates";
import { narrateBook, qrCode } from "@/lib/narration";
import { listSeries, saveSeries, type BookSeries } from "@/lib/bookSeries";
import { listBibles, loadBibleVersion, type VisualBibleRow } from "@/lib/visualBibles";
import { bibleFromCast, describeCharacter, effectiveBible, type BibleOverrides, type BibleSnapshot } from "@/lib/visualBible";
import VisualBibleEditor from "@/components/studio/screens/VisualBibleEditor";
import StoryboardPanel, { storyboardInForce } from "@/components/studio/screens/StoryboardPanel";
import QualityReviewPanel, { type ReviewGate, type ReviewItem } from "@/components/studio/screens/QualityReviewPanel";
import { cleanStoryboard, instructionConflicts, type StoryboardState } from "@/lib/artDirection";
import { chunk } from "@/utils/translateBook";
import { TRANSLATE_BATCH, type TranslateCode } from "@/services/bookTexts";
import { takeStars } from "@/utils/richText";

type Step = "setup" | "writing" | "story" | "cast" | "drafts" | "finishing" | "saving";
type Status = JobState["status"];
interface Job extends JobState {
  problems?: PageProblem[];
}

const TRIMS = [
  { id: "8.5x8.5", label: "Square 8.5 × 8.5 in" },
  { id: "8.25x6", label: "Landscape 8.25 × 6 in" },
  { id: "8.5x11", label: "Portrait 8.5 × 11 in" },
] as const;

/** The editorial themes a picture book can be laid out in (the coloring theme is for coloring books). */
const BOOK_THEMES = DESIGN_PRESETS.filter((p) => p.id !== "coloring-plain");
const DEFAULT_EMPHASIS = "#c2410c";
/** The professional edition's look: the Gold Standard style and the theme with adaptive full-page composition. */
const PRO_STYLE = "premium-watercolor";
const PRO_THEME = "immersive";
const DEFAULT_TITLE_FONT = TITLE_FONTS.find((f) => f.use === "title")?.value ?? STORY_FONTS[0].value;

const REWRITE_LABEL: Record<RewriteAction, string> = { simpler: "Simpler", funnier: "Funnier", rhyme: "In rhyme", shorter: "Shorter", longer: "A little longer", refrain: "Add the refrain", fix: "Fix spelling" };

/** "The End" and the copyright line in the book's own language. */
const BOOK_WORDS: Record<StoryLanguage, { end: string; rights: string; byline: string; listen: string; scan: string }> = {
  el: { end: "Τέλος", rights: "Με την επιφύλαξη παντός δικαιώματος.", byline: "Κείμενο και εικονογράφηση", listen: "Άκου την ιστορία!", scan: "Σκάναρε τον κωδικό με την κάμερα ενός κινητού." },
  en: { end: "The End", rights: "All rights reserved.", byline: "Text and illustrations", listen: "Listen to the story!", scan: "Scan the code with a phone camera." },
  de: { end: "Ende", rights: "Alle Rechte vorbehalten.", byline: "Text und Illustrationen", listen: "Hör dir die Geschichte an!", scan: "Scanne den Code mit der Handykamera." },
  fr: { end: "Fin", rights: "Tous droits réservés.", byline: "Texte et illustrations", listen: "Écoute l'histoire !", scan: "Scanne le code avec l'appareil photo d'un téléphone." },
  es: { end: "Fin", rights: "Todos los derechos reservados.", byline: "Texto e ilustraciones", listen: "¡Escucha el cuento!", scan: "Escanea el código con la cámara de un móvil." },
  it: { end: "Fine", rights: "Tutti i diritti riservati.", byline: "Testo e illustrazioni", listen: "Ascolta la storia!", scan: "Inquadra il codice con la fotocamera del telefono." },
};

/**
 * The picture-book studio: a bookstore-style picture book in full color.
 * AI writes the story (pages, picture directions, a cast); the user edits
 * every word and choice; each character gets a model sheet; the pages are
 * drawn from those sheets (drafts, fast and cheap), redone or changed in
 * words until right; then finished in 4K — or kept as drafts — and laid
 * out with the words placed in each picture's calmest part, title and
 * dedication pages, "The End" and a wrap-around cover.
 */
/** A step's Back / next actions: they stay at the bottom of the studio while its content scrolls. */
const ACTIONS = "sticky -bottom-4 z-10 -mx-4 -mb-4 flex gap-2 border-t border-hairline bg-panel px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6";

export default function PictureBookDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (bookId: string) => void }) {
  const t = useT();
  const { lang } = useLanguage();
  const { usage, refresh } = useAiUsage();
  const [step, setStep] = useState<Step>("setup");
  const [error, setError] = useState<string | null>(null);
  // Setup
  const [source, setSource] = useState<"own" | "library">("own");
  const [idea, setIdea] = useState("");
  const [tale, setTale] = useState<FairyTale | null>(null);
  const [storyLang, setStoryLang] = useState<StoryLanguage>(isStoryLanguage(lang) ? lang : "el");
  const [age, setAge] = useState<StoryAge>("3-5");
  const [pageCount, setPageCount] = useState<number>(12);
  // The professional edition (the default for a new digital book): Premium Watercolor, the Immersive theme (adaptive composition),
  // and a Visual Bible plus an approved storyboard before any picture. Quick creation keeps the earlier defaults.
  const [creation, setCreation] = useState<"pro" | "quick">("pro");
  const [styleId, setStyleId] = useState(PRO_STYLE);
  const [paletteId, setPaletteId] = useState(PALETTES[0].id);
  // The chosen style (a library preset, a classic style or one of the user's own) and this book's own adjustments to it.
  const [stylePreset, setStylePreset] = useState<StylePreset | null>(null);
  const [styleOverrides, setStyleOverrides] = useState<StyleOverrides>({});
  // The style as it was when the story was written — every picture of this book uses it, whatever changes in the library later.
  const [styleSnap, setStyleSnap] = useState<StyleSnapshot | null>(null);
  const [trimId, setTrimId] = useState<string>(TRIMS[0].id);
  const [storyFont, setStoryFont] = useState(STORY_FONTS[0].value);
  const [titleFont, setTitleFont] = useState(DEFAULT_TITLE_FONT);
  const [emphasisColor, setEmphasisColor] = useState(DEFAULT_EMPHASIS);
  // The edition: a digital book (themed, real text, the default) or a print book (bleed, the print rules).
  const [output, setOutput] = useState<"digital" | "print">("digital");
  const [themeId, setThemeId] = useState(PRO_THEME);
  const [frontMatter, setFrontMatter] = useState<"full" | "compact" | "compact-no-title">("full");
  // A new professional book closes on its title and the theme's ornament (quick creation: a small picture, as before).
  const [closingArt, setClosingArt] = useState(false);
  const [author, setAuthor] = useState("");
  // A bilingual book: the story words also in this language, smaller, under them.
  const [lang2, setLang2] = useState<TranslateCode | "">("");
  const [heroOn, setHeroOn] = useState(false);
  const [heroName, setHeroName] = useState("");
  const [heroLook, setHeroLook] = useState("");
  // The book
  const [plan, setPlan] = useState<PictureBookPlan | null>(null);
  const [rewriting, setRewriting] = useState<number | null>(null);
  const [sheets, setSheets] = useState<Record<string, PicArt>>({});
  const [sheetJobs, setSheetJobs] = useState<Record<string, Job>>({});
  const [drafts, setDrafts] = useState<Record<number, PicArt>>({});
  const [draftJobs, setDraftJobs] = useState<Record<number, Job>>({});
  const [finals, setFinals] = useState<Record<number, PicArt>>({});
  const [finalJobs, setFinalJobs] = useState<Record<number, Job>>({});
  // Deliberate redraws per picture: part of each picture's job key, so only a redraw pays again.
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  // The saved session (sql/17): resumable after closing. A local id when sessions aren't set up (job keys still need one).
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionsOn, setSessionsOn] = useState(true);
  const [openSessions, setOpenSessions] = useState<SessionSummary[] | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [changeText, setChangeText] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  // A series: the same characters (and their sheets) and look as earlier books.
  const [seriesList, setSeriesList] = useState<BookSeries[] | null>(null);
  const [series, setSeries] = useState<BookSeries | null>(null);
  const [seriesNote, setSeriesNote] = useState<string | null>(null);
  // Read aloud by a Google voice, opened from a QR code at the back of the book.
  // The Visual Bible (phase 1C, optional): the reusable Bibles, the one chosen for a new book, and the version frozen into this book.
  const [bibleList, setBibleList] = useState<VisualBibleRow[] | null>(null);
  const [bibleChoice, setBibleChoice] = useState("");
  const [bibleSnap, setBibleSnap] = useState<BibleSnapshot | null>(null);
  const [bibleOverrides, setBibleOverrides] = useState<BibleOverrides | null>(null);
  const [bibleEditor, setBibleEditor] = useState<VisualBibleRow | "new" | null>(null);
  const [bibleNote, setBibleNote] = useState<string | null>(null);
  // The art direction (phase 1D): the storyboard being edited and the approved version pictures follow.
  const [storyboard, setStoryboard] = useState<StoryboardState>({ draft: null, approved: null });
  const [storyView, setStoryView] = useState<"pages" | "storyboard">("pages");
  // The quality review (phase 1E.5): an optional view of the drafts step; with an approved storyboard its gate guards "Make the book".
  const [draftView, setDraftView] = useState<"pages" | "review">("pages");
  const [reviewGate, setReviewGate] = useState<ReviewGate | null>(null);
  const onReviewGate = useCallback((g: ReviewGate | null) => setReviewGate((old) => (JSON.stringify(old) === JSON.stringify(g) ? old : g)), []);
  // A change in words that would alter an approved look: shown once, sent on the second press.
  const [editWarn, setEditWarn] = useState<Record<number, string>>({});
  const [narrate, setNarrate] = useState(true);
  const [narrating, setNarrating] = useState<{ done: number; total: number } | null>(null);
  // Saved, but the narration failed: the user can still open it.
  const [madeBookId, setMadeBookId] = useState<string | null>(null);
  const stopRef = useRef(false);
  // Cancels the picture requests in flight (what the server finishes is kept under its key).
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    listSeries().then(setSeriesList, () => setSeriesList(null));
    listBibles().then(setBibleList, () => setBibleList(null));
    listOpenSessions().then(
      (list) => {
        setOpenSessions(list);
        if (list === null) setSessionsOn(false);
      },
      () => setOpenSessions(null)
    );
  }, []);

  function pickSeries(id: string) {
    const found = seriesList?.find((x) => x.id === id) ?? null;
    setSeries(found);
    if (!found) return;
    const l = found.look;
    setStyleId(l.style);
    setPaletteId(l.palette);
    setStylePreset(presetById(l.style) ?? null);
    setStyleOverrides({});
    setTrimId(l.trim);
    setStoryFont(l.storyFont);
    setTitleFont(l.titleFont);
    setEmphasisColor(l.emphasisColor);
    if (isStoryLanguage(l.lang)) setStoryLang(l.lang);
    if (AGE_OPTIONS.some((a) => a.value === l.age)) setAge(l.age as StoryAge);
    setBibleChoice(l.bible?.id ?? "");
  }

  async function keepSeries() {
    if (!plan) return;
    setSeriesNote(null);
    try {
      const saved = await saveSeries(series?.name ?? plan.title, { style: styleId, palette: paletteId, trim: trimId, storyFont, titleFont, emphasisColor, lang: storyLang, age: plan.ageGroup, cast: plan.cast.map((c) => ({ ...c, sheet: sheets[c.id] })), ...(styleSnap ? { styleSnapshot: styleSnap } : {}), ...(bibleSnap ? { bible: { id: bibleSnap.bibleId, version: bibleSnap.version } } : {}) }, series?.id);
      setSeries(saved);
      setSeriesList((list) => [saved, ...(list ?? []).filter((x) => x.id !== saved.id)]);
      setSeriesNote(t("Saved as the series “{name}”. Pick it next time under “Continue a series”.", { name: saved.name }));
    } catch (err) {
      setSeriesNote(err instanceof Error ? t(err.message) : t("Could not save the series."));
    }
  }

  const look = { style: styleId, palette: paletteId, age: plan?.ageGroup ?? age, ...(styleSnap ? { styleSpec: styleSnap } : {}), ...(bibleSnap ? { bible: bibleSnap, ...(bibleOverrides ? { bibleOverrides } : {}) } : {}) };
  const bibleRow = bibleSnap ? bibleList?.find((b) => b.id === bibleSnap.bibleId) : undefined;
  const bibleContent = bibleSnap ? effectiveBible(bibleSnap.content, bibleOverrides) : null;
  // Pictures follow the approved storyboard version; if it was approved with another Bible version the server refuses (approve again) — never dropped silently.
  const directed = bibleSnap ? storyboard.approved : null;
  const directedNow = storyboardInForce(storyboard, bibleSnap);
  /** The professional edition's next step before any page is drawn: the Visual Bible, then the approved storyboard. */
  const proNext: "bible" | "storyboard" | null = creation === "pro" && output === "digital" ? (!bibleSnap ? "bible" : !directedNow ? "storyboard" : null) : null;
  /** The look of one picture: the story pages carry the storyboard version, the cover never does. */
  const lookFor = (i: number) => (directed && i !== COVER ? { ...look, direction: { sessionId: directed.sessionId, version: directed.version } } : look);
  const chosenBible = bibleChoice ? bibleList?.find((b) => b.id === bibleChoice) : undefined;
  /** Applying a newer approved version is a deliberate act: pictures already drawn keep the version they were drawn with (meta.bible). */
  async function applyBibleVersion(id: string, version: number) {
    setBibleNote(null);
    try {
      const snap = await loadBibleVersion(id, version);
      if (!snap) return setBibleNote(t("That Visual Bible version couldn't be found."));
      setBibleSnap(snap);
      setBibleNote(t("Visual Bible version {n} applied. Pictures drawn from now on use it; the ones already drawn keep theirs.", { n: version }));
    } catch (err) {
      setBibleNote(err instanceof Error ? t(err.message) : t("Could not load the Visual Bible."));
    }
  }
  /** The style to freeze into a new book: a series' own frozen style when continuing it unchanged, else the chosen one with this book's adjustments. */
  const freezeStyle = (): StyleSnapshot | null => {
    if (series?.look.styleSnapshot && series.look.style === styleId) return series.look.styleSnapshot;
    const chosen = stylePreset?.id === styleId ? stylePreset : presetById(styleId);
    return chosen ? snapshotOf(chosen, { paletteId, overrides: styleOverrides }) : null;
  };
  const creditsLeft = usage && usage.limit !== null ? Math.max(0, usage.limit - usage.used) + (usage.extra ?? 0) : null;

  // ---- the session: everything needed to resume (never the photo)
  const sessionStep = step === "cast" ? "cast" : step === "drafts" || step === "finishing" || step === "saving" ? "drafts" : "story";
  const jobsOf = (): Record<string, JobState> => {
    const out: Record<string, JobState> = {};
    const put = (prefix: string, jobs: Record<string | number, Job>) => {
      for (const [k, j] of Object.entries(jobs)) out[`${prefix}:${k}`] = { status: j.status, ...(j.error ? { error: j.error } : {}), ...(j.outcome ? { outcome: j.outcome } : {}), ...(j.authorize ? { authorize: true } : {}) };
    };
    put("sheet", sheetJobs);
    put("draft", draftJobs);
    put("final", finalJobs);
    return out;
  };
  const snapshot = (): SessionState => ({
    v: 1,
    step: sessionStep,
    setup: { source, idea, taleId: tale?.id ?? null, storyLang, age, pageCount, styleId, paletteId, trimId, storyFont, titleFont, emphasisColor, author, lang2, heroOn, heroName, heroLook, seriesId: series?.id ?? null, narrate, output, creation, themeId, frontMatter, closingArt, styleSnapshot: styleSnap, styleOverrides, bible: bibleSnap, bibleOverrides },
    plan,
    sheets,
    drafts,
    finals,
    jobs: jobsOf(),
    attempts,
    storyboard,
  });
  const latest = useRef<() => SessionState>(snapshot);
  latest.current = snapshot;
  const saveKey = JSON.stringify([sessionId, sessionStep, plan, Object.keys(sheets), Object.values(sheets).map((a) => a.src), Object.values(drafts).map((a) => a.src), Object.values(finals).map((a) => a.src), attempts, narrate, author, lang2, storyboard]);

  useEffect(() => {
    if (!sessionId || !sessionsOn || !plan || sessionId.startsWith("local-")) return;
    const timer = setTimeout(() => {
      saveSession(sessionId, latest.current(), plan.title).then(
        () => setSaveNote(null),
        (err: Error) => setSaveNote(t("Progress couldn't be saved: {msg}", { msg: err.message }))
      );
    }, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saveKey is the state that matters; latest.current reads the rest
  }, [saveKey]);

  async function startSession(title: string, state: SessionState) {
    const id = sessionsOn ? await createSession(state, title) : null;
    if (!id) setSessionsOn(false);
    setSessionId(id ?? `local-${crypto.randomUUID().replace(/-/g, "")}`);
  }

  async function resume(found: SessionSummary) {
    const st = found.state;
    const su = st.setup;
    setSource(su.source);
    setIdea(su.idea);
    setTale(FAIRY_TALES.find((f) => f.id === su.taleId) ?? null);
    if (isStoryLanguage(su.storyLang)) setStoryLang(su.storyLang);
    if (AGE_OPTIONS.some((a) => a.value === su.age)) setAge(su.age as StoryAge);
    setPageCount(su.pageCount);
    setStyleId(su.styleId);
    if (su.paletteId) setPaletteId(su.paletteId);
    setStylePreset(presetById(su.styleId) ?? null);
    setStyleOverrides(su.styleOverrides);
    // The book keeps the style it began with, even if the library or the user's style changed since.
    setStyleSnap(su.styleSnapshot);
    // …and the Visual Bible version it was given, never a newer one by itself.
    setBibleSnap(su.bible);
    setBibleOverrides(su.bibleOverrides);
    setBibleChoice(su.bible?.bibleId ?? "");
    setTrimId(su.trimId);
    if (su.storyFont) setStoryFont(su.storyFont);
    if (su.titleFont) setTitleFont(su.titleFont);
    setEmphasisColor(su.emphasisColor);
    setOutput(su.output === "print" ? "print" : "digital");
    // A book started before the professional edition existed carries on as it was made.
    setCreation(su.creation === "pro" ? "pro" : "quick");
    if (su.themeId && BOOK_THEMES.some((x) => x.id === su.themeId)) setThemeId(su.themeId);
    setFrontMatter(su.frontMatter ?? "full");
    setClosingArt(su.closingArt !== false);
    setAuthor(su.author);
    setLang2(su.lang2 as TranslateCode | "");
    setHeroOn(su.heroOn);
    setHeroName(su.heroName);
    setHeroLook(su.heroLook);
    setSeries(seriesList?.find((x) => x.id === su.seriesId) ?? null);
    setNarrate(su.narrate);
    setPlan(st.plan);
    // Private sheets (drawn from a photo) open through links that expire: fresh ones.
    setSheets(Object.fromEntries(await Promise.all(Object.entries(st.sheets).map(async ([k, v]) => [k, await freshLink(v)] as const))));
    // Drafts and finals drawn from a private sheet are private too: fresh links for them as well.
    const fresh = async (map: Record<number, PicArt>) => Object.fromEntries(await Promise.all(Object.entries(map).map(async ([k, v]) => [k, await freshLink(v)] as const))) as Record<number, PicArt>;
    setDrafts(await fresh(st.drafts));
    setFinals(await fresh(st.finals));
    const jobsFor = (prefix: string) => Object.fromEntries(Object.entries(st.jobs).filter(([k]) => k.startsWith(`${prefix}:`)).map(([k, v]) => [k.slice(prefix.length + 1), v]));
    setSheetJobs(jobsFor("sheet"));
    setDraftJobs(jobsFor("draft"));
    setFinalJobs(jobsFor("final"));
    setAttempts(st.attempts);
    // The storyboard as it was left, and the approved version the book was following (never a newer one by itself).
    setStoryboard(st.storyboard ?? { draft: null, approved: null });
    setSessionId(found.id);
    setStep(st.plan ? st.step : "setup");
  }

  async function discard(found: SessionSummary) {
    await closeSession(found.id, "cancelled");
    setOpenSessions((list) => list?.filter((x) => x.id !== found.id) ?? null);
  }

  /**
   * A picture's key suffix: with a Visual Bible its version (1C), with an
   * approved storyboard its version too (1D, story pages only) — so applying
   * a newer one never collides with a picture drawn under the old one.
   */
  function suffixFor(kind: "sheet" | "page" | "final" | "edit", target: string | number, sub?: string): string | undefined {
    if (bibleSnap && kind !== "edit") sub = sub ? `${sub}-b${bibleSnap.version}` : `b${bibleSnap.version}`;
    if (directed && (kind === "page" || kind === "final") && target !== COVER) sub = sub ? `${sub}-a${directed.version}` : `a${directed.version}`;
    return sub;
  }
  /** The attempts counter of a picture, under the same name its key uses. */
  const attemptsOf = (kind: "sheet" | "page" | "final" | "edit", target: string | number) => {
    const sub = suffixFor(kind, target);
    return attempts[attemptName(kind, sub ? `${target}-${sub}` : target)] ?? 0;
  };

  /** The job key of a picture; `redraw` bumps its attempt (a deliberate new picture, paid again). */
  function keyFor(kind: "sheet" | "page" | "final" | "edit", target: string | number, redraw = false, sub?: string): string | undefined {
    if (!sessionId) return undefined;
    sub = suffixFor(kind, target, sub);
    const name = attemptName(kind, sub ? `${target}-${sub}` : target);
    const n = (attempts[name] ?? 0) + (redraw ? 1 : 0);
    if (redraw) setAttempts((a) => ({ ...a, [name]: n }));
    return jobKey(sessionId, kind, sub ? `${typeof target === "number" ? (target === COVER ? "cover" : `p${target}`) : target}-${sub}` : target, n);
  }
  const aborted = (err: unknown) => (err as { name?: string }).name === "AbortError" || abortRef.current?.signal.aborted === true;

  // ---- writing
  async function write() {
    setError(null);
    setStep("writing");
    try {
      const request = source === "library" && tale ? taleRequest(tale, age, pageCount) : idea.trim();
      const hero = heroOn && heroName.trim() ? { name: heroName.trim(), look: heroLook.trim() || undefined } : undefined;
      // A chosen Visual Bible is frozen into the book now (its latest approved version, or the book's own when resuming).
      const chosenRow = bibleChoice ? bibleList?.find((b) => b.id === bibleChoice) : undefined;
      const frozenBible = bibleSnap && bibleSnap.bibleId === bibleChoice ? bibleSnap : chosenRow && chosenRow.latestVersion > 0 ? await loadBibleVersion(chosenRow.id, chosenRow.latestVersion) : null;
      const kept = series?.look.cast ?? [];
      // The Bible's characters go to the planner with their stable ids, like a series' cast (never matched by name or position).
      const fromBible = (frozenBible?.content.characters ?? []).filter((c) => !kept.some((k) => k.id === c.id)).map((c) => ({ id: c.id, name: c.name, look: describeCharacter(c) }));
      const known = [...kept.map(({ id, name, look }) => ({ id, name, look })), ...fromBible].slice(0, 5);
      const result = await planPictureBook({ idea: request, lang: storyLang, pages: pageCount, age, hero, cast: known }, t);
      // The series' characters keep their exact look and their model sheets (no credits spent on them again); the Bible's keep the Bible's look.
      const cast = result.cast.map((c) => {
        const old = known.find((k) => k.id === c.id);
        return old ? { ...c, look: old.look } : c;
      });
      const keptSheets: Record<string, PicArt> = Object.fromEntries(await Promise.all(kept.flatMap((k) => (k.sheet && cast.some((c) => c.id === k.id) ? [freshLink(k.sheet).then((a) => [k.id, a] as const)] : []))));
      const nextPlan = { ...result, cast };
      const frozen = freezeStyle();
      setStyleSnap(frozen);
      setBibleSnap(frozenBible);
      setPlan(nextPlan);
      setSheets(keptSheets);
      setDrafts({});
      setFinals({});
      setSheetJobs({});
      setDraftJobs({});
      setFinalJobs({});
      setAttempts({});
      setStoryboard({ draft: null, approved: null });
      setStoryView("pages");
      setStep("story");
      const base = latest.current();
      await startSession(nextPlan.title, { ...base, setup: { ...base.setup, styleSnapshot: frozen, bible: frozenBible, bibleOverrides: frozenBible ? bibleOverrides : null }, plan: nextPlan, sheets: keptSheets, drafts: {}, finals: {}, jobs: {}, attempts: {}, step: "story", storyboard: { draft: null, approved: null } });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Writing the story failed"));
      setStep("setup");
    }
  }

  const setPage = (i: number, patch: Partial<PictureBookPage>) => setPlan((p) => p && { ...p, pages: p.pages.map((pg, j) => (j === i ? { ...pg, ...patch } : pg)) });
  const setMember = (id: string, patch: Partial<CastMember>) => setPlan((p) => p && { ...p, cast: p.cast.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  /** Pages can be reordered only while no story page has a picture (pictures are kept by page). */
  const canMove = Object.keys(drafts).every((k) => Number(k) === COVER) && Object.keys(finals).every((k) => Number(k) === COVER);
  function movePage(from: number, to: number) {
    const swap = <T,>(list: T[]) => list.map((x, k) => (k === from ? list[to] : k === to ? list[from] : x));
    setPlan((p) => p && { ...p, pages: swap(p.pages) });
    // The two scenes move with their pages and become drafts again (their place in the story changed).
    setStoryboard((st) => (st.draft ? { ...st, draft: cleanStoryboard({ ...st.draft, scenes: swap(st.draft.scenes).map((sc, k) => (k === from || k === to ? { ...sc, status: "draft" } : sc)) }) } : st));
  }

  async function rewrite(i: number, action: RewriteAction) {
    if (!plan) return;
    setRewriting(i);
    setError(null);
    try {
      const text = await rewritePage({ text: plan.pages[i].text, action, lang: storyLang, age: plan.ageGroup, context: plan.title }, t);
      setPage(i, { text });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The rewrite failed"));
    } finally {
      setRewriting(null);
    }
  }

  // ---- pictures
  // With a Visual Bible the page number goes along (approved changes and exceptions are by page); without one the request is as before.
  const pageArt = (page: PictureBookPage, avoid?: string[], i?: number): PageArtInput => ({ scene: page.scene, shot: page.shot, layout: page.layout, textPlace: page.textPlace, cast: page.cast.flatMap((id) => plan?.cast.filter((c) => c.id === id) ?? []), avoid, ...(i === COVER ? { cover: true } : {}), ...(bibleSnap && i !== undefined ? { pageNumber: i === COVER ? 0 : i + 1 } : {}) });
  const coverPage = (): PictureBookPage => coverPageOf({ title: plan?.title ?? "", cast: plan?.cast ?? [], coverScene: plan?.coverScene });
  const pageOf = (i: number) => (i === COVER ? coverPage() : plan!.pages[i]);

  async function run(work: () => Promise<void>) {
    stopRef.current = false;
    abortRef.current = new AbortController();
    setBusy(true);
    setError(null);
    try {
      await work();
    } finally {
      setBusy(false);
      refresh();
    }
  }

  function stop() {
    stopRef.current = true;
    abortRef.current?.abort();
  }

  /**
   * A cancelled picture goes back to the queue (not "failed"): drawing it again reuses its key, so it's never paid twice.
   * A failure keeps whether the provider may have done (and billed) it (phase 1E.1); an unknown outcome
   * needs the user's explicit "draw again", and a picture waiting for a free slot is only queued.
   */
  const failedOrQueued = (err: unknown): Job => {
    if (aborted(err)) return { status: "queued" };
    const e = err as { userBusy?: boolean; authorize?: boolean; failure?: { outcome?: Job["outcome"] } };
    const message = err instanceof Error ? err.message : t("Generation failed");
    if (e.userBusy) return { status: "queued", error: message };
    const outcome = e.authorize ? "unknown" : e.failure?.outcome;
    return { status: "failed", error: message, ...(outcome ? { outcome } : {}), ...(e.authorize ? { authorize: true } : {}) };
  };

  async function makeSheet(member: CastMember, redraw = false, retryAuthorized = false) {
    setSheetJobs((j) => ({ ...j, [member.id]: { status: "running" } }));
    try {
      // Photos of children are turned off (privacy, d9ea839): every sheet is drawn from words.
      const art = await drawSheet(member, look, t, { jobKey: keyFor("sheet", member.id, redraw), signal: abortRef.current?.signal, retryAuthorized });
      setSheets((s) => ({ ...s, [member.id]: art }));
      setSheetJobs((j) => ({ ...j, [member.id]: { status: "done" } }));
      return art;
    } catch (err) {
      setSheetJobs((j) => ({ ...j, [member.id]: failedOrQueued(err) }));
      return null;
    }
  }

  async function drawAllSheets() {
    if (!plan) return;
    setStep("cast");
    await run(async () => {
      for (const member of plan.cast) {
        if (stopRef.current) break;
        if (!sheets[member.id]) await makeSheet(member);
      }
    });
  }

  async function makeDraft(i: number, avoid?: string[], redraw = false, retryAuthorized = false) {
    const page = pageOf(i);
    setDraftJobs((j) => ({ ...j, [i]: { status: "running" } }));
    try {
      const art = await drawPage(pageArt(page, avoid, i), sheets, lookFor(i), artRatio(trimId, page.layout), t, { jobKey: keyFor("page", i, redraw), signal: abortRef.current?.signal, retryAuthorized });
      setDrafts((d) => ({ ...d, [i]: art }));
      setFinals((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== i)));
      setFinalJobs((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== i)));
      setDraftJobs((j) => ({ ...j, [i]: { status: "done" } }));
      // A private picture (drawn from a child's photo) never goes into the shared media library.
      if (!art.asset?.private) void addMedia(art.src, { name: `${plan?.title ?? ""} ${i === COVER ? "cover" : i + 1}`, source: "ai", width: art.width, height: art.height });
    } catch (err) {
      setDraftJobs((j) => ({ ...j, [i]: failedOrQueued(err) }));
    }
  }

  async function drawAllDrafts() {
    if (!plan) return;
    setStep("drafts");
    await run(async () => {
      for (const i of [COVER, ...plan.pages.map((_, k) => k)]) {
        if (stopRef.current) break;
        if (!drafts[i]) await makeDraft(i);
      }
    });
  }

  async function check(i: number) {
    const art = drafts[i];
    if (!art) return;
    setDraftJobs((j) => ({ ...j, [i]: { status: "running" } }));
    const problems = await checkPicture(art.src, { style: "color", subject: pageOf(i).scene, age: look.age });
    setDraftJobs((j) => ({ ...j, [i]: { status: "done", problems: problems ?? [], error: problems === null ? t("The check couldn't run.") : undefined } }));
  }

  async function change(i: number) {
    const art = drafts[i];
    const instruction = changeText[i]?.trim();
    if (!art || !instruction) return;
    // A change that would alter an approved look is pointed out first; pressing again sends it (the user's explicit choice).
    if (bibleContent && !editWarn[i]) {
      const found = instructionConflicts(instruction, bibleContent, [...pageOf(i).cast, ...bibleContent.props.map((p) => p.id)]);
      if (found.length) {
        setEditWarn((w) => ({ ...w, [i]: t("This changes the approved look of {name} ({found}). Press again to change it anyway.", { name: found[0].name, found: found.map((f) => f.found).join(", ") }) }));
        return;
      }
    }
    setEditWarn((w) => Object.fromEntries(Object.entries(w).filter(([k]) => Number(k) !== i)));
    setDraftJobs((j) => ({ ...j, [i]: { status: "running" } }));
    // Each change is its own job: a retry after a dropped connection reuses the key (no second
    // picture, no second credit); a change that got an answer moves the counter on.
    const editName = attemptName("edit", i);
    const key = keyFor("edit", i);
    const bump = () => setAttempts((a) => ({ ...a, [editName]: (a[editName] ?? 0) + 1 }));
    try {
      let out: Awaited<ReturnType<typeof editPicture>> | null = null;
      for (let tries = 0; !out; tries++) {
        try {
          out = await editPicture(art.src, instruction, t, {
            style: "color",
            jobKey: key,
            imageAsset: art.asset?.id,
            signal: abortRef.current?.signal,
            // With a Visual Bible the approved identities are kept through the change (checked by the server).
            ...(bibleSnap ? { guard: { bible: bibleSnap, bibleOverrides, pageNumber: i === COVER ? 0 : i + 1, scene: pageOf(i).scene, cast: pageOf(i).cast } } : {}),
          });
        } catch (err) {
          const status = (err as { status?: number }).status;
          if (aborted(err) || !key || tries >= 2 || !(status === undefined || status === 409)) throw err;
          await new Promise((resolve) => setTimeout(resolve, tries ? 5_000 : 1_500));
        }
      }
      bump();
      // Stored by the server (a reference with its metadata) — or, without a job key, uploaded here so a resumed session keeps it.
      const stored: PicArt = out.asset
        ? { src: out.src, ...out.size, asset: out.asset, ...(parseImageMeta(out.meta) ? { meta: parseImageMeta(out.meta)! } : {}) }
        : { src: (await uploadBookImage(out.src).catch(() => null)) ?? out.src, ...out.size };
      setDrafts((d) => ({ ...d, [i]: stored }));
      setFinals((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== i)));
      // The final is painted over this draft: a changed draft is a new final (new key).
      keyFor("page", i, true);
      setChangeText((c) => ({ ...c, [i]: "" }));
      setDraftJobs((j) => ({ ...j, [i]: { status: "done" } }));
    } catch (err) {
      if ((err as { status?: number }).status !== undefined) bump();
      setDraftJobs((j) => ({ ...j, [i]: failedOrQueued(err) }));
    }
    refresh();
  }

  /** One page repainted in high quality over its draft (the draft stays in the book when it can't be finished). */
  async function finishOne(i: number, retryAuthorized = false) {
    const draft = drafts[i];
    if (!draft || finals[i]) return;
    const page = pageOf(i);
    setFinalJobs((j) => ({ ...j, [i]: { status: "running" } }));
    try {
      // Keyed to the draft it repaints: the same draft is finished (and paid for) once.
      // The draft's attempt under its own key name (with a Bible or a storyboard the name carries their versions).
      const art = await finishPage(pageArt(page, undefined, i), draft, sheets, lookFor(i), artRatio(trimId, page.layout), t, { jobKey: keyFor("final", i, false, `d${attemptsOf("page", i)}`), signal: abortRef.current?.signal, retryAuthorized });
      setFinals((f) => ({ ...f, [i]: art }));
      setFinalJobs((j) => ({ ...j, [i]: { status: "done" } }));
    } catch (err) {
      setFinalJobs((j) => ({ ...j, [i]: failedOrQueued(err) }));
    }
  }

  async function finishAll() {
    if (!plan) return;
    setStep("finishing");
    await run(async () => {
      for (const i of [COVER, ...plan.pages.map((_, k) => k)]) {
        if (stopRef.current) break;
        // A page whose last attempt has an unknown outcome is skipped here: only its own "draw again" button asks for it.
        if (finalJobs[i]?.authorize) continue;
        await finishOne(i);
      }
    });
  }

  // ---- the book
  async function build() {
    if (!plan) return;
    // The whole approved plan, or nothing: a page without its picture is never silently left out.
    if (!checkBook(plan, drafts, finals).ok) return;
    const coverArt = finals[COVER] ?? drafts[COVER];
    const pages = plan.pages.map((p, i) => ({ page: p, art: finals[i] ?? drafts[i] }));
    setStep("saving");
    setError(null);
    setMadeBookId(null);
    setNarrating(null);
    try {
      await ensureKidFonts();
      // Pictures go to storage (a 4K picture is too big to keep inside the book); embedded if storage isn't there.
      // A 4K painting as PNG can pass the bucket's 10 MB limit: sent as a high-quality JPEG then.
      const stored = async (art: PicArt): Promise<PicArt> => {
        if (!art.src.startsWith("data:")) return art; // already in storage (the server put it there)
        const src = art.src.length > 9_000_000 ? await toJpegDataUrl(art.src, 8192, 0.93) : art.src;
        return { ...art, src: (await uploadBookImage(src).catch(() => null)) ?? src };
      };
      const translated = lang2 && lang2 !== storyLang ? await translateAll(pages.map(({ page }) => takeStars(page.text).text), lang2) : null;
      const laid: Parameters<typeof assemblePictureBook>[0]["pages"] = [];
      for (const [i, { page, art }] of pages.entries()) laid.push({ text: page.text, layout: page.layout, art: await stored(art), area: await calmAreaOf(art.src, page.textPlace), second: translated?.[i], bubble: page.bubble?.text });
      const coverStored = await stored(coverArt);
      const words = BOOK_WORDS[storyLang];
      const by = author.trim();
      const input: Parameters<typeof assemblePictureBook>[0] = {
        trimSizeId: trimId,
        heroName: heroOn ? heroName : undefined,
        secondLang: translated ? lang2 : undefined,
        pages: laid,
        front: { title: plan.title, author: by, dedication: plan.dedication, copyright: `${by ? `${words.byline}: ${by}\n` : ""}© ${new Date().getFullYear()} ${by}\n${words.rights}`, theEnd: words.end, titleArt: coverStored },
        cover: { art: coverStored, area: await calmAreaOf(coverArt.src, "top"), backArt: laid[laid.length - 1]?.art, paper: await paperColorOf(coverArt.src), blurb: plan.blurb },
        typo: { font: storyFont, titleFont, ink: "#2b2118", emphasisColor, baseSize: BASE_SIZE[plan.ageGroup], lang: storyLang, measure: measureText, glow: glowSources() },
      };
      // Print: the print layout (bleed, saddle-stitch rules), as before. It also gives every book its wrap-around cover.
      const printed = assemblePictureBook(input);
      const { cover } = printed;
      // Digital (the default): the whole book in its editorial theme, each page's layout chosen automatically.
      const digital = output === "digital";
      const design = digital ? designWithChoices(themeId, plan.ageGroup as AgeGroup, { storyFont, titleFont, emphasisColor }, { storyFont: STORY_FONTS[0].value, titleFont: DEFAULT_TITLE_FONT, emphasisColor: DEFAULT_EMPHASIS }) : null;
      const editorial = async (listen?: { qr: string; heading: string; hint: string }) => {
        const facts = async (src: string) => (await artFactsOf(src)) ?? undefined;
        return assembleEditorialBook({
          space: interiorSpace(trimId, false),
          design: design!,
          age: plan.ageGroup as AgeGroup,
          measure: browserMeasure,
          newId: (k) => makeId(k),
          translate: (x) => t(x),
          lang: storyLang,
          title: plan.title,
          author: by,
          dedication: plan.dedication,
          // Only what the person gave: the year and their own name — no legal wording or credits written for them.
          copyright: by ? `© ${new Date().getFullYear()} ${by}` : "",
          theEnd: words.end,
          frontMatter,
          ...(closingArt ? { closingArt: coverStored } : {}),
          heroName: input.heroName,
          cover: { art: coverStored, facts: await facts(coverStored.src) },
          pages: await Promise.all(pages.map(async ({ page }, i) => ({ text: page.text, layout: page.layout, textPlace: page.textPlace, art: laid[i].art, facts: await facts(laid[i].art.src), bubble: page.bubble?.text, second: translated?.[i] }))),
          glow: input.typo.glow,
          ...(listen ? { listen } : {}),
        }).pages;
      };
      const bookPages = digital ? await editorial() : printed.pages;
      const book = await createBook(plan.title, bookPages, trimId);
      const edition = digital ? { bleed: false, design } : { bleed: true };
      await saveBook({ ...book, ...edition, paper: "white", cover });
      if (narrate) {
        try {
          setNarrating({ done: 0, total: 1 });
          const link = await narrateBook({ bookId: book.id, title: plan.title, lang: storyLang, pages: bookPages }, t, (done, total) => setNarrating({ done, total }));
          const listen = { qr: await qrCode(link), heading: words.listen, hint: `${words.scan}\n${link.replace(/^https?:\/\//, "")}` };
          const listened = assemblePictureBook({ ...input, listen });
          await saveBook({ ...book, ...edition, pages: digital ? await editorial(listen) : listened.pages, paper: "white", cover: listened.cover });
        } catch (err) {
          setNarrating(null);
          if (sessionId && !sessionId.startsWith("local-")) await closeSession(sessionId, "done");
          setMadeBookId(book.id);
          setStep("drafts");
          setError(`${t("The book is saved, but the narration couldn't be made:")} ${err instanceof Error ? err.message : ""}`);
          return;
        }
      }
      if (sessionId && !sessionId.startsWith("local-")) await closeSession(sessionId, "done");
      onCreated(book.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save this book."));
      setStep("drafts");
    }
  }

  /** The story words in the second language (/api/translate-texts), in order. */
  async function translateAll(texts: string[], target: TranslateCode): Promise<string[]> {
    const out: string[] = [];
    for (const batch of chunk(texts, TRANSLATE_BATCH)) {
      const response = await fetch("/api/translate-texts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texts: batch, target }) });
      const body = (await response.json().catch(() => null)) as { translations?: string[]; error?: string } | null;
      if (!response.ok || !body?.translations) throw new Error(aiErrorText(t, response.status, body?.error ?? t("Translation failed")));
      out.push(...batch.map((source, i) => body.translations![i] ?? source));
    }
    return out;
  }


  const input = "rounded-row-sm border border-hairline bg-panel px-3 py-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";
  const select = cn(input, "h-9 py-0");
  const pageNumbers = plan ? [COVER, ...plan.pages.map((_, i) => i)] : [];
  const drawnCount = pageNumbers.filter((i) => drafts[i]).length;
  const bookCheck = plan ? checkBook(plan, drafts, finals) : { ok: false, missing: [], draftsOnly: [] };
  const label = (i: number) => (i === COVER ? t("Cover") : t("Page {n}", { n: i + 1 }));
  const reviewItems: ReviewItem[] = useMemo(
    () =>
      plan
        ? [COVER, ...plan.pages.map((_, i) => i)].map((i) => {
            const page = i === COVER ? { scene: "", cast: plan.cast.map((c) => c.id), layout: "full" as PageLayout, textPlace: "top" as TextPlace } : plan.pages[i];
            return { index: i, label: i === COVER ? t("Cover") : t("Page {n}", { n: i + 1 }), page: i === COVER ? 0 : i + 1, cover: i === COVER, draft: drafts[i], final: finals[i], layout: page.layout, textPlace: page.textPlace, ratio: artRatio(trimId, page.layout), scene: page.scene, cast: [...page.cast] };
          })
        : [],
    [plan, drafts, finals, trimId, t],
  );
  // Only the professional workflow (an approved storyboard) is gated; a legacy book never is.
  const reviewBlocks = Boolean(directed && reviewGate?.block);
  // The professional edition: the paid high-quality finals come after every draft has been looked at and approved by a person
  // (the quality review); pixel checks alone never make a picture final.
  const proReviewFirst = creation === "pro" && Boolean(directed) && Boolean(reviewGate?.block || reviewGate?.warn);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 sm:p-6" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="picture-book-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && !busy && onClose()} className="flex max-h-[calc(100dvh-1rem)] w-[860px] max-w-full flex-col gap-4 overflow-y-auto overscroll-contain rounded-[20px] bg-panel p-4 shadow-toolbar sm:max-h-[90vh] sm:rounded-[24px] sm:p-6">
        {/* The title and Close stay in view however far the studio scrolls. */}
        <div className="sticky -top-4 z-20 -mx-4 -mt-4 flex items-center justify-between gap-3 bg-panel px-4 pb-1 pt-4 sm:-top-6 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6">
          <p id="picture-book-title" className="flex items-center gap-2 text-modal-title font-bold tracking-[-0.02em] text-ink">
            <BookOpen size={20} className="text-spark" aria-hidden />
            {t("Picture book studio")}
          </p>
          {!busy && (
            <button type="button" aria-label={t("Close")} onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent">
              <X size={17} />
            </button>
          )}
        </div>
        <ol className="flex flex-wrap gap-1.5 text-helper" aria-label={t("Steps")}>
          {[t("Idea & look"), t("Story"), t("Characters"), t("Pictures"), t("Book")].map((s, k) => {
            const at = { setup: 0, writing: 0, story: 1, cast: 2, drafts: 3, finishing: 4, saving: 4 }[step];
            return (
              <li key={s} className={cn("rounded-pill px-2.5 py-0.5", k === at ? "bg-accent-tint font-semibold text-accent" : k < at ? "text-ink-secondary" : "text-ink-muted")}>
                {k + 1}. {s}
              </li>
            );
          })}
        </ol>

        {plan && step !== "setup" && step !== "writing" && (saveNote || !sessionsOn) && (
          <p className="text-helper text-ink-muted" role="status">
            {saveNote ?? t("Progress isn't saved between visits yet (run sql/17_picture_book_sessions.sql).")}
          </p>
        )}
        {plan && bibleSnap && step !== "setup" && step !== "writing" && (
          <div className="flex flex-wrap items-center gap-2 text-helper text-ink-secondary" role="status" data-testid="bible-status">
            <span className="rounded-pill bg-accent-tint px-2.5 py-0.5 font-semibold text-accent">{t("Visual Bible: {name} · version {n}", { name: bibleSnap.content.name, n: bibleSnap.version })}</span>
            {bibleRow && bibleRow.latestVersion > bibleSnap.version && (
              <>
                <span>{t("Version {n} is available.", { n: bibleRow.latestVersion })}</span>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void applyBibleVersion(bibleRow.id, bibleRow.latestVersion)}>
                  {t("Apply version {n}", { n: bibleRow.latestVersion })}
                </Button>
              </>
            )}
            {storyboard.approved && (
              <span className={cn("rounded-pill px-2.5 py-0.5", directedNow ? "bg-inset text-ink-secondary" : "bg-inset text-warning")} data-testid="direction-status">
                {directedNow ? t("Storyboard: version {n}", { n: storyboard.approved.version }) : t("The storyboard was approved with another Visual Bible version — approve it again before drawing")}
              </span>
            )}
            {bibleNote && <span>{bibleNote}</span>}
          </div>
        )}
        {bibleEditor && (
          <VisualBibleEditor
            row={bibleEditor === "new" ? null : bibleEditor}
            seriesId={series?.id ?? null}
            look={{ style: look.style, palette: look.palette, age: look.age, ...(styleSnap ? { spec: styleSnap } : {}) }}
            pictures={(plan?.cast ?? []).flatMap((c) => (sheets[c.id]?.asset ? [{ asset: sheets[c.id].asset!.id, label: t("{name} — model sheet", { name: c.name }), src: sheets[c.id].src }] : []))}
            onClose={() => setBibleEditor(null)}
            onSaved={(row) => setBibleList((list) => [row, ...(list ?? []).filter((b) => b.id !== row.id)])}
            seed={plan ? bibleFromCast(plan.title, plan.cast, Object.fromEntries(plan.cast.map((c) => [c.id, { asset: sheets[c.id]?.asset?.id }])), (who) => t("{name} — model sheet", { name: who })) : undefined}
            onApproved={(row, snapshot) => {
              setBibleChoice(row.id);
              // In a book being made, the approved version applies at once: the pictures from now on follow it.
              if (plan) setBibleSnap(snapshot);
            }}
          />
        )}
        {(step === "setup" || step === "writing") && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if ((source === "library" ? tale : idea.trim()) && step === "setup" && (!heroOn || heroName.trim())) void write();
            }}
          >
            {openSessions && openSessions.length > 0 && step === "setup" && (
              <section aria-label={t("Unfinished books")} className="flex flex-col gap-1.5 rounded-row-sm border border-accent/40 bg-accent-tint/40 p-3">
                <p className="flex items-center gap-1.5 text-body font-semibold text-ink">
                  <History size={15} aria-hidden /> {t("Continue where you left off")}
                </p>
                <ul className="flex flex-col gap-1">
                  {openSessions.map((x) => (
                    <li key={x.id} className="flex items-center gap-2">
                      <button type="button" onClick={() => void resume(x)} className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-row-sm border border-hairline bg-panel px-3 py-1.5 text-left text-body outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
                        <span className="truncate font-semibold text-ink">{x.title || t("Untitled")}</span>
                        <span className="shrink-0 text-helper text-ink-muted">{t("{done} / {total} pictures", { done: x.done, total: x.total })}</span>
                      </button>
                      <button type="button" aria-label={t("Discard “{name}”", { name: x.title || t("Untitled") })} onClick={() => void discard(x)} className="flex h-8 w-8 items-center justify-center rounded-pill text-ink-muted outline-none hover:bg-inset hover:text-error focus-visible:ring-2 focus-visible:ring-accent">
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div role="radiogroup" aria-label={t("Where the story comes from")} className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "own", label: t("My idea or story"), Icon: PenLine },
                  { value: "library", label: t("From the tale library"), Icon: Library },
                ] as const
              ).map(({ value, label: text, Icon }) => (
                <button key={value} type="button" role="radio" aria-checked={source === value} onClick={() => setSource(value)} className={cn("flex items-center justify-center gap-2 rounded-row-sm border px-3 py-2.5 text-body font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent", source === value ? "border-accent bg-accent-tint text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}>
                  <Icon size={16} aria-hidden /> {text}
                </button>
              ))}
            </div>
            {seriesList && seriesList.length > 0 && (
              <Field label={t("Continue a series")}>
                <select value={series?.id ?? ""} onChange={(e) => pickSeries(e.target.value)} className={select}>
                  <option value="">{t("A new book (no series)")}</option>
                  {seriesList.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.look.cast.map((c) => c.name).join(", ")}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <section aria-label={t("Visual Bible")} className="flex flex-col gap-1.5 rounded-row-sm border border-hairline p-2.5">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1">
                  <Field label={t("Visual Bible (optional)")}>
                    <select value={bibleChoice} disabled={bibleList === null} onChange={(e) => {
                        setBibleChoice(e.target.value);
                        setBibleOverrides(null);
                      }} className={cn(select, "w-full min-w-0")}>
                      <option value="">{t("None — the style alone")}</option>
                      {(bibleList ?? []).map((b) => (
                        <option key={b.id} value={b.id} disabled={b.latestVersion < 1}>
                          {b.latestVersion > 0 ? t("{name} · version {n}", { name: b.name, n: b.latestVersion }) : t("{name} · not approved yet", { name: b.name })}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {bibleList !== null && (
                  <Button variant="secondary" size="sm" onClick={() => setBibleEditor(bibleList.find((b) => b.id === bibleChoice) ?? "new")}>
                    {bibleChoice ? t("Edit the Visual Bible") : t("New Visual Bible")}
                  </Button>
                )}
              </div>
              <p className="text-helper text-ink-muted">
                {bibleList === null ? t("Visual Bibles aren't set up yet (sql/19_visual_bibles.sql).") : t("Fixes how the characters, places and objects look in every picture. The book keeps the version it starts with.")}
              </p>
              {chosenBible && chosenBible.latestVersion > 0 && (
                <details className="rounded-row-sm border border-hairline p-2">
                  <summary className="cursor-pointer text-helper font-semibold text-ink">{t("Changes for this book only")}</summary>
                  <p className="mt-1 text-helper text-ink-muted">{t("They belong to this book; the Visual Bible itself stays as it is.")}</p>
                  <fieldset className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    <legend className="mb-1 text-helper text-ink-secondary">{t("Leave out of this book")}</legend>
                    {[...chosenBible.draft.characters, ...chosenBible.draft.locations, ...chosenBible.draft.props].map((e) => (
                      <label key={e.id} className="flex items-center gap-1.5 text-helper text-ink">
                        <input
                          type="checkbox"
                          checked={bibleOverrides?.exclude?.includes(e.id) ?? false}
                          onChange={(ev) => setBibleOverrides((o) => ({ ...o, exclude: ev.target.checked ? [...(o?.exclude ?? []), e.id] : (o?.exclude ?? []).filter((x) => x !== e.id) }))}
                          className="accent-[var(--accent)]"
                        />
                        {e.name || e.id}
                      </label>
                    ))}
                  </fieldset>
                  <div className="mt-2">
                    <Field label={t("Extra rules for this book (one per line)")}>
                      <textarea
                        defaultValue={(bibleOverrides?.extraRules ?? []).join("\n")}
                        onBlur={(ev) => setBibleOverrides((o) => ({ ...o, extraRules: ev.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 10) }))}
                        rows={2}
                        className={cn(input, "resize-y text-helper")}
                      />
                    </Field>
                  </div>
                </details>
              )}
            </section>
            {source === "library" ? (
              <ul role="radiogroup" aria-label={t("Tales")} className="grid grid-cols-1 gap-1.5 sm:max-h-[28vh] sm:grid-cols-2 sm:overflow-y-auto">
                {FAIRY_TALES.map((ft) => (
                  <li key={ft.id}>
                    <button type="button" role="radio" aria-checked={tale?.id === ft.id} onClick={() => setTale(ft)} className={cn("flex h-full w-full flex-col items-start gap-0.5 rounded-row-sm border px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent", tale?.id === ft.id ? "border-accent bg-accent-tint" : "border-hairline hover:bg-inset-alt")}>
                      <span className="text-body font-semibold text-ink">{lang === "el" ? ft.title.el : ft.title.en}</span>
                      <span className="text-helper text-ink-muted">{lang === "el" ? ft.moral.el : ft.moral.en}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <label className="flex flex-col gap-1.5">
                <MetaLabel>{t("What's the story about?")}</MetaLabel>
                <textarea value={idea} onChange={(e) => setIdea(e.target.value)} rows={4} maxLength={MAX_STORY_INPUT} autoFocus placeholder={t("A shy little owl who is afraid of the dark finds a firefly friend")} className={cn(input, "resize-y")} />
              </label>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label={t("Language of the story")}>
                <select value={storyLang} onChange={(e) => setStoryLang(e.target.value as StoryLanguage)} className={select}>
                  {STORY_LANGUAGES.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Age")}>
                <select value={age} onChange={(e) => setAge(e.target.value as StoryAge)} className={select}>
                  {AGE_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {t(a.label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Pages")}>
                <select value={pageCount} onChange={(e) => setPageCount(Number(e.target.value))} className={select}>
                  {PICTURE_BOOK_PAGES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Book size")}>
                <select value={trimId} onChange={(e) => setTrimId(e.target.value)} className={select}>
                  {TRIMS.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {t(tr.label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Edition")}>
                <select
                  value={output}
                  onChange={(e) => {
                    const print = e.target.value === "print";
                    setOutput(print ? "print" : "digital");
                    // The professional edition is a digital edition: a print book keeps the earlier defaults (the print path is unchanged).
                    if (creation === "pro" && styleId === (print ? PRO_STYLE : ART_STYLES[0].id)) setStyleId(print ? ART_STYLES[0].id : PRO_STYLE);
                  }}
                  className={select}
                >
                  <option value="digital">{t("Digital book (PDF with real text) — recommended")}</option>
                  <option value="print">{t("Print book (bleed, for a printer)")}</option>
                </select>
              </Field>
              {output === "digital" && (
                <Field label={t("Creation")}>
                  <select
                    value={creation}
                    onChange={(e) => {
                      const pro = e.target.value === "pro";
                      setCreation(pro ? "pro" : "quick");
                      setStyleId(pro ? PRO_STYLE : ART_STYLES[0].id);
                      setThemeId(pro ? PRO_THEME : BOOK_THEMES[0].id);
                      setClosingArt(!pro);
                    }}
                    className={select}
                  >
                    <option value="pro">{t("Professional (recommended)")}</option>
                    <option value="quick">{t("Quick")}</option>
                  </select>
                </Field>
              )}
              {output === "digital" && (
                <Field label={t("Page design")}>
                  <select value={themeId} onChange={(e) => setThemeId(e.target.value)} className={select}>
                    {BOOK_THEMES.map((th) => (
                      <option key={th.id} value={th.id}>
                        {t(th.label)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {output === "digital" && (
                <Field label={t("Opening pages")}>
                  <select value={frontMatter} onChange={(e) => setFrontMatter(e.target.value === "compact" ? "compact" : e.target.value === "compact-no-title" ? "compact-no-title" : "full")} className={select}>
                    <option value="full">{t("Title, copyright and dedication pages")}</option>
                    <option value="compact">{t("Compact: title page, then dedication and copyright on one page")}</option>
                    <option value="compact-no-title">{t("Most compact: no separate title page (the cover has the title)")}</option>
                  </select>
                </Field>
              )}
              {output === "digital" && (
                <Field label={t("Closing page")}>
                  <select value={closingArt ? "art" : "plain"} onChange={(e) => setClosingArt(e.target.value === "art")} className={select}>
                    <option value="art">{t("The end, with the cover picture small")}</option>
                    <option value="plain">{t("The end, with the theme's ornament only")}</option>
                  </select>
                </Field>
              )}
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-card-title font-semibold text-ink">{t("Illustration style")}</legend>
              {FEATURES.styleLibrary ? (
                <StyleGallery
                  value={styleId}
                  output="color"
                  category="picture-book"
                  paletteId={paletteId}
                  onPalette={setPaletteId}
                  onChange={(p) => {
                    setStyleId(p.id);
                    setStylePreset(p);
                    // Library styles bring their own palettes; the classic ones keep the shared color choices below.
                    if (p.family !== "classic") setPaletteId(p.palettes[0]?.id ?? "");
                    else if (!PALETTES.some((x) => x.id === paletteId)) setPaletteId(PALETTES[0].id);
                  }}
                />
              ) : (
              <div role="radiogroup" aria-label={t("Illustration style")} className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {ART_STYLES.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={styleId === s.id} onClick={() => setStyleId(s.id)} className={cn("flex items-center gap-2 rounded-row-sm border px-2.5 py-2 text-left text-body outline-none focus-visible:ring-2 focus-visible:ring-accent", styleId === s.id ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink hover:bg-inset-alt")}>
                    <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-hairline" style={{ background: `linear-gradient(135deg, ${s.swatch[0]} 50%, ${s.swatch[1]} 50%)` }} />
                    {t(s.label)}
                  </button>
                ))}
              </div>
              )}
              {(!FEATURES.styleLibrary || (presetById(styleId)?.family ?? "classic") === "classic") && (
              <div role="radiogroup" aria-label={t("Colors")} className="flex flex-wrap gap-1.5">
                {PALETTES.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={paletteId === p.id} onClick={() => setPaletteId(p.id)} className={cn("flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", paletteId === p.id ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}>
                    <span aria-hidden className="flex">
                      {p.swatch.slice(0, 4).map((c) => (
                        <span key={c} className="-ml-0.5 h-3 w-3 rounded-full border border-white first:ml-0" style={{ background: c }} />
                      ))}
                    </span>
                    {t(p.label)}
                  </button>
                ))}
              </div>
              )}
              {FEATURES.styleLibrary && (
                <details className="rounded-row-sm border border-hairline p-2.5">
                  <summary className="cursor-pointer text-body font-semibold text-ink">{t("Adjust this style for this book only")}</summary>
                  <p className="mt-1 text-helper text-ink-muted">{t("Changes here belong to this book; the saved style stays as it is. Leave a field empty to keep the style's own.")}</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <Field label={t("Art direction (what the AI is told, in English)")}>
                      <textarea value={styleOverrides.masterPrompt ?? ""} placeholder={presetById(styleId)?.masterPrompt ?? stylePreset?.masterPrompt ?? ""} onChange={(e) => setStyleOverrides((o) => ({ ...o, masterPrompt: e.target.value.trim() ? e.target.value : undefined }))} rows={3} maxLength={1200} className={cn(input, "resize-y text-helper")} />
                    </Field>
                    <Field label={t("Avoid (one per line)")}>
                      <textarea value={styleOverrides.negative?.join("\n") ?? ""} onChange={(e) => setStyleOverrides((o) => ({ ...o, negative: e.target.value.trim() ? e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) : undefined }))} rows={3} className={cn(input, "resize-y text-helper")} />
                    </Field>
                    <Field label={t("Light")}>
                      <input value={styleOverrides.lighting ?? ""} placeholder={presetById(styleId)?.lighting ?? ""} onChange={(e) => setStyleOverrides((o) => ({ ...o, lighting: e.target.value.trim() ? e.target.value : undefined }))} maxLength={300} className={select} />
                    </Field>
                    <Field label={t("Texture")}>
                      <input value={styleOverrides.texture ?? ""} placeholder={presetById(styleId)?.texture ?? ""} onChange={(e) => setStyleOverrides((o) => ({ ...o, texture: e.target.value.trim() ? e.target.value : undefined }))} maxLength={300} className={select} />
                    </Field>
                  </div>
                </details>
              )}
            </fieldset>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label={t("Font for the story")}>
                <select value={storyFont} onChange={(e) => setStoryFont(e.target.value)} className={select} style={{ fontFamily: storyFont }}>
                  {STORY_FONTS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Font for the title")}>
                <select value={titleFont} onChange={(e) => setTitleFont(e.target.value)} className={select}>
                  {TITLE_FONTS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Words in color")}>
                <input type="color" value={emphasisColor} onChange={(e) => setEmphasisColor(e.target.value)} className="h-9 w-full cursor-pointer rounded-row-sm border border-hairline bg-panel" aria-label={t("Words in color")} />
              </Field>
              <Field label={t("Author")}>
                <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={60} className={select} />
              </Field>
              <Field label={t("Bilingual: also in")}>
                <select value={lang2} onChange={(e) => setLang2(e.target.value as TranslateCode | "")} className={select}>
                  <option value="">{t("No (one language)")}</option>
                  {STORY_LANGUAGES.filter((l) => l.value !== storyLang).map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="flex flex-col gap-2 rounded-row-sm border border-hairline p-3">
              <Toggle checked={heroOn} onChange={setHeroOn} label={t("A personalised book: a child is the hero")} />
              {heroOn && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_2fr]">
                    <Field label={t("Child's name")}>
                      <input value={heroName} onChange={(e) => setHeroName(e.target.value)} maxLength={30} className={select} />
                    </Field>
                    <Field label={t("How they look (hair, eyes, glasses, favourite clothes)")}>
                      <input value={heroLook} onChange={(e) => setHeroLook(e.target.value)} maxLength={200} className={select} placeholder={t("curly brown hair, green eyes, yellow raincoat")} />
                    </Field>
                  </div>
                </>
              )}
            </div>
            {error && <p className="text-helper text-error">{error}</p>}
            <div className={cn(ACTIONS, "justify-end")}>
              <Button type="submit" variant="primary" disabled={(source === "library" ? !tale : !idea.trim()) || (heroOn && !heroName.trim()) || step === "writing"} icon={step === "writing" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}>
                {step === "writing" ? t("Writing…") : t("Write the story")}
              </Button>
            </div>
          </form>
        )}

        {step === "story" && plan && (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={t("Title")}>
                <input value={plan.title} onChange={(e) => setPlan({ ...plan, title: e.target.value })} maxLength={80} className={select} />
              </Field>
              <Field label={t("Dedication")}>
                <input value={plan.dedication} onChange={(e) => setPlan({ ...plan, dedication: e.target.value })} maxLength={160} className={select} />
              </Field>
            </div>
            <Field label={t("Back cover text")}>
              <textarea value={plan.blurb} onChange={(e) => setPlan({ ...plan, blurb: e.target.value })} rows={2} maxLength={500} className={cn(input, "resize-y")} />
            </Field>
            <Field label={t("Cover picture (optional)")}>
              <textarea value={plan.coverScene ?? ""} onChange={(e) => setPlan({ ...plan, coverScene: e.target.value })} rows={2} maxLength={COVER_SCENE_MAX} placeholder={t("What the cover shows, e.g. Lina on a hilltop at dusk holding the little moon. Empty: the characters together in an iconic moment.")} className={cn(input, "resize-y text-helper")} />
            </Field>
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-1 text-card-title font-semibold text-ink">{t("Characters (how each one looks on every page)")}</legend>
              {plan.cast.map((c) => (
                <div key={c.id} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2">
                  <input value={c.name} onChange={(e) => setMember(c.id, { name: e.target.value })} maxLength={40} className={cn(select, "min-w-0")} aria-label={t("Name")} />
                  <input value={c.look} onChange={(e) => setMember(c.id, { look: e.target.value })} maxLength={300} className={cn(select, "min-w-0")} aria-label={t("Look")} />
                </div>
              ))}
            </fieldset>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("View")}>
              {(["pages", "storyboard"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={storyView === v} onClick={() => setStoryView(v)} className={cn("rounded-pill border px-3 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", storyView === v ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary")}>
                  {v === "pages" ? t("Pages") : t("Storyboard")}
                </button>
              ))}
            </div>
            {storyView === "storyboard" && (
              <StoryboardPanel
                plan={plan}
                bible={bibleSnap}
                content={bibleContent}
                bibleOverrides={bibleOverrides}
                state={storyboard}
                onState={setStoryboard}
                onPage={setPage}
                onMove={canMove ? movePage : null}
                sessionId={sessionId}
                trimId={trimId}
                age={plan.ageGroup}
                drafts={drafts}
                finals={finals}
                sheets={sheets}
              />
            )}
            {storyView === "pages" && <p className="text-helper text-ink-muted">{t("Put *stars* around a word to print it in color. The picture notes are for the illustrator (in English).")}</p>}
            {storyView === "pages" && (
            <ol className="flex flex-col gap-3" aria-label={t("Story pages")}>
              {plan.pages.map((p, i) => (
                <li key={i} className="flex gap-2 rounded-row-sm border border-hairline p-2">
                  <span className="mt-2 w-6 shrink-0 text-right font-pw-mono text-mono text-ink-muted">{i + 1}</span>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <textarea value={p.text} onChange={(e) => setPage(i, { text: e.target.value })} rows={2} maxLength={MAX_PAGE_TEXT} aria-label={t("Page {n} text", { n: i + 1 })} className={cn(input, "resize-y")} style={{ fontFamily: storyFont }} />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {rewriting === i ? (
                        <Loader2 size={14} className="animate-spin text-accent" />
                      ) : (
                        <select value="" onChange={(e) => e.target.value && void rewrite(i, e.target.value as RewriteAction)} disabled={rewriting !== null} aria-label={t("Writing help")} className={cn(select, "h-8 w-auto text-helper")}>
                          <option value="">✎ {t("Writing help…")}</option>
                          {REWRITE_ACTIONS.map((a) => (
                            <option key={a} value={a}>
                              {t(REWRITE_LABEL[a])}
                            </option>
                          ))}
                        </select>
                      )}
                      <select value={p.layout} onChange={(e) => setPage(i, { layout: e.target.value as PageLayout })} aria-label={t("Page kind")} className={cn(select, "h-8 w-auto text-helper")}>
                        {PAGE_LAYOUTS.map((l) => (
                          <option key={l} value={l}>
                            {t(LAYOUT_LABEL[l])}
                          </option>
                        ))}
                      </select>
                      <select value={p.shot} onChange={(e) => setPage(i, { shot: e.target.value as Shot })} aria-label={t("Shot")} className={cn(select, "h-8 w-auto text-helper")}>
                        {SHOTS.map((s) => (
                          <option key={s} value={s}>
                            {t(SHOT_LABEL[s])}
                          </option>
                        ))}
                      </select>
                      <select value={p.textPlace} onChange={(e) => setPage(i, { textPlace: e.target.value as TextPlace })} aria-label={t("Where the words go")} className={cn(select, "h-8 w-auto text-helper")}>
                        {TEXT_PLACES.map((s) => (
                          <option key={s} value={s}>
                            {t(TEXT_PLACE_LABEL[s])}
                          </option>
                        ))}
                      </select>
                      {plan.cast.map((c) => (
                        <button key={c.id} type="button" aria-pressed={p.cast.includes(c.id)} onClick={() => setPage(i, { cast: p.cast.includes(c.id) ? p.cast.filter((x) => x !== c.id) : [...p.cast, c.id] })} className={cn("rounded-pill border px-2 py-0.5 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", p.cast.includes(c.id) ? "border-accent bg-accent-tint text-accent" : "border-hairline text-ink-muted")}>
                          {c.name}
                        </button>
                      ))}
                    </div>
                    <textarea value={p.scene} onChange={(e) => setPage(i, { scene: e.target.value })} rows={1} maxLength={600} aria-label={t("Picture note")} className={cn(input, "resize-y py-1 text-helper text-ink-secondary")} />
                    <input value={p.bubble?.text ?? ""} onChange={(e) => setPage(i, { bubble: e.target.value ? { who: p.bubble?.who ?? p.cast[0] ?? "", text: e.target.value } : undefined })} maxLength={MAX_BUBBLE} placeholder={t("💬 Speech bubble (optional): what a character says")} aria-label={t("Speech bubble on page {n}", { n: i + 1 })} className={cn(select, "h-8 text-helper")} />
                  </div>
                </li>
              ))}
            </ol>
            )}
            <p className="text-helper text-ink-muted">
              {t("Next: {c} character sheets, then {p} draft pictures and the cover = {n} AI images.", { c: plan.cast.length, p: plan.pages.length, n: plan.cast.length + plan.pages.length + 1 })} {creditsLeft !== null && t("{left} left this month.", { left: creditsLeft })}
            </p>
            {error && <p className="text-helper text-error">{error}</p>}
            <div className={cn(ACTIONS, "justify-between")}>
              <Button variant="ghost" onClick={() => setStep("setup")}>
                {t("Back")}
              </Button>
              <Button variant="primary" onClick={() => void drawAllSheets()} disabled={creditsLeft === 0 || plan.cast.length === 0} icon={<Sparkles size={14} />}>
                {t("Draw the characters")}
              </Button>
            </div>
          </>
        )}

        {step === "cast" && plan && (
          <>
            <p className="text-helper text-ink-muted">{t("Each character is drawn once on a model sheet; every page is drawn from these, so they look the same throughout. Redraw any that aren't right before going on.")}</p>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {plan.cast.map((c) => {
                const job = sheetJobs[c.id];
                return (
                  <li key={c.id} className="flex flex-col gap-1.5 rounded-row-sm border border-hairline p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body font-semibold text-ink">
                        {c.name}
                      </span>
                      <StatusIcon status={job?.status} />
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element -- AI data URLs */}
                    {sheets[c.id] ? <img src={sheets[c.id].src} alt={c.name} className="aspect-[3/2] w-full rounded-row-sm bg-inset object-contain" /> : <div className="aspect-[3/2] w-full rounded-row-sm bg-inset" />}
                    {job?.error && <p className="text-helper text-error">{job.error}</p>}
                    <RetryNote job={job} disabled={busy} onRetry={() => void run(async () => void (await makeSheet(c, false, true)))} />
                    <input value={c.look} onChange={(e) => setMember(c.id, { look: e.target.value })} maxLength={300} className={cn(select, "h-8 text-helper")} aria-label={t("Look")} />
                    <Button variant="secondary" disabled={busy} onClick={() => void run(async () => void (await makeSheet(c, Boolean(sheets[c.id]))))} icon={<RefreshCw size={13} />}>
                      {sheets[c.id] ? t("Redraw") : t("Draw")}
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" disabled={busy || plan.cast.some((c) => !sheets[c.id])} onClick={() => void keepSeries()} icon={<Bookmark size={13} />}>
                {series ? t("Update the series") : t("Save as a series")}
              </Button>
              {seriesNote && <span className="text-helper text-ink-secondary">{seriesNote}</span>}
            </div>
            {error && <p className="text-helper text-error">{error}</p>}
            {proNext && (
              <div role="status" data-testid="pro-next" className="flex flex-col gap-2 rounded-row-sm border border-hairline bg-accent-tint p-3">
                <p className="text-body font-semibold text-ink">{proNext === "bible" ? t("Next: fix how the characters look") : t("Next: approve the storyboard")}</p>
                <p className="text-helper text-ink-secondary">
                  {proNext === "bible"
                    ? t("The professional edition keeps every character the same on every page and on the cover. A Visual Bible is prepared from your characters and their model sheets: check it and approve it. Nothing is drawn.")
                    : t("Approve how each page is framed, planned from the finished page. Nothing is drawn.")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || (proNext === "bible" && (bibleList === null || plan.cast.some((c) => !sheets[c.id])))}
                    onClick={() => {
                      if (proNext === "bible") return setBibleEditor("new");
                      setStoryView("storyboard");
                      setStep("story");
                    }}
                  >
                    {proNext === "bible" ? t("Prepare the Visual Bible") : t("Open the storyboard")}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setCreation("quick")}>
                    {t("Use quick creation instead")}
                  </Button>
                </div>
                {proNext === "bible" && plan.cast.some((c) => !sheets[c.id]) && <p className="text-helper text-ink-muted">{t("First make the model sheets above.")}</p>}
              </div>
            )}
            <div className={cn(ACTIONS, "justify-between")}>
              <Button variant="ghost" disabled={busy} onClick={() => setStep("story")}>
                {t("Back")}
              </Button>
              {busy ? (
                <Button variant="secondary" onClick={stop}>
                  {t("Stop")}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => void drawAllDrafts()} disabled={plan.cast.some((c) => !sheets[c.id]) || proNext !== null} icon={<Sparkles size={14} />}>
                  {t("Draw the pages")}
                </Button>
              )}
            </div>
          </>
        )}

        {(step === "drafts" || step === "finishing" || step === "saving") && plan && (
          <>
            <div className="flex items-center justify-between">
              <MetaLabel>{plan.title}</MetaLabel>
              <MetaLabel tone="ink">
                {drawnCount} / {pageNumbers.length}
              </MetaLabel>
            </div>
            <p className="text-helper text-ink-muted">{step === "drafts" ? t("Drafts: check each picture, redraw it, or change it in words. Then finish them in high quality for print, or keep the drafts.") : t("Finishing in high quality, one at a time. A page that can't be finished keeps its draft.")}</p>
            {step === "drafts" && drawnCount > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("View")}>
                {(["pages", "review"] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={draftView === v} onClick={() => setDraftView(v)} className={cn("rounded-pill border px-3 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", draftView === v ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary")} data-testid={`draft-view-${v}`}>
                    {v === "pages" ? t("Pages") : t("Quality review")}
                  </button>
                ))}
              </div>
            )}
            {step === "drafts" && drawnCount > 0 && (
              <div className={draftView === "review" ? "" : "hidden"}>
                <QualityReviewPanel
                  sessionId={sessionId}
                  items={reviewItems}
                  trimId={trimId}
                  sheets={sheets}
                  castNames={Object.fromEntries(plan.cast.map((c) => [c.id, c.name]))}
                  bible={bibleSnap}
                  storyboardVersion={directed ? directed.version : null}
                  professional={Boolean(directed)}
                  disabled={busy}
                  onGate={onReviewGate}
                  onPrepareCorrection={(i, text) => {
                    setChangeText((c) => ({ ...c, [i]: text.slice(0, 300) }));
                    setDraftView("pages");
                  }}
                />
              </div>
            )}
            <ul className={cn("grid grid-cols-1 gap-3 sm:max-h-[55vh] sm:grid-cols-3 sm:overflow-y-auto", step === "drafts" && draftView === "review" && drawnCount > 0 && "hidden")}>
              {pageNumbers.map((i) => {
                // In the drafts step a final that failed still shows (its outcome may need the user's say-so).
                const job = step === "drafts" ? (finalJobs[i]?.status === "failed" ? finalJobs[i] : draftJobs[i]) : (finalJobs[i] ?? draftJobs[i]);
                const art = finals[i] ?? drafts[i];
                return (
                  <li key={i} className="flex flex-col gap-1.5 rounded-row-sm border border-hairline p-2">
                    <div className="flex items-center justify-between gap-2 text-helper">
                      <span className="font-semibold text-ink">
                        {label(i)} <Quality art={finals[i] ?? drafts[i]} final={Boolean(finals[i])} />
                      </span>
                      <StatusIcon status={job?.status} />
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element -- AI data URLs */}
                    {art ? <img src={art.src} alt={label(i)} className="aspect-square w-full rounded-row-sm bg-inset object-contain" /> : <div className="aspect-square w-full rounded-row-sm bg-inset" />}
                    <p className="line-clamp-2 text-helper text-ink-secondary">{i === COVER ? plan.title : plan.pages[i].text.replace(/\*/g, "")}</p>
                    {job?.error && <p className="text-helper text-error">{job.error}</p>}
                    <RetryNote job={job} disabled={busy} onRetry={() => void run(() => (finalJobs[i]?.authorize && drafts[i] ? finishOne(i, true) : makeDraft(i, undefined, false, true)))} />
                    {job?.problems && (job.problems.length ? <p className="text-helper text-warning">{job.problems.map((pr) => t(PAGE_PROBLEMS[pr.code].label)).join(", ")}</p> : <p className="text-helper text-success">{t("Looks good")}</p>)}
                    {step === "drafts" && !busy && (
                      <>
                        <div className="flex flex-wrap gap-1">
                          <SmallButton onClick={() => void run(() => makeDraft(i, job?.problems?.length ? avoidFor(job.problems) : undefined, Boolean(drafts[i])))} icon={<RefreshCw size={12} />}>
                            {drafts[i] ? t("Redraw") : t("Draw")}
                          </SmallButton>
                          {drafts[i] && (
                            <SmallButton onClick={() => void check(i)} icon={<Search size={12} />}>
                              {t("Check")}
                            </SmallButton>
                          )}
                        </div>
                        {drafts[i] && (
                          <form
                            className="flex gap-1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void run(() => change(i));
                            }}
                          >
                            <input value={changeText[i] ?? ""} onChange={(e) => { setChangeText((c) => ({ ...c, [i]: e.target.value })); setEditWarn((w) => Object.fromEntries(Object.entries(w).filter(([k]) => Number(k) !== i))); }} maxLength={300} placeholder={t("Change: e.g. give the hare a short tail")} className={cn(select, "h-8 min-w-0 flex-1 text-helper")} aria-label={t("Change in words")} />
                            <button type="submit" aria-label={t("Change in words")} disabled={!changeText[i]?.trim()} className="flex h-8 w-8 items-center justify-center rounded-row-sm text-accent hover:bg-inset disabled:opacity-40">
                              <Wand2 size={14} />
                            </button>
                          </form>
                        )}
                        {editWarn[i] && (
                          <p className="text-helper text-warning" role="alert">
                            {editWarn[i]}
                          </p>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {step === "drafts" && <Toggle checked={narrate} onChange={setNarrate} label={t("Narration: the story read aloud, opened from a QR code at the back of the book")} />}
            {step === "drafts" && !bookCheck.ok && drawnCount > 0 && (
              <p className="text-helper text-warning" role="status">
                {t("The book needs every page of the story. Still without a picture: {pages}", { pages: bookCheck.missing.map(label).join(", ") })}
              </p>
            )}
            {step === "drafts" && bookCheck.ok && bookCheck.draftsOnly.length > 0 && (
              <p className="text-helper text-ink-muted">{t("These keep their drafts (not finished in high quality): {pages}", { pages: bookCheck.draftsOnly.map(label).join(", ") })}</p>
            )}
            {step === "drafts" && reviewBlocks && (
              <p className="text-helper text-error" role="status" data-testid="review-gate">
                {t("The book can't be made yet: pages with a technical failure, a rejection or a requested correction must be fixed first.")}
              </p>
            )}
            {step === "drafts" && directed && !reviewBlocks && reviewGate?.warn && (
              <p className="text-helper text-warning" role="status" data-testid="review-gate">
                {t("Some pages haven't been reviewed. You can still make the book.")}
              </p>
            )}
            {busy && <p className="text-helper text-ink-muted">{t("Stop cancels the pictures not started yet. One already being drawn may still finish: it is kept for this book (no new credit to draw it again), and the AI provider may still bill for it.")}</p>}
            {error && <p className="text-helper text-error">{error}</p>}
            {madeBookId && (
              <Button variant="primary" onClick={() => onCreated(madeBookId)} icon={<BookOpen size={14} />}>
                {t("Open the book")}
              </Button>
            )}
            <div className={cn(ACTIONS, "flex-wrap justify-between")}>
              <Button variant="ghost" disabled={busy || step === "saving"} onClick={() => setStep(step === "drafts" ? "cast" : "drafts")}>
                {t("Back")}
              </Button>
              {busy ? (
                <Button variant="secondary" onClick={stop}>
                  {t("Stop and keep what's done")}
                </Button>
              ) : step === "saving" ? (
                <Button variant="primary" disabled icon={<Loader2 size={14} className="animate-spin" />}>
                  {narrating ? t("Reading it aloud… {done} / {total}", { done: narrating.done, total: narrating.total }) : t("Laying out the book…")}
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {step === "drafts" && drawnCount < pageNumbers.length && (
                    <Button variant="secondary" onClick={() => void drawAllDrafts()} icon={<Sparkles size={14} />}>
                      {t("Draw the rest")}
                    </Button>
                  )}
                  {step === "drafts" && proReviewFirst && (
                    <Button variant="ghost" onClick={() => setDraftView("review")}>
                      {t("Review the drafts first")}
                    </Button>
                  )}
                  {step === "drafts" && (
                    <Button variant="secondary" disabled={drawnCount === 0 || proReviewFirst} onClick={() => void finishAll()} icon={<Sparkles size={14} />}>
                      {t("Finish in high quality ({n} AI images)", { n: pageNumbers.filter((i) => drafts[i] && !finals[i]).length })}
                    </Button>
                  )}
                  <Button variant="primary" disabled={!bookCheck.ok || reviewBlocks} onClick={() => void build()} icon={<BookOpen size={14} />}>
                    {Object.keys(finals).length ? t("Make the book") : t("Make the book with the drafts")}
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <MetaLabel>{label}</MetaLabel>
      {children}
    </label>
  );
}

function SmallButton({ onClick, icon, children }: { onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1 rounded-pill border border-hairline px-2 py-0.5 text-helper text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
      {icon}
      {children}
    </button>
  );
}

/** What a picture really is (measured by the server): "4K · 4096×4096", or its real size with "(4K asked)" when less arrived. */
function Quality({ art, final }: { art?: PicArt; final: boolean }) {
  const t = useT();
  if (!art) return null;
  if (!art.meta) return final ? <span className="text-ink-muted">· {art.width}×{art.height}</span> : null;
  const q = qualityLabel(art.meta);
  return (
    <span className={cn("font-normal", q.short ? "text-warning" : final ? "text-success" : "text-ink-muted")} title={`${art.meta.provider} · ${art.meta.model}`}>
      · {q.short ? t("{size} ({asked} asked)", { size: `${art.meta.width}×${art.meta.height}`, asked: art.meta.requestedSize ?? "" }) : q.text}
    </span>
  );
}

/**
 * A failed picture's honest status (phase 1E.1): whether the provider may
 * have done — and billed — it, and, when its outcome is unknown, the only way
 * to draw it again: an explicit button that says it may be billed twice.
 */
function RetryNote({ job, disabled, onRetry }: { job?: Job; disabled: boolean; onRetry: () => void }) {
  const t = useT();
  if (!job || job.status !== "failed") return null;
  if (!job.authorize) return job.outcome === "not_started" ? <p className="text-helper text-ink-muted">{t("Nothing was drawn, so the provider shouldn't bill for it.")}</p> : null;
  return (
    <div className="flex flex-col gap-1 rounded-row-sm bg-inset p-2" role="status">
      <p className="text-helper text-ink-secondary">{t("The provider didn't confirm this picture. It may still have drawn — and billed — it, so it isn't tried again by itself.")}</p>
      <button type="button" disabled={disabled} onClick={onRetry} className="self-start rounded-pill border border-hairline px-2 py-0.5 text-helper text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
        {t("Draw again (may be billed twice)")}
      </button>
    </div>
  );
}

function StatusIcon({ status }: { status?: Status }) {
  if (status === "done") return <CheckCircle2 size={15} className="shrink-0 text-success" />;
  if (status === "failed") return <XCircle size={15} className="shrink-0 text-error" />;
  if (status === "running") return <Loader2 size={15} className="shrink-0 animate-spin text-accent" />;
  return <Circle size={15} className="shrink-0 text-ink-muted" />;
}
