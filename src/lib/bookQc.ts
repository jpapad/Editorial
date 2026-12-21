// The book's quality control before a digital export, in three clearly
// separate groups:
//   • objective — measured exactly (words cut off or overflowing, a missing or
//     stretched picture, an empty page, glyphs the font lacks, resolution).
//     A failure here blocks the export until it is fixed (or knowingly overridden);
//   • heuristic — measured on the pictures' pixels, which stand in for what is
//     drawn without understanding it (words over drawn detail, a crop through
//     it, flat bars, a border or a possible mock-up). Warnings to look at;
//   • manual — what only a person can judge (the characters stay the same,
//     no lettering inside the pictures, the text reads well).
// Pure: the browser passes measurements in. It never marks a book approved.

import { cropLoss, isArt, overlaysOnArt, COVER_LIMIT, CROP_LIMIT } from "@/lib/autoLayout";
import { framedArt, usableCrop, type ArtFacts } from "@/lib/artFacts";
import { checkLayout } from "@/lib/layoutQuality";
import type { AgeGroup } from "@/lib/typography";
import type { BookPage, PageSpace } from "@/types/editor";
import type { Measure } from "@/utils/typeset";

export type QcGroup = "objective" | "heuristic" | "manual";

export interface QcItem {
  group: QcGroup;
  /** Objective failures block the export. */
  blocking: boolean;
  code: string;
  /** The page's number in the book (null: the whole book). */
  page: number | null;
  pageId?: string;
  /** English, with {placeholders} for `params` (translated by the reader's language). */
  message: string;
  params?: Record<string, string | number>;
}

export interface QcReport {
  items: QcItem[];
  blocking: number;
  objectiveWarnings: number;
  heuristic: number;
  manual: number;
}

export interface BookQcInput {
  pages: BookPage[];
  space: PageSpace;
  age: AgeGroup;
  measure: Measure;
  sizes: Record<string, { width: number; height: number } | undefined>;
  factsOf: (src: string) => ArtFacts | undefined;
  output?: "digital" | "print";
}

/** What only a person can judge — listed every time, never ticked automatically. */
export const MANUAL_CHECKS: { code: string; message: string }[] = [
  { code: "manual.characters", message: "The characters look the same on every page (face, colours, clothes, size)." },
  { code: "manual.lettering", message: "No letters, words or signatures are drawn inside the pictures." },
  { code: "manual.illustration", message: "Every picture is the illustration itself — not a picture of a book, a frame or a page on a table." },
  { code: "manual.reading", message: "The whole text was read once: spelling, names, accents and the order of the pages." },
  { code: "manual.cover", message: "The cover shows the right title and author and reads well as a small thumbnail." },
];

const isEmpty = (p: BookPage) => !p.objects.some((o) => !o.hidden) && !(p.lines ?? []).length && !p.background?.image && !p.fillDataUrl;

export function bookQc(input: BookQcInput): QcReport {
  const items: QcItem[] = [];
  const push = (x: QcItem) => {
    if (!items.some((i) => i.code === x.code && i.page === x.page && i.message === x.message)) items.push(x);
  };
  for (const page of input.pages) {
    const n = page.pageNumber;
    const at = { page: n, pageId: page.id };
    if (page.isBlankBack) continue;
    if (isEmpty(page)) {
      push({ group: "objective", blocking: true, code: "qc.empty_page", ...at, message: "The page is empty — remove it or give it content." });
      continue;
    }
    // Exact layout checks (words, boxes, pictures, glyphs, resolution).
    for (const f of checkLayout({ page, space: page.space ?? input.space, age: input.age, measure: input.measure, sizes: input.sizes, output: input.output ?? "digital" })) {
      if (f.result === "passed" || f.result === "not_evaluated") continue;
      const code = f.code.replace(/\.[^.]*-[^.]*$/, "");
      if (f.method === "automatic") push({ group: "objective", blocking: f.result === "failed", code, ...at, message: f.message });
      else if (f.method === "heuristic") push({ group: "heuristic", blocking: false, code, ...at, message: f.message });
      else push({ group: "manual", blocking: false, code, ...at, message: f.message });
    }
    // What lies over the pictures, and how they are cropped and framed (pixel heuristics). Words the layout placed on a
    // measured part of a full-page picture (phase 4) or a full-page cover's title are held to the same rule as when
    // they were placed: clear of the picture's densest detail.
    const ed = page.editorial;
    const onMeasured = ed?.layout === "cover.full-art" || (ed?.layout === "pb.full-art" && ed.params?.textPlace === "zone");
    const overFacts = onMeasured ? (src: string) => { const f = input.factsOf(src); return f?.focal ? { ...f, detail: f.focal } : f; } : input.factsOf;
    if (ed?.params?.recompose === "frame" || ed?.params?.recompose === "no-calm-area")
      push({ group: "heuristic", blocking: false, code: "qc.recompose", ...at, message: ed.params.recompose === "frame" ? "This picture was painted with a border or paper margin, so it can't fill the page: it is shown framed. Draw it again edge to edge." : "This full-page picture has no calm, evenly lit place for the words: it is shown in a safe layout. Draw it again with a quieter area for the words." });
    for (const o of overlaysOnArt(page.objects, overFacts))
      if (o.share > COVER_LIMIT) push({ group: "heuristic", blocking: false, code: `qc.covers_${o.kind}`, ...at, message: o.kind === "words" ? "The words sit on a drawn part of the picture ({n}% of the area under them holds detail) — they may hide a character or object. Choose a layout that sets the words beside the picture." : o.kind === "panel" ? "The text panel sits on a drawn part of the picture ({n}% of the area under it holds detail) — it may hide a character or object. Choose a layout that sets the words beside the picture." : "The speech bubble sits on a drawn part of the picture ({n}% of the area under it holds detail) — it may hide a character or object. Move it to a calm part.", params: { n: Math.round(o.share * 100) } });
    for (const a of page.objects) {
      if (!isArt(a)) continue;
      const f = input.factsOf(a.src);
      if (!f) continue;
      const loss = cropLoss(a, f);
      if (loss > CROP_LIMIT) push({ group: "heuristic", blocking: false, code: "qc.crop_cuts", ...at, message: "The picture's crop cuts away {n}% of its drawn part — show it whole, or move its focus.", params: { n: Math.round(loss * 100) } });
      const fr = framedArt(f);
      if (fr.framed && fr.dark) push({ group: "heuristic", blocking: false, code: "qc.mockup", ...at, message: "A flat dark or coloured band runs round {n} sides of the picture — possibly a mock-up (a picture of a book) or a frame. If so, it needs drawing again.", params: { n: fr.sides } });
      else if (fr.framed && a.pastMargin) push({ group: "heuristic", blocking: false, code: "qc.border", ...at, message: "The picture has a light margin round it, but it is placed edge to edge — the margin shows as a border. Show it framed instead." });
      const bars = usableCrop(f);
      if (bars) {
        const c = a.crop ?? { x: 0, y: 0, width: f.width, height: f.height };
        const shows = c.x < bars.x - 1 || c.y < bars.y - 1 || c.x + c.width > bars.x + bars.width + 1 || c.y + c.height > bars.y + bars.height + 1;
        if (shows) push({ group: "heuristic", blocking: false, code: "qc.bars", ...at, message: "Flat bars at the picture's edge show on the page (letterbox bars or a strip) — crop them out." });
      }
    }
  }
  for (const m of MANUAL_CHECKS) push({ group: "manual", blocking: false, code: m.code, page: null, message: m.message });
  return {
    items,
    blocking: items.filter((i) => i.blocking).length,
    objectiveWarnings: items.filter((i) => i.group === "objective" && !i.blocking).length,
    heuristic: items.filter((i) => i.group === "heuristic").length,
    manual: items.filter((i) => i.group === "manual").length,
  };
}
