"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Headphones, Loader2, Pause, Play } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cn } from "@/utils/cn";
import { AUDIO_BUCKET, manifestPath, parseManifest, validListenIds, type NarrationManifest } from "@/utils/narration";

const STORAGE = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");

/**
 * The page a printed book's QR code opens: the story read aloud, page by
 * page, with the words on screen — big buttons for small hands, and it
 * carries on to the next page by itself.
 */
export default function ListenBook() {
  const t = useT();
  const params = useParams<{ owner: string; book: string }>();
  const [book, setBook] = useState<NarrationManifest | null>(null);
  const valid = validListenIds(params.owner, params.book) && Boolean(STORAGE);
  const [loaded, setLoaded] = useState<"loading" | "ready" | "missing">("loading");
  const state = valid ? loaded : "missing";
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (!valid) return;
    fetch(`${STORAGE}/storage/v1/object/public/${AUDIO_BUCKET}/${manifestPath(params.owner, params.book)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((raw) => {
        const m = parseManifest(raw, STORAGE);
        setBook(m);
        setLoaded(m ? "ready" : "missing");
        if (m) document.title = m.title;
      })
      .catch(() => setLoaded("missing"));
  }, [valid, params.owner, params.book]);

  const page = book?.pages[index];

  function go(to: number, play = playing) {
    if (!book) return;
    const next = Math.max(0, Math.min(book.pages.length - 1, to));
    setIndex(next);
    const audio = audioRef.current;
    if (!audio) return;
    audio.src = book.pages[next].audio;
    if (play) void audio.play().catch(() => setPlaying(false));
  }

  function toggle() {
    const audio = audioRef.current;
    if (!audio || !page) return;
    if (playing) {
      audio.pause();
      return;
    }
    if (!audio.src) audio.src = page.audio;
    void audio.play().catch(() => setPlaying(false));
  }

  if (state !== "ready" || !book || !page) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        {state === "loading" ? <Loader2 size={28} className="animate-spin text-accent" /> : <Headphones size={32} className="text-ink-muted" />}
        {state === "missing" && <p className="max-w-sm text-body text-ink-secondary">{t("This story can't be found. It may have been removed.")}</p>}
      </main>
    );
  }

  const button = "flex items-center justify-center rounded-pill outline-none focus-visible:ring-4 focus-visible:ring-accent disabled:opacity-30";
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center gap-6 px-6 py-10 text-center" lang={book.lang}>
      <p className="flex items-center gap-2 font-pw-mono text-mono uppercase tracking-[0.09em] text-spark">
        <Headphones size={14} aria-hidden /> {t("Listen to the story")}
      </p>
      <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink">{book.title}</h1>
      <p className="min-h-[7.5rem] text-[22px] leading-relaxed text-ink" aria-live="polite">
        {page.text}
      </p>
      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          if (index < book.pages.length - 1) go(index + 1, true);
          else setPlaying(false);
        }}
        preload="auto"
      />
      <div className="flex items-center gap-5">
        <button type="button" aria-label={t("Previous page")} onClick={() => go(index - 1)} disabled={index === 0} className={cn(button, "h-14 w-14 bg-inset text-ink")}>
          <ChevronLeft size={28} />
        </button>
        <button type="button" aria-label={playing ? t("Pause") : t("Play")} onClick={toggle} className={cn(button, "h-24 w-24 bg-accent text-white shadow-toolbar")}>
          {playing ? <Pause size={40} fill="currentColor" /> : <Play size={40} fill="currentColor" className="ml-1.5" />}
        </button>
        <button type="button" aria-label={t("Next page")} onClick={() => go(index + 1)} disabled={index === book.pages.length - 1} className={cn(button, "h-14 w-14 bg-inset text-ink")}>
          <ChevronRight size={28} />
        </button>
      </div>
      <p className="font-pw-mono text-mono text-ink-muted">
        {index + 1} / {book.pages.length}
      </p>
    </main>
  );
}
