// Layout suggestions (phase 2): deterministic advice on which editorial
// layout suits a page, from facts already known — the picture's size, the
// page's shape, the storyboard's frame, and the phase-1E review findings
// measured on the picture. No AI and no claim to understand the picture:
// every suggestion says what it rests on (an exact measurement, a pixel
// heuristic, or a person's answer) and is only ever applied after a preview
// and an explicit click.

import type { Finding } from "@/lib/qualityReview";
import type { LayoutParams } from "@/lib/editorialLayouts";

export interface SuggestionInput {
  /** The picture's natural size, pixels. */
  art?: { width: number; height: number } | null;
  /** The page's trim, points. */
  page: { width: number; height: number };
  /** The storyboard frame for this page (phase 1D), when the book has one. */
  frame?: { layout?: string; textPlace?: string } | null;
  /** The picture's 1E review findings (automatic, heuristic and manual), when it was reviewed. */
  findings?: Finding[] | null;
  /** The page's current layout id, if any. */
  current?: string | null;
  /** Whether the page has words to place. */
  hasText: boolean;
}

export interface Suggestion {
  layout: string;
  params: LayoutParams;
  /** Why, in plain words. */
  reason: string;
  /** What it rests on. */
  basis: "automatic" | "heuristic" | "manual";
  evidence?: Record<string, unknown>;
  /** It would crop the picture (non-destructively) — shown and approved before it applies. */
  crops: boolean;
  /** Always true: nothing is applied on its own. */
  requiresApproval: true;
}

const ratio = (w: number, h: number) => w / h;

/**
 * Suggestions in order of preference (best first). Empty when nothing calls
 * for a change — including when there is nothing to go on (no picture size,
 * no review): the page keeps its layout and the reason is reported by the
 * caller, never guessed.
 */
export function suggestLayouts(input: SuggestionInput): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (s: Omit<Suggestion, "requiresApproval">) => {
    if (s.layout === input.current && JSON.stringify(s.params) === "{}") return;
    if (!out.some((o) => o.layout === s.layout && JSON.stringify(o.params) === JSON.stringify(s.params))) out.push({ ...s, requiresApproval: true });
  };
  const f = input.findings ?? [];
  const byCode = (code: string) => f.find((x) => x.code === code);

  // 1. Shape: a picture much wider than the page doesn't fill it without cropping. (Exact.)
  if (input.art && input.art.width > 0 && input.art.height > 0) {
    const a = ratio(input.art.width, input.art.height);
    const p = ratio(input.page.width, input.page.height);
    const wider = a / p;
    if (wider >= 1.3) {
      add({ layout: "pb.panorama", params: { span: "page" }, reason: `The picture is ${wider.toFixed(1)}× wider than the page's shape: a full-width panorama shows all of it, with no fold to cross and no crop.`, basis: "automatic", evidence: { pictureRatio: Math.round(a * 100) / 100, pageRatio: Math.round(p * 100) / 100 }, crops: false });
      add({ layout: "pb.full-art", params: { artFit: "cover" }, reason: `Filling the page with it would hide ${Math.round((1 - p / a) * 100)}% of the picture (non-destructively) — only if you approve that framing.`, basis: "automatic", evidence: { hiddenShare: Math.round((1 - p / a) * 100) / 100 }, crops: true });
    } else if (wider <= 1 / 1.3) {
      add({ layout: "pb.framed", params: {}, reason: "The picture is much taller than the page's shape: framed, it shows whole with margins.", basis: "automatic", evidence: { pictureRatio: Math.round(a * 100) / 100, pageRatio: Math.round(p * 100) / 100 }, crops: false });
    }
  }

  // 2. Words over a busy part of the picture (1E heuristic "edit.text_zone"): give them their own space.
  const zone = byCode("edit.text_zone");
  if (input.hasText && zone && zone.result === "warning") {
    const ev = { finding: zone.code, method: zone.method, ...(zone.evidence ? { busy: zone.evidence.busy, edgeRatio: zone.evidence.edgeRatio } : {}) };
    const why = "The review measured the planned text zone as busy (a pixel heuristic — it doesn't know what is there, only that there is detail)";
    add({ layout: "pb.image-above", params: {}, reason: `${why}: set the words below the picture instead of on it.`, basis: "heuristic", evidence: ev, crops: false });
    add({ layout: "pb.art-text-spread", params: { artSide: "left" }, reason: `${why}: give the picture a whole page and the words the facing page.`, basis: "heuristic", evidence: ev, crops: false });
    add({ layout: "pb.text-above", params: {}, reason: `${why}: open the page with the words, the picture below.`, basis: "heuristic", evidence: ev, crops: false });
  }

  // 3. A spread whose fold may cut through something (1E "edit.gutter"): keep it on one page.
  const gutter = byCode("edit.gutter");
  if (gutter && (gutter.result === "warning" || gutter.result === "needs_human" || gutter.human?.answer === "wrong")) {
    const basis = gutter.human ? "manual" : gutter.method === "heuristic" ? "heuristic" : "manual";
    add({ layout: "pb.panorama", params: { span: "page" }, reason: gutter.result === "warning" ? "Much detail measured on the fold (heuristic): as a single-page panorama the picture has no fold at all." : "Nobody has yet confirmed the fold is clear (a check by eye): as a single-page panorama the question goes away.", basis, evidence: { finding: gutter.code, result: gutter.result, ...(gutter.evidence?.edgeRatio !== undefined ? { edgeRatio: gutter.evidence.edgeRatio } : {}) }, crops: false });
  }

  // 4. A picture drawn as a book mock-up or with lettering can't take words over it (manual answers only).
  for (const code of ["edit.mockup", "edit.typography"]) {
    const m = byCode(code);
    if (m?.human?.answer === "wrong" || m?.human?.answer === "present") {
      add({ layout: "pb.framed", params: {}, reason: `A person marked "${code === "edit.mockup" ? "mock-up" : "lettering in the picture"}" on this picture — keep words off it until it is redrawn.`, basis: "manual", evidence: { finding: code, answer: m.human.answer }, crops: false });
    }
  }

  // 5. The storyboard asked for words on the picture, and nothing above contradicts it: keep the plan.
  if (!out.length && input.frame?.layout === "full" && input.hasText && !zone) {
    // Nothing measured: no suggestion — the plan stands until the picture is reviewed.
  }
  return out;
}
