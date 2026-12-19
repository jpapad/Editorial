"use client";

import { variationSubjects } from "@/utils/bookTools";
import { useRef, useState, type ChangeEvent } from "react";
import { cn } from "@/utils/cn";
import { Camera, CheckCircle2, Circle, Loader2, ScanLine, ScrollText, ShieldCheck, Sparkles, Wand2, X, XCircle } from "lucide-react";
import Card from "@/components/studio/ui/Card";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import Slider from "@/components/studio/ui/Slider";
import Toggle from "@/components/studio/ui/Toggle";
import AiGeneratePanel from "@/components/studio/editor/AiGeneratePanel";
import { cleanSketchImage } from "@/components/studio/editor/sketchCleanup";
import type { StampFilter } from "@/types/editor";
import { aiErrorText, useT } from "@/lib/i18n";
import { useAiUsage } from "@/lib/aiUsage";
import { checkPicture, editPicture, imageSize, makeBookPicture, toPngDataUrl } from "@/lib/lineArt";
import ArtOptions, { pictureNote, styleFor, useArtOptions } from "@/components/studio/screens/ArtOptions";
import { fixFor, PAGE_PROBLEMS, type PageProblem } from "@/lib/pageProblems";
import type { AgeValue } from "@/lib/imageInput";
import { autoVectorizeOn, setAutoVectorize } from "@/lib/vectorizeImage";
import { PHOTO_TO_LINE_ART_ENABLED } from "@/lib/features";
import type { ImageSize } from "@/utils/imagePages";

const MAX_SERIES = 12;

export type { ImageSize } from "@/utils/imagePages";

export interface AiStudioPanelProps {
  onClose: () => void;
  onPickStamp: (src: string, options?: { naturalSize?: ImageSize; filter?: StampFilter; threshold?: number }) => void;
  /** Adds the image to the current page, scaled to fill the safe area. */
  onPlaceFullPage: (src: string, size: ImageSize) => void;
  /** Called once before a series starts (one undo step for the whole series). */
  onSeriesStart: () => void;
  /** Appends one new page holding the image (and an optional caption). */
  onAppendImagePage: (src: string, size: ImageSize, caption?: string) => void;
  /** What the AI picture on the current page shows — offers "more like this". */
  currentSubject?: string;
  /** The one selected picture on the page, if any — offered as the series' character reference. */
  selectedPictureSrc?: string;
  /** Opens "Page from instructions". */
  onOpenInstructions?: () => void;
  /** The book's age group (Inspector): line weight and detail of new pictures. */
  ageGroup?: AgeValue;
  /** The one selected picture, to change in words or check. */
  selectedPicture?: { id: string; src: string; label?: string };
  /** The current page is a color page: pictures are full color, not outlines. */
  pageInColor?: boolean;
  /** Swaps the selected picture's image, keeping its place (one undo step). */
  onReplaceSelected?: (id: string, src: string, size: ImageSize) => void;
  /** Every page's main picture, for the whole-book check. */
  bookPictures?: () => BookPictureRef[];
  /** Shows a page with that picture selected. */
  onShowPicture?: (pageId: string, objectId: string) => void;
  /** Swaps a picture's image on any page (the whole-book check's "Fix"). */
  onReplaceOnPage?: (pageId: string, objectId: string, src: string, size: ImageSize) => void;
}

export interface BookPictureRef {
  pageId: string;
  pageLabel: string;
  objectId: string;
  src: string;
  label?: string;
  inColor: boolean;
}

type SeriesItem = { subject: string; status: "queued" | "running" | "done" | "failed"; error?: string; note?: string };

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}


/** Photo of a drawing → clean black line art (sketchCleanup.ts). Runs entirely in the browser. */
function SketchCleanupSection({ onPickStamp, onPlaceFullPage }: Pick<AiStudioPanelProps, "onPickStamp" | "onPlaceFullPage">) {
  const t = useT();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState(0.12);
  const [bolder, setBolder] = useState(true);
  const [result, setResult] = useState<{ dataUrl: string; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function process(src: string, opts: { sensitivity: number; bolder: boolean }) {
    setBusy(true);
    setError(null);
    try {
      const cleaned = await cleanSketchImage(src, opts);
      setResult(cleaned);
      if (!cleaned) setError(t("No lines found — try a lower sensitivity, or a photo with more contrast."));
    } catch {
      setError(t("That image couldn't be read. Try a JPG or PNG photo."));
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const src = await readFileAsDataUrl(file);
    setSource(src);
    void process(src, { sensitivity, bolder });
  }

  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <ScanLine size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("Clean up a sketch photo")}</p>
      </div>
      <p className="text-helper text-ink-muted">{t("Snap a photo of a drawing on paper. Shadows and paper texture are removed, leaving black lines ready to color.")}</p>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
      <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
        {source ? t("Choose another photo") : t("Choose photo")}
      </Button>

      {source && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="flex flex-col gap-1">
              <MetaLabel>{t("Photo")}</MetaLabel>
              <div className="aspect-square rounded-row-sm border border-hairline bg-inset bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url(${source})` }} />
            </div>
            <div className="flex flex-col gap-1">
              <MetaLabel>{t("Line art")}</MetaLabel>
              <div className="relative aspect-square rounded-row-sm border border-hairline bg-white bg-contain bg-center bg-no-repeat" style={result ? { backgroundImage: `url(${result.dataUrl})` } : undefined}>
                {busy && <Loader2 size={18} className="absolute inset-0 m-auto animate-spin text-ink-muted" />}
              </div>
            </div>
          </div>
          <Slider
            layout="stacked"
            label={t("Sensitivity")}
            valueLabel={t(sensitivity < 0.08 ? "More lines" : sensitivity > 0.18 ? "Dark only" : "Balanced")}
            min={0.03}
            max={0.3}
            step={0.01}
            value={sensitivity}
            onChange={(v) => {
              setSensitivity(v);
              void process(source, { sensitivity: v, bolder });
            }}
          />
          <Toggle
            checked={bolder}
            onChange={(v) => {
              setBolder(v);
              void process(source, { sensitivity, bolder: v });
            }}
            label={t("Bolder lines")}
          />
          {error && <p className="text-helper text-error">{error}</p>}
          <div className="flex gap-1.5">
            <Button variant="primary" size="sm" className="flex-1" disabled={!result || busy} onClick={() => result && onPlaceFullPage(result.dataUrl, result)}>
              {t("Fill page")}
            </Button>
            <Button variant="secondary" size="sm" className="flex-1" disabled={!result || busy} onClick={() => result && onPickStamp(result.dataUrl, { naturalSize: result })}>
              {t("As stamp")}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

/** Downscale a photo in the browser before upload: phone photos are many MB; the AI needs ~1500px at most. */
async function downscaleForUpload(src: string, max = 1536): Promise<string> {
  const img = new window.Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * k);
  canvas.height = Math.round(img.naturalHeight * k);
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88);
}

/**
 * Any photo (a pet, a child, a toy) redrawn as a coloring page by AI
 * (/api/photo-to-line-art). The result goes through the same cleanup as a
 * sketch photo so it lands as pure black lines on transparent.
 */
function PhotoToPageSection({ onPickStamp, onPlaceFullPage, onUsed }: Pick<AiStudioPanelProps, "onPickStamp" | "onPlaceFullPage"> & { onUsed: () => void }) {
  const t = useT();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<{ dataUrl: string; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setSource(await readFileAsDataUrl(file));
    setResult(null);
    setError(null);
  }

  async function run() {
    if (!source || busy) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await downscaleForUpload(source);
      const response = await fetch("/api/photo-to-line-art", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photo, note: note.trim() || undefined }) });
      const body = (await response.json().catch(() => null)) as { dataUri?: string; error?: string } | null;
      if (!response.ok || !body?.dataUri) throw new Error(aiErrorText(t, response.status, body?.error ?? `HTTP ${response.status}`));
      const cleaned = await cleanSketchImage(body.dataUri, { sensitivity: 0.1, bolder: false });
      setResult(cleaned ?? { dataUrl: body.dataUri, ...(await imageSize(body.dataUri)) });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Generation failed"));
    } finally {
      onUsed();
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <Camera size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("Photo to coloring page (AI)")}</p>
      </div>
      <p className="text-helper text-ink-muted">{t("Turn any photo — a pet, a toy, a family picture — into a page to color. The photo is sent to OpenAI to redraw it.")}</p>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
      <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
        {source ? t("Choose another photo") : t("Choose photo")}
      </Button>
      {source && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="aspect-square rounded-row-sm border border-hairline bg-inset bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url(${source})` }} />
            <div className="relative aspect-square rounded-row-sm border border-hairline bg-white bg-contain bg-center bg-no-repeat" style={result ? { backgroundImage: `url(${result.dataUrl})` } : undefined}>
              {busy && <Loader2 size={18} className="absolute inset-0 m-auto animate-spin text-ink-muted" />}
            </div>
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder={t("Optional note, e.g. “leave out the background”")}
            className="rounded-row-sm border border-hairline px-2.5 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          />
          {error && <p className="text-helper text-error">{error}</p>}
          {result ? (
            <div className="flex gap-1.5">
              <Button variant="primary" size="sm" className="flex-1" onClick={() => onPlaceFullPage(result.dataUrl, result)}>
                {t("Fill page")}
              </Button>
              <Button variant="secondary" size="sm" className="flex-1" onClick={() => onPickStamp(result.dataUrl, { naturalSize: result })}>
                {t("As stamp")}
              </Button>
            </div>
          ) : (
            <Button variant="dark" size="sm" icon={busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} disabled={busy} onClick={() => void run()}>
              {busy ? t("Drawing… (up to a minute)") : t("Make coloring page")}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * One AI page per subject, in a shared theme — e.g. theme "Ancient Greece",
 * subjects "Parthenon / Athena's owl / a trireme". Requests run one at a
 * time so each page lands as soon as it's ready and one failure doesn't
 * sink the rest.
 */
const CHARACTER_KEY = "pagewright-series-character";

function SeriesSection({ onSeriesStart, onAppendImagePage, onUsed, currentSubject, selectedPictureSrc, ageGroup }: Pick<AiStudioPanelProps, "onSeriesStart" | "onAppendImagePage" | "currentSubject" | "selectedPictureSrc" | "ageGroup"> & { onUsed: () => void }) {
  const t = useT();
  const [theme, setTheme] = useState("");
  // The book's recurring character: described (remembered on this device) and, optionally, shown.
  const [character, setCharacter] = useState(() => {
    try {
      return localStorage.getItem(CHARACTER_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [characterRef, setCharacterRef] = useState<string | null>(null);
  const [subjects, setSubjects] = useState("");
  const [captions, setCaptions] = useState(false);
  const [items, setItems] = useState<SeriesItem[] | null>(null);
  const [running, setRunning] = useState(false);
  const [art, setArt] = useArtOptions();
  const stopRef = useRef(false);

  const list = subjects
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_SERIES);

  async function run() {
    if (list.length === 0 || running) return;
    stopRef.current = false;
    setRunning(true);
    const queue: SeriesItem[] = list.map((subject) => ({ subject, status: "queued" }));
    setItems(queue);
    onSeriesStart();
    const update = (i: number, patch: Partial<SeriesItem>) => setItems((prev) => prev && prev.map((it, j) => (j === i ? { ...it, ...patch } : it)));

    // With no character picture, the series' first page sets the style for the rest.
    let styleRef: string | undefined;
    for (let i = 0; i < queue.length; i++) {
      if (stopRef.current) break;
      update(i, { status: "running" });
      try {
        const picture = await makeBookPicture(queue[i].subject, theme, t, { character, characterRef: characterRef ?? undefined, styleRef: characterRef ? undefined : styleRef, quality: art.quality, age: ageGroup, check: art.check, styleSpec: styleFor(art, "lineart") });
        if (art.sameStyle && !characterRef && !styleRef) styleRef = picture.styleSource ?? undefined;
        onAppendImagePage(picture.src, picture.size, captions ? queue[i].subject : undefined);
        update(i, { status: "done", note: pictureNote(t, picture) });
      } catch (err) {
        update(i, { status: "failed", error: err instanceof Error ? err.message : t("Generation failed") });
      }
      onUsed();
    }
    setRunning(false);
  }

  const done = items?.filter((i) => i.status === "done").length ?? 0;

  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <Sparkles size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("Generate a page series")}</p>
      </div>
      <p className="text-helper text-ink-muted">{t("One new page per subject, all in the same theme and style.")}</p>
      {currentSubject && !running && (
        <Button variant="secondary" size="sm" icon={<Sparkles size={13} />} onClick={() => setSubjects(variationSubjects(currentSubject, 5).join("\n"))}>
          {t("5 more like this page")}
        </Button>
      )}
      <input
        value={theme}
        onChange={(e) => setTheme(e.target.value)}
        placeholder={t("Theme, e.g. Ancient Greece")}
        className="rounded-row-sm border border-hairline px-2.5 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      />
      <input
        value={character}
        onChange={(e) => {
          setCharacter(e.target.value);
          try {
            localStorage.setItem(CHARACTER_KEY, e.target.value);
          } catch {
            // not remembered in private mode
          }
        }}
        maxLength={400}
        placeholder={t("Main character (optional), e.g. a small round bear with a striped scarf")}
        aria-label={t("Main character")}
        className="rounded-row-sm border border-hairline px-2.5 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      />
      {characterRef ? (
        <div className="flex items-center gap-2 rounded-row-sm bg-inset-alt p-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element -- the chosen character picture (data URL) */}
          <img src={characterRef} alt={t("Character picture")} className="h-12 w-12 rounded-row-sm bg-white object-contain" />
          <p className="flex-1 text-helper text-ink-secondary">{t("Every page is drawn from this picture.")}</p>
          <button type="button" aria-label={t("Remove the character picture")} onClick={() => setCharacterRef(null)} className="flex h-7 w-7 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent">
            <X size={13} />
          </button>
        </div>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          disabled={!selectedPictureSrc || running}
          title={selectedPictureSrc ? undefined : t("Select a picture on the page first")}
          onClick={() => selectedPictureSrc && void toPngDataUrl(selectedPictureSrc).then(setCharacterRef)}
        >
          {t("Use the selected picture as the character")}
        </Button>
      )}
      <textarea
        value={subjects}
        onChange={(e) => setSubjects(e.target.value)}
        rows={5}
        placeholder={t("One subject per line, e.g.\nthe Parthenon\nAthena's owl\na trireme at sea")}
        className="resize-y rounded-row-sm border border-hairline px-2.5 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      />
      <ArtOptions value={art} onChange={setArt} showSameStyle={!characterRef} compact output="lineart" />
      <div className="flex items-center justify-between">
        <Toggle checked={captions} onChange={setCaptions} label={t("Caption each page")} />
        <MetaLabel>
          {list.length}/{MAX_SERIES}
        </MetaLabel>
      </div>
      {running ? (
        <Button variant="secondary" size="sm" onClick={() => (stopRef.current = true)}>
          {t("Stop after this page")}
        </Button>
      ) : (
        <Button variant="dark" size="sm" icon={<Sparkles size={13} />} disabled={list.length === 0} onClick={() => void run()}>
          {list.length === 1 ? t("Generate 1 page") : list.length ? t("Generate {n} pages", { n: list.length }) : t("Generate pages")}
        </Button>
      )}

      {items && (
        <div className="flex flex-col gap-1">
          <MetaLabel>
            {t("{done} of {total} added", { done, total: items.length })}
          </MetaLabel>
          <ul className="flex flex-col gap-1">
            {items.map((it, i) => (
              <li key={i} className="flex items-start gap-1.5 text-helper text-ink-secondary">
                {it.status === "done" ? (
                  <CheckCircle2 size={13} className="mt-px shrink-0 text-success" />
                ) : it.status === "failed" ? (
                  <XCircle size={13} className="mt-px shrink-0 text-error" />
                ) : it.status === "running" ? (
                  <Loader2 size={13} className="mt-px shrink-0 animate-spin text-accent" />
                ) : (
                  <Circle size={13} className="mt-px shrink-0 text-ink-muted" />
                )}
                <span className="min-w-0">
                  {it.subject}
                  {it.error && <span className="block text-error">{it.error}</span>}
                  {it.note && <span className="block text-ink-muted">{it.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

const QUICK_CHANGES: { label: string; instruction: string }[] = [
  { label: "Thicker lines", instruction: "Make every outline thicker and bolder." },
  { label: "Simpler", instruction: PAGE_PROBLEMS.too_detailed.fix! },
  { label: "No shading", instruction: PAGE_PROBLEMS.shading.fix! },
  { label: "No text", instruction: PAGE_PROBLEMS.text.fix! },
];

/** Problems as one line of translated labels. */
function problemList(t: ReturnType<typeof useT>, problems: PageProblem[]) {
  return problems.map((p) => t(PAGE_PROBLEMS[p.code].label)).join(", ");
}

/**
 * The selected picture changed in words ("put a hat on the cat") — Nano
 * Banana keeps the rest of it — or looked at by the AI check, whose
 * problems can be mended the same way.
 */
function ChangePictureSection({ selected, inColor, onReplace, onUsed }: { selected?: AiStudioPanelProps["selectedPicture"]; inColor: boolean; onReplace?: AiStudioPanelProps["onReplaceSelected"]; onUsed: () => void }) {
  const t = useT();
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"change" | "check" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [problems, setProblems] = useState<PageProblem[] | null>(null);
  const [forId, setForId] = useState<string | undefined>(selected?.id);
  // Another picture selected: what was said about the last one no longer applies.
  if (forId !== selected?.id) {
    setForId(selected?.id);
    setProblems(null);
    setMessage(null);
  }
  const style = inColor ? "color" : "lineart";

  async function change(text: string) {
    if (!selected || !onReplace || !text.trim() || busy) return;
    setBusy("change");
    setMessage(null);
    try {
      const { src, size } = await editPicture(selected.src, text.trim(), t, { style });
      onReplace(selected.id, src, size);
      setProblems(null);
      setMessage({ tone: "ok", text: t("Changed. Ctrl+Z brings the old picture back.") });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t("The change failed") });
    } finally {
      setBusy(null);
      onUsed();
    }
  }

  async function check() {
    if (!selected || busy) return;
    setBusy("check");
    setMessage(null);
    const found = await checkPicture(selected.src, { style, subject: selected.label });
    setBusy(null);
    if (found === null) setMessage({ tone: "error", text: t("The AI check isn't available right now.") });
    else if (found.length === 0) setMessage({ tone: "ok", text: t("Looks fine: no problems found.") });
    setProblems(found && found.length ? found : null);
  }

  const fix = problems ? fixFor(problems) : null;
  return (
    <section aria-label={t("Change the picture with words")}>
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <Wand2 size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("Change the picture with words")}</p>
      </div>
      {!selected ? (
        <p className="text-helper text-ink-muted">{t("Select a picture on the page, then say what to change — the rest of it stays as it is.")}</p>
      ) : (
        <>
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            maxLength={500}
            aria-label={t("What to change")}
            placeholder={t("e.g. put a party hat on the cat")}
            className="resize-y rounded-row-sm border border-hairline px-2.5 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          />
          {!inColor && (
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("Quick changes")}>
              {QUICK_CHANGES.map((q) => (
                <button key={q.label} type="button" onClick={() => setInstruction(q.instruction)} className="rounded-pill border border-hairline px-2 py-0.5 text-helper text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
                  {t(q.label)}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-1.5">
            <Button variant="dark" size="sm" className="flex-1" icon={busy === "change" ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} disabled={!instruction.trim() || busy !== null} onClick={() => void change(instruction)}>
              {busy === "change" ? t("Changing…") : t("Change it")}
            </Button>
            <Button variant="secondary" size="sm" icon={busy === "check" ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />} disabled={busy !== null} onClick={() => void check()}>
              {t("Check")}
            </Button>
          </div>
          <p className="text-helper text-ink-muted">{t("1 AI credit a change; the check is free.")}</p>
          {problems && (
            <div className="flex flex-col gap-1.5 rounded-row-sm bg-inset-alt p-2">
              <p className="text-helper font-semibold text-ink">{t("Found: {problems}", { problems: problemList(t, problems) })}</p>
              <ul className="flex flex-col gap-0.5 text-helper text-ink-secondary">
                {problems.filter((p) => p.note).map((p) => (
                  <li key={p.code}>{p.note}</li>
                ))}
              </ul>
              {fix ? (
                <Button variant="primary" size="sm" icon={<Wand2 size={13} />} disabled={busy !== null} onClick={() => void change(fix)}>
                  {t("Fix it")}
                </Button>
              ) : (
                <p className="text-helper text-ink-muted">{t("This one needs a new drawing: generate the page again.")}</p>
              )}
            </div>
          )}
        </>
      )}
      {message && <p className={cn("text-helper", message.tone === "error" ? "text-error" : message.tone === "ok" ? "text-success" : "text-ink-muted")}>{message.text}</p>}
    </Card>
    </section>
  );
}

type BookCheckRow = BookPictureRef & { status: "queued" | "running" | "ok" | "problems" | "skipped" | "fixing" | "fixed"; problems?: PageProblem[]; error?: string };

/** The AI check over every page's main picture, with a way to each problem and a "Fix" for those an edit can mend. */
function CheckBookSection({ bookPictures, onShowPicture, onReplaceOnPage, ageGroup, onUsed }: Pick<AiStudioPanelProps, "bookPictures" | "onShowPicture" | "onReplaceOnPage" | "ageGroup"> & { onUsed: () => void }) {
  const t = useT();
  const [rows, setRows] = useState<BookCheckRow[] | null>(null);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  if (!bookPictures) return null;

  const patch = (i: number, p: Partial<BookCheckRow>) => setRows((prev) => prev && prev.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function run() {
    if (!bookPictures || running) return;
    const list: BookCheckRow[] = bookPictures().map((p) => ({ ...p, status: "queued" }));
    setRows(list);
    setRunning(true);
    stopRef.current = false;
    for (let i = 0; i < list.length; i++) {
      if (stopRef.current) break;
      patch(i, { status: "running" });
      const found = await checkPicture(list[i].src, { style: list[i].inColor ? "color" : "lineart", subject: list[i].label, age: ageGroup });
      patch(i, found === null ? { status: "skipped" } : found.length ? { status: "problems", problems: found } : { status: "ok" });
      if (found === null && i === 0) break; // the check isn't available at all: don't knock on every page
    }
    setRunning(false);
  }

  async function fix(i: number, row: BookCheckRow) {
    const text = row.problems ? fixFor(row.problems) : null;
    if (!text || !onReplaceOnPage) return;
    patch(i, { status: "fixing", error: undefined });
    try {
      const { src, size } = await editPicture(row.src, text, t, { style: row.inColor ? "color" : "lineart" });
      onReplaceOnPage(row.pageId, row.objectId, src, size);
      patch(i, { status: "fixed", src });
    } catch (err) {
      patch(i, { status: "problems", error: err instanceof Error ? err.message : t("The change failed") });
    } finally {
      onUsed();
    }
  }

  const checked = rows?.filter((r) => r.status !== "queued" && r.status !== "running").length ?? 0;
  const flagged = rows?.filter((r) => r.status === "problems" || r.status === "fixing" || r.status === "fixed") ?? [];
  const unavailable = rows?.some((r) => r.status === "skipped") && !rows.some((r) => r.status === "ok" || r.status === "problems");

  return (
    <section aria-label={t("AI check of the whole book")}>
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <ShieldCheck size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("AI check of the whole book")}</p>
      </div>
      <p className="text-helper text-ink-muted">{t("Looks at every page's picture for gray shading, text, cut-off subjects and drawing mistakes. Free.")}</p>
      {running ? (
        <Button variant="secondary" size="sm" onClick={() => (stopRef.current = true)}>
          {t("Stop the check")} ({checked}/{rows?.length ?? 0})
        </Button>
      ) : (
        <Button variant="dark" size="sm" icon={<ShieldCheck size={13} />} onClick={() => void run()}>
          {t("Check the book")}
        </Button>
      )}
      {unavailable && <p className="text-helper text-error">{t("The AI check isn't available right now.")}</p>}
      {rows && !running && !unavailable && flagged.length === 0 && <p className="text-helper text-success">{t("All {n} pictures look fine.", { n: checked })}</p>}
      {flagged.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-label={t("Pages with problems")}>
          {rows!.map((r, i) =>
            r.status === "problems" || r.status === "fixing" || r.status === "fixed" ? (
              <li key={`${r.pageId}-${r.objectId}`} className="flex flex-col gap-1 rounded-row-sm bg-inset-alt p-2 text-helper">
                <span className="font-semibold text-ink">
                  {r.pageLabel}: {r.status === "fixed" ? t("fixed") : problemList(t, r.problems ?? [])}
                </span>
                {r.error && <span className="text-error">{r.error}</span>}
                <span className="flex gap-1.5">
                  <Button variant="ghost" size="sm" onClick={() => onShowPicture?.(r.pageId, r.objectId)}>
                    {t("Show")}
                  </Button>
                  {r.status !== "fixed" && r.problems && fixFor(r.problems) && (
                    <Button variant="secondary" size="sm" icon={r.status === "fixing" ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} disabled={r.status === "fixing"} onClick={() => void fix(i, r)}>
                      {t("Fix it")}
                    </Button>
                  )}
                </span>
              </li>
            ) : null
          )}
        </ul>
      )}
    </Card>
    </section>
  );
}

/** New AI pictures traced to vector on arrival (per device; on by default). */
function AutoVectorizeToggle() {
  const t = useT();
  const [on, setOn] = useState(autoVectorizeOn);
  return (
    <div className="shrink-0 px-1">
      <Toggle
        checked={on}
        onChange={(next) => {
          setAutoVectorize(next);
          setOn(next);
        }}
        label={t("Sharp vector lines for AI pictures")}
      />
      <p className="mt-1 text-helper text-ink-muted">{t("Traced as they arrive: crisp at any print size, and the line checks can read them.")}</p>
    </div>
  );
}

/** The tool rail's AI panel: sketch cleanup, AI page series and single AI stamps, in the right-hand column. */
/** "12 of 20 AI credits left this month" — hidden until the usage migration exists. */
export default function AiStudioPanel(props: AiStudioPanelProps) {
  const t = useT();
  const { usage, refresh } = useAiUsage();
  return (
    <aside className="absolute bottom-[18px] right-[18px] top-[106px] flex w-[264px] flex-col gap-3.5 overflow-y-auto pb-1">
      <div className="flex shrink-0 items-center justify-between px-1">
        <MetaLabel>{t("AI & import")}</MetaLabel>
        <button
          type="button"
          aria-label={t("Close AI panel")}
          onClick={props.onClose}
          className="flex h-7 w-7 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X size={14} />
        </button>
      </div>
      {usage && (
        <p className={cn("shrink-0 px-1 text-helper", usage.limit !== null && usage.used >= usage.limit ? "text-error" : "text-ink-muted")}>
          {usage.limit === null ? t("AI: unlimited (supervisor)") : t("{left} of {limit} AI credits left this month", { left: Math.max(0, usage.limit - usage.used), limit: usage.limit })}
        </p>
      )}
      {props.onOpenInstructions && (
        <Card className="flex shrink-0 flex-col gap-2 p-4">
          <div className="flex items-center gap-2">
            <ScrollText size={15} className="text-accent" />
            <p className="text-card-title font-semibold text-ink">{t("Page from instructions")}</p>
          </div>
          <p className="text-helper text-ink-muted">{t("Describe a page in your own words; it's made exactly as written.")}</p>
          <Button variant="primary" size="sm" icon={<ScrollText size={13} />} onClick={props.onOpenInstructions}>
            {t("Write instructions")}
          </Button>
        </Card>
      )}
      <AutoVectorizeToggle />
      <div className="shrink-0">
        <SketchCleanupSection onPickStamp={props.onPickStamp} onPlaceFullPage={props.onPlaceFullPage} />
      </div>
      {/* Photo to coloring page: temporarily off for privacy (lib/features.ts). */}
      {PHOTO_TO_LINE_ART_ENABLED && (
        <div className="shrink-0">
          <PhotoToPageSection onPickStamp={props.onPickStamp} onPlaceFullPage={props.onPlaceFullPage} onUsed={refresh} />
        </div>
      )}
      <div className="shrink-0">
        <ChangePictureSection selected={props.selectedPicture} inColor={Boolean(props.pageInColor)} onReplace={props.onReplaceSelected} onUsed={refresh} />
      </div>
      <div className="shrink-0">
        <SeriesSection onSeriesStart={props.onSeriesStart} onAppendImagePage={props.onAppendImagePage} onUsed={refresh} currentSubject={props.currentSubject} selectedPictureSrc={props.selectedPictureSrc} ageGroup={props.ageGroup} />
      </div>
      <div className="shrink-0">
        <CheckBookSection bookPictures={props.bookPictures} onShowPicture={props.onShowPicture} onReplaceOnPage={props.onReplaceOnPage} ageGroup={props.ageGroup} onUsed={refresh} />
      </div>
      <Card className="shrink-0 p-4">
        <AiGeneratePanel onPickStamp={props.onPickStamp} onUsed={refresh} />
      </Card>
    </aside>
  );
}
