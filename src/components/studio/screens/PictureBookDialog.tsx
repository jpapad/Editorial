"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Bookmark, Camera, CheckCircle2, Circle, Library, Loader2, PenLine, RefreshCw, Search, Sparkles, Wand2, X, XCircle } from "lucide-react";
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
import { calmAreaOf, drawPage, drawSheet, finishPage, glowSources, measureText, paperColorOf, planPictureBook, rewritePage, toJpegDataUrl, type PageArtInput } from "@/lib/pictureBookArt";
import { ART_STYLES, LAYOUT_LABEL, PAGE_LAYOUTS, PALETTES, SHOT_LABEL, SHOTS, TEXT_PLACE_LABEL, TEXT_PLACES, type PageLayout, type Shot, type TextPlace } from "@/lib/pictureBookStyles";
import { ensureKidFonts, STORY_FONTS, TITLE_FONTS } from "@/components/editor/kidFonts";
import { MAX_BUBBLE, MAX_PAGE_TEXT, PICTURE_BOOK_PAGES, REWRITE_ACTIONS, type CastMember, type PictureBookPage, type PictureBookPlan, type RewriteAction } from "@/services/pictureBook";
import { MAX_STORY_INPUT, STORY_LANGUAGES, isStoryLanguage, type StoryLanguage } from "@/services/storyBook";
import { AGE_OPTIONS, FAIRY_TALES, taleRequest, type FairyTale, type StoryAge } from "@/data/fairyTales";
import { artRatio, assemblePictureBook } from "@/utils/pictureBookAssemble";
import { BASE_SIZE, type Art } from "@/utils/pictureBookLayout";
import { createBook, saveBook } from "@/utils/storage";
import { narrateBook, qrCode } from "@/lib/narration";
import { listSeries, saveSeries, type BookSeries } from "@/lib/bookSeries";
import { chunk } from "@/utils/translateBook";
import { TRANSLATE_BATCH, type TranslateCode } from "@/services/bookTexts";
import { takeStars } from "@/utils/richText";

type Step = "setup" | "writing" | "story" | "cast" | "drafts" | "finishing" | "saving";
type Status = "queued" | "running" | "done" | "failed";
interface Job {
  status: Status;
  error?: string;
  problems?: PageProblem[];
}

const TRIMS = [
  { id: "8.5x8.5", label: "Square 8.5 × 8.5 in" },
  { id: "8.25x6", label: "Landscape 8.25 × 6 in" },
  { id: "8.5x11", label: "Portrait 8.5 × 11 in" },
] as const;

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

const COVER = -1;

/**
 * The picture-book studio: a bookstore-style picture book in full color.
 * AI writes the story (pages, picture directions, a cast); the user edits
 * every word and choice; each character gets a model sheet; the pages are
 * drawn from those sheets (drafts, fast and cheap), redone or changed in
 * words until right; then finished in 4K — or kept as drafts — and laid
 * out with the words placed in each picture's calmest part, title and
 * dedication pages, "The End" and a wrap-around cover.
 */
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
  const [styleId, setStyleId] = useState(ART_STYLES[0].id);
  const [paletteId, setPaletteId] = useState(PALETTES[0].id);
  const [trimId, setTrimId] = useState<string>(TRIMS[0].id);
  const [storyFont, setStoryFont] = useState(STORY_FONTS[0].value);
  const [titleFont, setTitleFont] = useState(TITLE_FONTS.find((f) => f.use === "title")?.value ?? STORY_FONTS[0].value);
  const [emphasisColor, setEmphasisColor] = useState("#c2410c");
  const [author, setAuthor] = useState("");
  // A bilingual book: the story words also in this language, smaller, under them.
  const [lang2, setLang2] = useState<TranslateCode | "">("");
  const [heroOn, setHeroOn] = useState(false);
  const [heroName, setHeroName] = useState("");
  const [heroLook, setHeroLook] = useState("");
  // Only ever used to draw the hero's model sheet, then dropped.
  const [heroPhoto, setHeroPhoto] = useState<string | null>(null);
  // The book
  const [plan, setPlan] = useState<PictureBookPlan | null>(null);
  const [rewriting, setRewriting] = useState<number | null>(null);
  const [sheets, setSheets] = useState<Record<string, Art>>({});
  const [sheetJobs, setSheetJobs] = useState<Record<string, Job>>({});
  const [drafts, setDrafts] = useState<Record<number, Art>>({});
  const [draftJobs, setDraftJobs] = useState<Record<number, Job>>({});
  const [finals, setFinals] = useState<Record<number, Art>>({});
  const [finalJobs, setFinalJobs] = useState<Record<number, Job>>({});
  const [changeText, setChangeText] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  // A series: the same characters (and their sheets) and look as earlier books.
  const [seriesList, setSeriesList] = useState<BookSeries[] | null>(null);
  const [series, setSeries] = useState<BookSeries | null>(null);
  const [seriesNote, setSeriesNote] = useState<string | null>(null);
  // Read aloud by a Google voice, opened from a QR code at the back of the book.
  const [narrate, setNarrate] = useState(true);
  const [narrating, setNarrating] = useState<{ done: number; total: number } | null>(null);
  // Saved, but the narration failed: the user can still open it.
  const [madeBookId, setMadeBookId] = useState<string | null>(null);
  const stopRef = useRef(false);

  useEffect(() => {
    listSeries().then(setSeriesList, () => setSeriesList(null));
  }, []);

  function pickSeries(id: string) {
    const found = seriesList?.find((x) => x.id === id) ?? null;
    setSeries(found);
    if (!found) return;
    const l = found.look;
    setStyleId(l.style);
    setPaletteId(l.palette);
    setTrimId(l.trim);
    setStoryFont(l.storyFont);
    setTitleFont(l.titleFont);
    setEmphasisColor(l.emphasisColor);
    if (isStoryLanguage(l.lang)) setStoryLang(l.lang);
    if (AGE_OPTIONS.some((a) => a.value === l.age)) setAge(l.age as StoryAge);
  }

  async function keepSeries() {
    if (!plan) return;
    setSeriesNote(null);
    try {
      const saved = await saveSeries(series?.name ?? plan.title, { style: styleId, palette: paletteId, trim: trimId, storyFont, titleFont, emphasisColor, lang: storyLang, age: plan.ageGroup, cast: plan.cast.map((c) => ({ ...c, sheet: sheets[c.id] })) }, series?.id);
      setSeries(saved);
      setSeriesList((list) => [saved, ...(list ?? []).filter((x) => x.id !== saved.id)]);
      setSeriesNote(t("Saved as the series “{name}”. Pick it next time under “Continue a series”.", { name: saved.name }));
    } catch (err) {
      setSeriesNote(err instanceof Error ? t(err.message) : t("Could not save the series."));
    }
  }

  const look = { style: styleId, palette: paletteId, age: plan?.ageGroup ?? age };
  const creditsLeft = usage && usage.limit !== null ? Math.max(0, usage.limit - usage.used) + (usage.extra ?? 0) : null;
  const heroId = plan && heroOn && heroName.trim() ? (plan.cast.find((c) => c.name.toLowerCase().includes(heroName.trim().toLowerCase()))?.id ?? plan.cast[0]?.id) : undefined;

  // ---- writing
  async function write() {
    setError(null);
    setStep("writing");
    try {
      const request = source === "library" && tale ? taleRequest(tale, age, pageCount) : idea.trim();
      const hero = heroOn && heroName.trim() ? { name: heroName.trim(), look: heroLook.trim() || undefined } : undefined;
      const kept = series?.look.cast ?? [];
      const result = await planPictureBook({ idea: request, lang: storyLang, pages: pageCount, age, hero, cast: kept.map(({ id, name, look }) => ({ id, name, look })) }, t);
      // The series' characters keep their exact look and their model sheets (no credits spent on them again).
      const cast = result.cast.map((c) => {
        const old = kept.find((k) => k.id === c.id);
        return old ? { ...c, look: old.look } : c;
      });
      setPlan({ ...result, cast });
      setSheets(Object.fromEntries(kept.flatMap((k) => (k.sheet && cast.some((c) => c.id === k.id) ? [[k.id, k.sheet]] : []))));
      setDrafts({});
      setFinals({});
      setStep("story");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Writing the story failed"));
      setStep("setup");
    }
  }

  const setPage = (i: number, patch: Partial<PictureBookPage>) => setPlan((p) => p && { ...p, pages: p.pages.map((pg, j) => (j === i ? { ...pg, ...patch } : pg)) });
  const setMember = (id: string, patch: Partial<CastMember>) => setPlan((p) => p && { ...p, cast: p.cast.map((c) => (c.id === id ? { ...c, ...patch } : c)) });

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
  const pageArt = (page: PictureBookPage, avoid?: string[]): PageArtInput => ({ scene: page.scene, shot: page.shot, layout: page.layout, textPlace: page.textPlace, cast: page.cast.flatMap((id) => plan?.cast.filter((c) => c.id === id) ?? []), avoid });
  const sheetsFor = (ids: string[], from = sheets) => ids.flatMap((id) => (from[id] ? [from[id].src] : []));
  const coverPage = (): PictureBookPage => ({ text: "", scene: `The front cover of the picture book "${plan?.title ?? ""}": the main characters together in an inviting, iconic moment from the story, looking out at the reader.`, cast: (plan?.cast ?? []).map((c) => c.id), shot: "medium", layout: "full", textPlace: "top" });
  const pageOf = (i: number) => (i === COVER ? coverPage() : plan!.pages[i]);

  async function run(work: () => Promise<void>) {
    stopRef.current = false;
    setBusy(true);
    setError(null);
    try {
      await work();
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function makeSheet(member: CastMember) {
    setSheetJobs((j) => ({ ...j, [member.id]: { status: "running" } }));
    try {
      const photo = member.id === heroId && heroPhoto ? heroPhoto : undefined;
      const art = await drawSheet(member, look, t, photo);
      setSheets((s) => ({ ...s, [member.id]: art }));
      setSheetJobs((j) => ({ ...j, [member.id]: { status: "done" } }));
      if (photo) setHeroPhoto(null);
      return art;
    } catch (err) {
      setSheetJobs((j) => ({ ...j, [member.id]: { status: "failed", error: err instanceof Error ? err.message : t("Generation failed") } }));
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

  async function makeDraft(i: number, avoid?: string[]) {
    const page = pageOf(i);
    setDraftJobs((j) => ({ ...j, [i]: { status: "running" } }));
    try {
      const art = await drawPage(pageArt(page, avoid), sheetsFor(page.cast), look, artRatio(trimId, page.layout), t);
      setDrafts((d) => ({ ...d, [i]: art }));
      setFinals((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== i)));
      setDraftJobs((j) => ({ ...j, [i]: { status: "done" } }));
      void addMedia(art.src, { name: `${plan?.title ?? ""} ${i === COVER ? "cover" : i + 1}`, source: "ai", width: art.width, height: art.height });
    } catch (err) {
      setDraftJobs((j) => ({ ...j, [i]: { status: "failed", error: err instanceof Error ? err.message : t("Generation failed") } }));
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
    setDraftJobs((j) => ({ ...j, [i]: { status: "running" } }));
    try {
      const out = await editPicture(art.src, instruction, t, { style: "color" });
      setDrafts((d) => ({ ...d, [i]: { src: out.src, ...out.size } }));
      setChangeText((c) => ({ ...c, [i]: "" }));
      setDraftJobs((j) => ({ ...j, [i]: { status: "done" } }));
    } catch (err) {
      setDraftJobs((j) => ({ ...j, [i]: { status: "failed", error: err instanceof Error ? err.message : t("Generation failed") } }));
    }
    refresh();
  }

  async function finishAll() {
    if (!plan) return;
    setStep("finishing");
    await run(async () => {
      for (const i of [COVER, ...plan.pages.map((_, k) => k)]) {
        if (stopRef.current) break;
        const draft = drafts[i];
        if (!draft || finals[i]) continue;
        const page = pageOf(i);
        setFinalJobs((j) => ({ ...j, [i]: { status: "running" } }));
        try {
          const art = await finishPage(pageArt(page), draft.src, sheetsFor(page.cast), look, artRatio(trimId, page.layout), t);
          setFinals((f) => ({ ...f, [i]: art }));
          setFinalJobs((j) => ({ ...j, [i]: { status: "done" } }));
        } catch (err) {
          // The draft stays in the book.
          setFinalJobs((j) => ({ ...j, [i]: { status: "failed", error: err instanceof Error ? err.message : t("Generation failed") } }));
        }
      }
    });
  }

  // ---- the book
  async function build() {
    if (!plan) return;
    const coverArt = finals[COVER] ?? drafts[COVER];
    const pages = plan.pages.flatMap((p, i) => {
      const art = finals[i] ?? drafts[i];
      return art ? [{ page: p, art }] : [];
    });
    if (!coverArt || pages.length === 0) return;
    setStep("saving");
    setError(null);
    setMadeBookId(null);
    setNarrating(null);
    try {
      await ensureKidFonts();
      // Pictures go to storage (a 4K picture is too big to keep inside the book); embedded if storage isn't there.
      // A 4K painting as PNG can pass the bucket's 10 MB limit: sent as a high-quality JPEG then.
      const stored = async (art: Art): Promise<Art> => {
        const src = art.src.length > 9_000_000 ? await toJpegDataUrl(art.src, 8192, 0.93) : art.src;
        return { ...art, src: (await uploadBookImage(src).catch(() => null)) ?? src };
      };
      const translated = lang2 && lang2 !== storyLang ? await translateAll(pages.map(({ page }) => takeStars(page.text).text), lang2) : null;
      const laid = [];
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
      const { pages: bookPages, cover } = assemblePictureBook(input);
      const book = await createBook(plan.title, bookPages, trimId);
      await saveBook({ ...book, bleed: true, paper: "white", cover });
      if (narrate) {
        try {
          setNarrating({ done: 0, total: 1 });
          const link = await narrateBook({ bookId: book.id, title: plan.title, lang: storyLang, pages: bookPages }, t, (done, total) => setNarrating({ done, total }));
          const listened = assemblePictureBook({ ...input, listen: { qr: await qrCode(link), heading: words.listen, hint: `${words.scan}\n${link.replace(/^https?:\/\//, "")}` } });
          await saveBook({ ...book, pages: listened.pages, bleed: true, paper: "white", cover: listened.cover });
        } catch (err) {
          setNarrating(null);
          setMadeBookId(book.id);
          setStep("drafts");
          setError(`${t("The book is saved, but the narration couldn't be made:")} ${err instanceof Error ? err.message : ""}`);
          return;
        }
      }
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

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > 12_000_000) return setError(t("That photo is too big."));
    const url = URL.createObjectURL(file);
    try {
      setHeroPhoto(await toJpegDataUrl(url, 1024, 0.9));
    } catch {
      setError(t("This picture can't be read."));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const input = "rounded-row-sm border border-hairline bg-panel px-3 py-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";
  const select = cn(input, "h-9 py-0");
  const pageNumbers = plan ? [COVER, ...plan.pages.map((_, i) => i)] : [];
  const drawnCount = pageNumbers.filter((i) => drafts[i]).length;
  const label = (i: number) => (i === COVER ? t("Cover") : t("Page {n}", { n: i + 1 }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="picture-book-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && !busy && onClose()} className="flex max-h-[90vh] w-[860px] max-w-full flex-col gap-4 overflow-y-auto rounded-[24px] bg-panel p-6 shadow-toolbar">
        <div className="flex items-center justify-between gap-3">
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

        {(step === "setup" || step === "writing") && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if ((source === "library" ? tale : idea.trim()) && step === "setup" && (!heroOn || heroName.trim())) void write();
            }}
          >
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
            {source === "library" ? (
              <ul role="radiogroup" aria-label={t("Tales")} className="grid max-h-[28vh] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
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
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-card-title font-semibold text-ink">{t("Illustration style")}</legend>
              <div role="radiogroup" aria-label={t("Illustration style")} className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {ART_STYLES.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={styleId === s.id} onClick={() => setStyleId(s.id)} className={cn("flex items-center gap-2 rounded-row-sm border px-2.5 py-2 text-left text-body outline-none focus-visible:ring-2 focus-visible:ring-accent", styleId === s.id ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink hover:bg-inset-alt")}>
                    <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-hairline" style={{ background: `linear-gradient(135deg, ${s.swatch[0]} 50%, ${s.swatch[1]} 50%)` }} />
                    {t(s.label)}
                  </button>
                ))}
              </div>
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
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-helper font-semibold text-accent">
                    <Camera size={14} aria-hidden />
                    {heroPhoto ? t("Photo ready ✓ (change)") : t("Or use a photo (optional)")}
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
                  </label>
                  <p className="text-helper text-ink-muted">{t("A photo is checked for safety, used only once to draw the child's storybook character, and not kept. Describing them in words works too.")}</p>
                </>
              )}
            </div>
            {error && <p className="text-helper text-error">{error}</p>}
            <div className="flex justify-end">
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
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-card-title font-semibold text-ink">{t("Characters (how each one looks on every page)")}</legend>
              {plan.cast.map((c) => (
                <div key={c.id} className="grid grid-cols-[10rem_1fr] gap-2">
                  <input value={c.name} onChange={(e) => setMember(c.id, { name: e.target.value })} maxLength={40} className={select} aria-label={t("Name")} />
                  <input value={c.look} onChange={(e) => setMember(c.id, { look: e.target.value })} maxLength={300} className={select} aria-label={t("Look")} />
                </div>
              ))}
            </fieldset>
            <p className="text-helper text-ink-muted">{t("Put *stars* around a word to print it in color. The picture notes are for the illustrator (in English).")}</p>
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
            <p className="text-helper text-ink-muted">
              {t("Next: {c} character sheets, then {p} draft pictures and the cover = {n} AI images.", { c: plan.cast.length, p: plan.pages.length, n: plan.cast.length + plan.pages.length + 1 })} {creditsLeft !== null && t("{left} left this month.", { left: creditsLeft })}
            </p>
            {error && <p className="text-helper text-error">{error}</p>}
            <div className="flex justify-between gap-2">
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
                        {c.name} {c.id === heroId && heroPhoto && <span className="text-helper font-normal text-ink-muted">({t("from the photo")})</span>}
                      </span>
                      <StatusIcon status={job?.status} />
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element -- AI data URLs */}
                    {sheets[c.id] ? <img src={sheets[c.id].src} alt={c.name} className="aspect-[3/2] w-full rounded-row-sm bg-inset object-contain" /> : <div className="aspect-[3/2] w-full rounded-row-sm bg-inset" />}
                    {job?.error && <p className="text-helper text-error">{job.error}</p>}
                    <input value={c.look} onChange={(e) => setMember(c.id, { look: e.target.value })} maxLength={300} className={cn(select, "h-8 text-helper")} aria-label={t("Look")} />
                    <Button variant="secondary" disabled={busy} onClick={() => void run(async () => void (await makeSheet(c)))} icon={<RefreshCw size={13} />}>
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
            <div className="flex justify-between gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setStep("story")}>
                {t("Back")}
              </Button>
              {busy ? (
                <Button variant="secondary" onClick={() => (stopRef.current = true)}>
                  {t("Stop")}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => void drawAllDrafts()} disabled={plan.cast.some((c) => !sheets[c.id])} icon={<Sparkles size={14} />}>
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
            <ul className="grid max-h-[55vh] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-3">
              {pageNumbers.map((i) => {
                const job = step === "drafts" ? draftJobs[i] : (finalJobs[i] ?? draftJobs[i]);
                const art = finals[i] ?? drafts[i];
                return (
                  <li key={i} className="flex flex-col gap-1.5 rounded-row-sm border border-hairline p-2">
                    <div className="flex items-center justify-between gap-2 text-helper">
                      <span className="font-semibold text-ink">
                        {label(i)} {finals[i] && <span className="text-success">· HD</span>}
                      </span>
                      <StatusIcon status={job?.status} />
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element -- AI data URLs */}
                    {art ? <img src={art.src} alt={label(i)} className="aspect-square w-full rounded-row-sm bg-inset object-contain" /> : <div className="aspect-square w-full rounded-row-sm bg-inset" />}
                    <p className="line-clamp-2 text-helper text-ink-secondary">{i === COVER ? plan.title : plan.pages[i].text.replace(/\*/g, "")}</p>
                    {job?.error && <p className="text-helper text-error">{job.error}</p>}
                    {job?.problems && (job.problems.length ? <p className="text-helper text-warning">{job.problems.map((pr) => t(PAGE_PROBLEMS[pr.code].label)).join(", ")}</p> : <p className="text-helper text-success">{t("Looks good")}</p>)}
                    {step === "drafts" && !busy && (
                      <>
                        <div className="flex flex-wrap gap-1">
                          <SmallButton onClick={() => void run(() => makeDraft(i, job?.problems?.length ? avoidFor(job.problems) : undefined))} icon={<RefreshCw size={12} />}>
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
                            <input value={changeText[i] ?? ""} onChange={(e) => setChangeText((c) => ({ ...c, [i]: e.target.value }))} maxLength={300} placeholder={t("Change: e.g. give the hare a short tail")} className={cn(select, "h-8 min-w-0 flex-1 text-helper")} aria-label={t("Change in words")} />
                            <button type="submit" aria-label={t("Change in words")} disabled={!changeText[i]?.trim()} className="flex h-8 w-8 items-center justify-center rounded-row-sm text-accent hover:bg-inset disabled:opacity-40">
                              <Wand2 size={14} />
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {step === "drafts" && <Toggle checked={narrate} onChange={setNarrate} label={t("Narration: the story read aloud, opened from a QR code at the back of the book")} />}
            {error && <p className="text-helper text-error">{error}</p>}
            {madeBookId && (
              <Button variant="primary" onClick={() => onCreated(madeBookId)} icon={<BookOpen size={14} />}>
                {t("Open the book")}
              </Button>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="ghost" disabled={busy || step === "saving"} onClick={() => setStep(step === "drafts" ? "cast" : "drafts")}>
                {t("Back")}
              </Button>
              {busy ? (
                <Button variant="secondary" onClick={() => (stopRef.current = true)}>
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
                  {step === "drafts" && (
                    <Button variant="secondary" disabled={drawnCount === 0} onClick={() => void finishAll()} icon={<Sparkles size={14} />}>
                      {t("Finish in high quality ({n} AI images)", { n: pageNumbers.filter((i) => drafts[i] && !finals[i]).length })}
                    </Button>
                  )}
                  <Button variant="primary" disabled={!drafts[COVER] || drawnCount < 2} onClick={() => void build()} icon={<BookOpen size={14} />}>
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

function StatusIcon({ status }: { status?: Status }) {
  if (status === "done") return <CheckCircle2 size={15} className="shrink-0 text-success" />;
  if (status === "failed") return <XCircle size={15} className="shrink-0 text-error" />;
  if (status === "running") return <Loader2 size={15} className="shrink-0 animate-spin text-accent" />;
  return <Circle size={15} className="shrink-0 text-ink-muted" />;
}
