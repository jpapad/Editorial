// The professional default: each story page laid out automatically with the
// existing editorial layout families (lib/editorialLayouts.ts). Every
// candidate is laid out; of those that keep two rules —
//   1. words, panels and speech bubbles never sit on the drawn part of the
//      picture (the characters and objects), only on calm sky, wash or paper;
//   2. a picture is never cropped so that its drawn part is cut away.
// — the one with the best score wins (scoreLayout: the picture's share of the
// page, the words at their full size, a filled page, the storyboard's wish and
// a change from the page before).
// The rules are measured on the picture's pixels (lib/artFacts.ts) — a
// heuristic for "something is drawn here", so when in doubt the words get
// their own place beside the picture (image above / text below: nothing over
// the picture, no crop). Pure; the browser passes the measurements in.

import { framedArt, subjectOutside, subjectShare, subjectCentre, usableCrop, type ArtFacts, type PxBox } from "@/lib/artFacts";
import { layoutFamily, type LaidOutPage, type LayoutInput, type LayoutNote, type LayoutParams } from "@/lib/editorialLayouts";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";
import type { EditorialContent, PageObject, StampData } from "@/types/editor";
import { objectRect, rectsOverlap, type Rect } from "@/utils/pageGeometry";

/** Words or a panel may cover at most this share of drawn detail under them. */
export const COVER_LIMIT = 0.12;
/** A crop may cut away at most this share of the picture's drawn detail. */
export const CROP_LIMIT = 0.08;

/** A picture's slot on a page: the main art (not glows, bubbles, QR codes or mounts). */
export const isArt = (o: PageObject): o is StampData => o.kind === "stamp" && !o.hidden && !o.isFrame && o.label !== "glow" && o.label !== "qr" && o.label !== "speech bubble" && !o.src.startsWith("data:image/svg") && o.role !== "pageBackground";

/** Where a rectangle on the page falls on the picture, in the picture's own pixels (null when it misses it). */
export function sourceBox(stamp: StampData, art: { width: number; height: number }, r: Rect): PxBox | null {
  const s = objectRect(stamp);
  const left = Math.max(r.left, s.left), right = Math.min(r.right, s.right), top = Math.max(r.top, s.top), bottom = Math.min(r.bottom, s.bottom);
  if (right <= left || bottom <= top) return null;
  const c = stamp.crop ?? { x: 0, y: 0, width: art.width, height: art.height };
  const kx = c.width / (s.right - s.left), ky = c.height / (s.bottom - s.top);
  return { x: c.x + (left - s.left) * kx, y: c.y + (top - s.top) * ky, w: (right - left) * kx, h: (bottom - top) * ky };
}

export interface Overlay {
  objectId: string;
  artId: string;
  kind: "words" | "panel" | "bubble";
  /** Share of drawn detail under it (0–1). */
  share: number;
}

/** Everything drawn over a picture (words, panels, bubbles) and how much drawn detail it covers. */
export function overlaysOnArt(objects: PageObject[], factsOf: (src: string) => ArtFacts | undefined): Overlay[] {
  const out: Overlay[] = [];
  // A speech bubble's own words sit inside the bubble: the bubble is what covers the picture.
  const bubbleGroups = new Set(objects.flatMap((o) => (o.kind === "stamp" && o.label === "speech bubble" && o.groupId ? [o.groupId] : [])));
  objects.forEach((art, i) => {
    if (!isArt(art)) return;
    const f = factsOf(art.src);
    if (!f) return;
    for (const o of objects.slice(i + 1)) {
      if (o.hidden || (o.kind === "text" && o.groupId && bubbleGroups.has(o.groupId))) continue;
      const kind: Overlay["kind"] | null = o.kind === "text" ? "words" : o.kind === "stamp" && o.label === "speech bubble" ? "bubble" : o.kind === "shape" && (o.slot === "panel" || o.slot === "author-panel") ? "panel" : null;
      if (!kind) continue;
      const r = objectRect(o);
      if (!rectsOverlap(r, objectRect(art))) continue;
      const box = sourceBox(art, f, r);
      if (box) out.push({ objectId: o.id, artId: art.id, kind, share: subjectShare(f, box) });
    }
  });
  return out;
}

/** Share of a picture's drawn detail that its crop on the page cuts away (0 for a whole picture). */
export function cropLoss(stamp: StampData, f: ArtFacts): number {
  if (!stamp.crop) return 0;
  return subjectOutside(f, { x: stamp.crop.x, y: stamp.crop.y, w: stamp.crop.width, h: stamp.crop.height });
}

export interface StoryPageContent {
  text: string;
  emphasis: string[];
  art: NonNullable<EditorialContent["art"]>;
  /** The storyboard's page kind and its wish for the words' place — preferences, not orders. */
  layout: PageLayout;
  textPlace: TextPlace;
}

export interface AutoChoice {
  layout: string;
  params: LayoutParams;
  /** Why this layout, in plain words (shown to the person). */
  reason: string;
  /** The other layouts tried and why each was set aside (a broken rule, or a lower score). */
  rejected: { layout: string; params: LayoutParams; why: string }[];
  /** The chosen layout's score (scoreLayout) — absent when no layout kept the rules. */
  score?: number;
}

const stripFocus = (p: LayoutParams) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "focusX" && k !== "focusY"));

export interface AutoPlaced {
  pages: LaidOutPage[];
  notes: LayoutNote[];
  choice: AutoChoice;
}

type Candidate = { layout: string; params: LayoutParams };

/** The layouts to try for a story page, the storyboard's wish first. The last one never covers or crops the picture. */
export function candidates(c: StoryPageContent, f: ArtFacts | undefined): Candidate[] {
  const hasText = Boolean(c.text.trim());
  const framed = f ? framedArt(f).framed : false;
  const other: TextPlace = c.textPlace === "bottom" ? "top" : "bottom";
  const vertical = (p: TextPlace): "top" | "bottom" => (p === "bottom" ? "bottom" : "top");
  const wide = c.art.width / c.art.height >= 1.3;
  // Image above / text above, at the theme's picture share and two larger ones (illustration first): the score keeps the largest whose words still fit at full size.
  const safe: Candidate[] = [undefined, 0.76, 0.82].flatMap((share) => ["pb.image-above", "pb.text-above"].map((layout) => ({ layout, params: { artFit: "contain", ...(share ? { artShare: share } : {}) } as LayoutParams })));
  if (c.layout === "spot") return [{ layout: "pb.vignette", params: {} }, ...safe];
  if (c.layout === "framed") return [{ layout: "pb.framed", params: {} }, ...safe];
  if (c.layout === "spread" || wide) return [{ layout: "pb.panorama", params: { span: "page", textPlace: vertical(c.textPlace) } }, { layout: "pb.panorama", params: { span: "page", textPlace: vertical(other) } }, ...safe];
  // A full-page picture: words on it only where it is calm. A picture with a border or margin round it isn't edge-to-edge art.
  // Unmeasured (the picture couldn't be read): words never go on it — nothing is known about where its characters are.
  const full: Candidate[] = framed || (!f && hasText) ? [] : hasText ? [{ layout: "pb.full-art", params: { textPlace: vertical(c.textPlace), artFit: "cover" } }, { layout: "pb.full-art", params: { textPlace: vertical(other), artFit: "cover" } }] : [{ layout: "pb.full-art", params: { artFit: "cover" } }];
  return [...full, ...(framed ? [{ layout: "pb.framed", params: {} }] : []), ...safe];
}

/** Why a laid-out page breaks the rules (empty: it keeps them). */
export function ruleBreaks(pages: LaidOutPage[], notes: LayoutNote[], factsOf: (src: string) => ArtFacts | undefined): string[] {
  const why: string[] = [];
  if (notes.some((n) => n.code === "text.overflow")) why.push("the words don't fit at a readable size");
  for (const p of pages) {
    for (const o of overlaysOnArt(p.objects, factsOf)) if (o.share > COVER_LIMIT) why.push(`the ${o.kind} would cover drawn detail (${Math.round(o.share * 100)}% of the area under them)`);
    for (const a of p.objects) {
      if (!isArt(a)) continue;
      const f = factsOf(a.src);
      const loss = f ? cropLoss(a, f) : 0;
      if (loss > CROP_LIMIT) why.push(`the crop would cut away ${Math.round(loss * 100)}% of the picture's drawn detail`);
    }
  }
  return why;
}

/** What the storyboard asked for this page (a small picture, a frame, a double page) — a preference the score honours. */
function storyboardWish(c: StoryPageContent): string | null {
  if (c.layout === "spot") return "pb.vignette";
  if (c.layout === "framed") return "pb.framed";
  if (c.layout === "spread") return "pb.panorama";
  return null;
}

export interface LayoutScore {
  total: number;
  /** Share of the page the pictures fill (0–1). */
  art: number;
  /** The story words' size against the theme's (1 = full size). */
  text: number;
  /** Share of the page height left empty between and around the picture and the words. */
  empty: number;
}

/**
 * How good a laid-out page is, among those that keep the rules: illustration first (the picture's share of the
 * page), readable (the words at the theme's own size — never smaller to make room), balanced (little empty
 * height), the storyboard's wish (a deliberate beat — a small picture stays small) and a change of rhythm from the page before.
 */
export function scoreLayout(pages: LaidOutPage[], space: { width: number; height: number; bleed: number }, bodySize: number, opts: { wish: boolean; place: boolean; repeat: "same" | "family" | null; cropLoss: number; cover: number }): LayoutScore {
  const page = pages[0];
  const W = space.width - 2 * space.bleed;
  const H = space.height - 2 * space.bleed;
  const trim = { left: space.bleed, top: space.bleed, right: space.bleed + W, bottom: space.bleed + H };
  let art = 0;
  let artTop = Infinity;
  let artBottom = -Infinity;
  for (const o of page.objects) {
    if (!isArt(o)) continue;
    const r = objectRect(o);
    const w = Math.max(0, Math.min(r.right, trim.right) - Math.max(r.left, trim.left));
    const h = Math.max(0, Math.min(r.bottom, trim.bottom) - Math.max(r.top, trim.top));
    art += (w * h) / (W * H);
    artTop = Math.min(artTop, r.top);
    artBottom = Math.max(artBottom, r.bottom);
  }
  const words = page.objects.filter((o): o is Extract<PageObject, { kind: "text" }> => o.kind === "text" && o.role === "storyText");
  const text = words.length ? Math.min(1, Math.min(...words.map((w) => w.fontSize)) / bodySize) : 1;
  // Height not used by the picture or the words (a filled page reads as composed, a large gap as unfinished).
  const used = Math.max(0, Math.min(artBottom, trim.bottom) - Math.max(artTop, trim.top));
  const wordsH = words.reduce((n, w) => n + w.height, 0);
  const empty = Math.max(0, 1 - (used + wordsH) / H);
  const total = Math.min(art, 1) - 2 * (1 - text) - 0.15 * empty + (opts.wish ? 0.45 : 0) + (opts.place ? 0.02 : 0) - (opts.repeat === "same" ? 0.08 : opts.repeat === "family" ? 0.04 : 0) - 1.5 * opts.cropLoss - 0.5 * opts.cover;
  return { total: Math.round(total * 1000) / 1000, art: Math.round(art * 1000) / 1000, text: Math.round(text * 1000) / 1000, empty: Math.round(empty * 1000) / 1000 };
}

const REASON: Record<string, string> = {
  "pb.full-art": "The picture fills the page; the words sit on its calm part, clear of the characters.",
  "pb.image-above": "The picture whole, the words below it — nothing printed over the picture.",
  "pb.text-above": "The words above, the picture whole below — nothing printed over the picture.",
  "pb.framed": "The picture whole in a frame, the words set below it.",
  "pb.vignette": "A small picture with room around it, the words below (the storyboard's small-picture page).",
  "pb.panorama": "A wide picture across the page, never cropped; the words above or below it.",
};

/**
 * Lays out one story page: of the candidates that keep the rules, the best scored (scoreLayout). The
 * picture's flat bars are trimmed first (non-destructively), and a full-page
 * crop is centred on the picture's drawn part. `decorate` adds what goes on
 * the page after the layout (a speech bubble); it is held to the same rules.
 */
export function autoStoryPage(base: Omit<LayoutInput, "content" | "params">, c: StoryPageContent, f: ArtFacts | undefined, decorate?: (objects: PageObject[]) => PageObject[], previous?: { layout: string; params: LayoutParams }): AutoPlaced {
  const crop = f ? usableCrop(f) : null;
  const art = { ...c.art, ...(crop ? { crop } : {}) };
  const focus = f ? subjectCentre(f, crop) : { x: 0.5, y: 0.5 };
  const content: EditorialContent = { text: c.text, emphasis: c.emphasis, art };
  const factsOf = (src: string) => (f && src === c.art.src ? f : undefined);
  const rejected: AutoChoice["rejected"] = [];
  const list = candidates(c, f);
  const wish = storyboardWish(c);
  let last: AutoPlaced | null = null;
  const kept: (AutoPlaced & { score: LayoutScore })[] = [];
  for (const cand of list) {
    const family = layoutFamily(cand.layout);
    if (!family) continue;
    const params = cand.params.artFit === "cover" ? { ...cand.params, focusX: Math.round(focus.x * 1000) / 1000, focusY: Math.round(focus.y * 1000) / 1000 } : cand.params;
    const placed = family.place({ ...base, content, params });
    // What goes on the page after the layout (a speech bubble) is held to the same rules.
    const r = decorate ? { ...placed, pages: placed.pages.map((p, k) => (k === 0 ? { ...p, objects: decorate(p.objects) } : p)) } : placed;
    const notes = [...r.notes, ...(crop ? [{ code: "art.trimmed", level: "info" as const, message: "Flat bars at the picture's edge are left out (the original picture is unchanged).", evidence: { crop } }] : [])];
    const why = ruleBreaks(r.pages, r.notes, factsOf);
    last = { pages: r.pages, notes, choice: { layout: cand.layout, params, reason: REASON[cand.layout] ?? family.description, rejected: [] } };
    if (why.length) {
      rejected.push({ layout: cand.layout, params, why: why.join("; ") });
      continue;
    }
    const arts = r.pages[0].objects.filter(isArt);
    const loss = f ? Math.max(0, ...arts.map((a) => cropLoss(a, f))) : 0;
    const cover = Math.max(0, ...overlaysOnArt(r.pages[0].objects, factsOf).map((o) => o.share));
    const same = previous && previous.layout === cand.layout ? (JSON.stringify(stripFocus(previous.params)) === JSON.stringify(stripFocus(params)) ? "same" : "family") : null;
    const score = scoreLayout(r.pages, base.space, base.design.styles.body.fontSize, { wish: wish === cand.layout, place: params.textPlace === undefined || params.textPlace === c.textPlace, repeat: same, cropLoss: loss, cover });
    kept.push({ ...last, score });
  }
  if (kept.length) {
    const best = kept.reduce((a, b) => (b.score.total > a.score.total ? b : a));
    const lower = kept.filter((k) => k !== best).map((k) => ({ layout: k.choice.layout, params: k.choice.params, why: `scored lower (${k.score.total} against ${best.score.total})` }));
    return { pages: best.pages, notes: best.notes, choice: { ...best.choice, rejected: [...rejected, ...lower], score: best.score.total } };
  }
  // Nothing kept every rule (e.g. very long words): the last, safest layout, with the reason on record.
  return { ...last!, choice: { ...last!.choice, rejected: rejected.slice(0, -1) } };
}
