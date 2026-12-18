// A picture book as a short video: which pages become frames, what is read
// over each, and how long each stays. Pure; lib/bookVideo.ts records it.

import type { BookPage, StampData, TextData } from "@/types/editor";
import { narrationPages } from "@/utils/narration";

export interface VideoFrame {
  /** One page, or the two halves of a double page (left, right). */
  pages: number[];
  /** Read aloud over the frame. */
  speech?: { text: string; lang: string };
}

/** Seconds on screen with nothing to read (title, The End), and the pause after a page is read. */
export const SILENT_SECONDS = 3.5;
export const AFTER_SPEECH_SECONDS = 1.1;
export const FADE_SECONDS = 0.6;

/** A double page's left half: its picture runs across both pages, and the next page shows the same picture. */
function isSpreadStart(pages: BookPage[], i: number): boolean {
  const a = pages[i];
  const b = pages[i + 1];
  if (!a?.space || !b) return false;
  const art = a.objects.find((o): o is StampData => o.kind === "stamp" && o.pastMargin === true);
  const next = b.objects.find((o): o is StampData => o.kind === "stamp" && o.pastMargin === true);
  return Boolean(art && next && art.src === next.src && art.width > a.space.width * 1.5);
}

const firstText = (page: BookPage): TextData | undefined => page.objects.find((o): o is TextData => o.kind === "text" && !o.hidden && o.text.trim().length > 0);

/**
 * The frames: the title page (its title read), every page with story words
 * (a double page as one frame), and the page after the story (The End).
 * Copyright, dedication, the narration QR page and blank backs are left out.
 */
export function videoFrames(pages: BookPage[], fallbackLang: string): VideoFrame[] {
  const story = new Map(narrationPages(pages, fallbackLang).map((n) => [n.page - 1, n]));
  if (story.size === 0) return [];
  const lang = [...story.values()][0].lang;
  const lastStory = Math.max(...story.keys());
  const frames: VideoFrame[] = [];
  const title = pages[0] && !story.has(0) ? firstText(pages[0]) : undefined;
  if (title) frames.push({ pages: [0], speech: { text: title.text, lang } });
  for (let i = 0; i <= lastStory; i++) {
    if (pages[i]?.isBlankBack) continue;
    if (isSpreadStart(pages, i)) {
      const said = story.get(i) ?? story.get(i + 1);
      if (said || i > 0) frames.push({ pages: [i, i + 1], ...(said ? { speech: { text: said.text, lang: said.lang } } : {}) });
      i++;
      continue;
    }
    const said = story.get(i);
    if (said) frames.push({ pages: [i], speech: { text: said.text, lang: said.lang } });
  }
  const end = pages[lastStory + 1];
  const endWords = end && !end.objects.some((o) => o.kind === "stamp" && o.label === "qr") ? firstText(end) : undefined;
  if (endWords) frames.push({ pages: [lastStory + 1], speech: { text: endWords.text, lang } });
  return frames;
}

/** How long a frame stays, given its speech's length in seconds (0 = nothing read). */
export const frameSeconds = (speech: number) => (speech > 0 ? speech + AFTER_SPEECH_SECONDS : SILENT_SECONDS);

/** The slow zoom ("Ken Burns"): scale at a point 0–1 through the frame, gently in on even frames and out on odd ones. */
export function zoomAt(frameIndex: number, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  return frameIndex % 2 === 0 ? 1 + 0.07 * p : 1.07 - 0.07 * p;
}
