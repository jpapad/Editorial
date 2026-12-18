"use client";

import { useEffect, useRef, useState } from "react";
import { Clapperboard, Download, Loader2, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import { useT } from "@/lib/i18n";
import { recordBookVideo, videoSupported } from "@/lib/bookVideo";
import type { VideoFrame } from "@/utils/bookVideo";

interface BookVideoDialogProps {
  title: string;
  frames: VideoFrame[];
  /** Renders the pages the frames use (by page index). */
  renderPages: (indices: number[]) => Promise<Record<number, string>>;
  bleed: { x: number; y: number };
  fileStem: string;
  onClose: () => void;
}

/**
 * "Video (read aloud)": the book as a video for YouTube, a shop page or a
 * phone — each page with a slow zoom, the story read by a Google voice.
 * Made in this browser (free); it plays through once while recording.
 */
export default function BookVideoDialog({ title, frames, renderPages, bleed, fileStem, onClose }: BookVideoDialogProps) {
  const t = useT();
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ url: string; ext: string; voiced: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef({ stop: false });
  const busy = progress !== null && !result;
  const supported = videoSupported();

  useEffect(() => () => {
    stop.current.stop = true;
  }, []);
  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  async function make() {
    setError(null);
    setResult(null);
    stop.current = { stop: false };
    setProgress(0);
    try {
      const images = await renderPages([...new Set(frames.flatMap((f) => f.pages))]);
      const out = await recordBookVideo({ frames, images, bleed }, setProgress, stop.current);
      setResult({ url: URL.createObjectURL(out.blob), ext: out.ext, voiced: out.voiced });
    } catch (err) {
      setProgress(null);
      if (!stop.current.stop) setError(err instanceof Error ? err.message : t("The video couldn't be made."));
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="video-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && !busy && onClose()} className="flex w-[560px] max-w-full flex-col gap-4 rounded-panel bg-panel p-6 shadow-panel">
        <div className="flex items-center justify-between">
          <p id="video-title" className="flex items-center gap-2 text-modal-title font-semibold tracking-[-0.02em] text-ink">
            <Clapperboard size={19} aria-hidden />
            {t("Video (read aloud)")}
          </p>
          <button type="button" aria-label={t("Close")} onClick={onClose} disabled={busy} className="flex h-8 w-8 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
            <X size={16} />
          </button>
        </div>
        {frames.length === 0 ? (
          <p className="text-body text-ink-secondary">{t("This book has no story words to read. The video is made from story pages (picture books and story books).")}</p>
        ) : !supported ? (
          <p className="text-body text-ink-secondary">{t("This browser can't record video. Try Chrome, Edge or Safari on a computer.")}</p>
        ) : (
          <>
            <p className="text-body text-ink-secondary">{t("{n} scenes from “{title}”, each with a slow zoom, read aloud by a natural voice. Made in this browser, free — keep this tab open while it plays through once.", { n: frames.length, title })}</p>
            {progress !== null && !result && (
              <div className="flex flex-col gap-1.5">
                <div className="h-2 overflow-hidden rounded-pill bg-inset" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={t("Recording")}>
                  <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
                <p className="flex items-center gap-1.5 text-helper text-ink-secondary">
                  <Loader2 size={12} className="animate-spin" /> {progress < 0.15 ? t("Preparing the pages and voices…") : t("Recording… {p}%", { p: Math.round(progress * 100) })}
                </p>
              </div>
            )}
            {result && (
              <>
                <video src={result.url} controls className="w-full rounded-row-sm bg-black" aria-label={t("The video")} />
                {!result.voiced && <p className="text-helper text-warning">{t("Made without narration: the read-aloud voices aren't set up (Cloud Text-to-Speech).")}</p>}
              </>
            )}
            {error && <p className="text-helper text-error">{error}</p>}
            <div className="flex justify-end gap-2">
              {busy ? (
                <Button variant="secondary" onClick={() => (stop.current.stop = true)}>
                  {t("Stop")}
                </Button>
              ) : result ? (
                <>
                  <Button variant="ghost" onClick={() => void make()}>
                    {t("Make it again")}
                  </Button>
                  <a href={result.url} download={`${fileStem}.${result.ext}`} className="inline-flex items-center gap-1.5 rounded-pill bg-accent px-4 py-2 text-body font-semibold text-white outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">
                    <Download size={14} /> {t("Download the video")}
                  </a>
                </>
              ) : (
                <Button variant="primary" onClick={() => void make()} icon={<Clapperboard size={14} />}>
                  {t("Make the video")}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
