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

import { focalShare, framedArt, lightSpread, meanLight, subjectOutside, subjectShare, subjectCentre, usableCrop, type ArtFacts, type PxBox } from "@/lib/artFacts";
import { darkInk, layoutFamily, type LaidOutPage, type LayoutFamily, type LayoutInput, type LayoutNote, type LayoutParams } from "@/lib/editorialLayouts";
import { contrastRatio, layoutOf, type BookDesign } from "@/lib/typography";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";
import type { EditorialContent, PageObject, StampData } from "@/types/editor";
import { objectRect, rectsOverlap, type Rect } from "@/utils/pageGeometry";

/** Words or a panel may cover at most this share of drawn detail under them. */
export const COVER_LIMIT = 0.12;
/** A crop may cut away at most this share of the picture's drawn detail. */
export const CROP_LIMIT = 0.08;
/** Words over a part of the picture at least this light (mean brightness 0–1) are set dark. */
export const LIGHT_AREA = 0.62;

/**
 * Phase 4 (adaptive composition): on a theme that sets words over full-page pictures (Immersive), the whole picture is
 * searched for a words box — top, bottom, upper corners and smaller boxes — instead of only the storyboard's bands.
 * Each place is measured, not recognised: the share of the picture's densest detail under it (a hard limit, as for the
 * cover's title), the texture under it, its mean brightness and how evenly lit it is (the words' contrast).
 */
/** A measured words box may sit only where the brightness under it varies at most this much (standard deviation). */
export const ZONE_SPREAD_LIMIT = 0.22;
/** Words read without any veil from this contrast ratio, on an evenly lit area. */
export const PLAIN_CONTRAST = 4.5;
export const PLAIN_SPREAD = 0.1;
const ZONE_WIDTHS = [0.5, 0.64, 0.8];

export interface Legibility {
  /** The ink with the higher contrast over the area: the theme's dark colour or its light words colour. */
  ink: "dark" | "light";
  /** Contrast ratio of that ink against the area's mean brightness (WCAG formula, 1–21). */
  ratio: number;
  /** How unevenly lit the area is (0 even – 0.5). */
  spread: number;
  /** "none": readable on the picture alone; "local": a soft band behind the words only. */
  veil: "none" | "local";
  /** The veil's opacity at its strongest (0 when none). */
  strength: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** How readable words are over a part of a picture, and which ink and veil they need — measured from its brightness. */
export function legibility(design: BookDesign, f: ArtFacts, box: PxBox): Legibility | null {
  const L = meanLight(f, box);
  const spread = lightSpread(f, box);
  if (L === null || spread === null) return null;
  const g = Math.round(Math.min(1, Math.max(0, L)) * 255).toString(16).padStart(2, "0");
  const bg = `#${g}${g}${g}`;
  const light = contrastRatio(design.styles.body.color ?? design.colors.ink, bg) ?? 1;
  const dark = contrastRatio(darkInk(design), bg) ?? 1;
  const ratio = Math.max(light, dark);
  const plain = ratio >= PLAIN_CONTRAST && spread <= PLAIN_SPREAD;
  const strength = plain ? 0 : Math.min(0.62, 0.22 + spread * 1.2 + Math.max(0, PLAIN_CONTRAST - ratio) * 0.05);
  return { ink: dark > light ? "dark" : "light", ratio: r2(ratio), spread: r2(spread), veil: plain ? "none" : "local", strength: r2(strength) };
}

type Zone = { params: LayoutParams; quality: number };

/**
 * Measured words boxes over a full-page picture, best first (at most three, apart from each other): every width in
 * ZONE_WIDTHS, slid over the top 42% and the bottom 42% of the page. A box is kept only off the densest detail
 * (COVER_LIMIT) and on an evenly enough lit area (ZONE_SPREAD_LIMIT); its quality is its contrast, less its texture.
 */
export function searchZones(family: LayoutFamily, input: LayoutInput, f: ArtFacts): Zone[] {
  const found: Zone[] = [];
  for (const zw of ZONE_WIDTHS) {
    const probe = family.place({ ...input, params: { ...input.params, textPlace: "zone", zoneX: 0.1, zoneY: 0.04, zoneW: zw } });
    const objs = probe.pages[0].objects;
    const words = objs.find((o) => o.kind === "text" && o.role === "storyText");
    const stamp = objs.find(isArt);
    if (!words || !stamp || probe.notes.some((n) => n.code === "text.overflow")) continue;
    const canvas = objectRect(stamp);
    const W = canvas.right - canvas.left, H = canvas.bottom - canvas.top;
    const wr = objectRect(words);
    const hf = (wr.bottom - wr.top) / H;
    if (hf > 0.3) continue;
    const ys = [] as number[];
    for (let y = 0.03; y + hf <= 0.42; y += 0.02) ys.push(y);
    for (let y = 0.58; y + hf <= 0.97; y += 0.02) ys.push(y);
    for (const zy of ys)
      for (let zx = 0.03; zx + zw <= 0.971; zx += 0.03) {
        const r: Rect = { left: wr.left + (zx - 0.1) * W, right: wr.right + (zx - 0.1) * W, top: wr.top + (zy - 0.04) * H, bottom: wr.bottom + (zy - 0.04) * H };
        const box = sourceBox(stamp, f, r);
        if (!box) continue;
        const focal = focalShare(f, box);
        if (focal > COVER_LIMIT) continue;
        const leg = legibility(input.design, f, box);
        if (!leg || leg.spread > ZONE_SPREAD_LIMIT) continue;
        const quality = Math.min(1, leg.ratio / 7) - 0.35 * subjectShare(f, box) - 1.2 * leg.spread - 2 * focal - (leg.veil === "local" ? 0.05 : 0);
        found.push({ quality: r2(quality), params: { textPlace: "zone", zoneX: r2(zx), zoneY: r2(zy), zoneW: zw, ink: leg.ink === "dark" ? "dark" : undefined, veil: leg.veil, veilStrength: leg.strength } as LayoutParams });
      }
  }
  found.sort((a, b) => b.quality - a.quality);
  const kept: Zone[] = [];
  for (const z of found) {
    const p = z.params as Record<string, number>;
    if (kept.some((k) => { const q = k.params as Record<string, number>; return q.zoneW === p.zoneW && Math.abs(q.zoneX - p.zoneX) < 0.15 && Math.abs(q.zoneY - p.zoneY) < 0.08; })) continue;
    kept.push(z);
    if (kept.length === 3) break;
  }
  return kept;
}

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
  // A full page keeps the storyboard's own text place — a band (top, bottom) or the upper-left/right corner the picture was painted for.
  const full: Candidate[] = framed || (!f && hasText) ? [] : hasText ? [{ layout: "pb.full-art", params: { textPlace: c.textPlace, artFit: "cover" } }, ...(c.textPlace === "left" || c.textPlace === "right" ? [{ layout: "pb.full-art", params: { textPlace: "top", artFit: "cover" } }] : []), { layout: "pb.full-art", params: { textPlace: vertical(other), artFit: "cover" } }] : [{ layout: "pb.full-art", params: { artFit: "cover" } }];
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
export function scoreLayout(pages: LaidOutPage[], space: { width: number; height: number; bleed: number }, bodySize: number, opts: { wish: boolean; place: boolean; repeat: "same" | "family" | null; cropLoss: number; cover: number; penalty?: number }): LayoutScore {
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
  const total = Math.min(art, 1) - 2 * (1 - text) - 0.15 * empty + (opts.wish ? 0.45 : 0) + (opts.place ? 0.02 : 0) - (opts.repeat === "same" ? 0.08 : opts.repeat === "family" ? 0.04 : 0) - 1.5 * opts.cropLoss - 0.5 * opts.cover - (opts.penalty ?? 0);
  return { total: Math.round(total * 1000) / 1000, art: Math.round(art * 1000) / 1000, text: Math.round(text * 1000) / 1000, empty: Math.round(empty * 1000) / 1000 };
}

const REASON: Record<string, string> = {
  "pb.full-art": "The picture fills the page; the words sit on its calm part, clear of its densest detail.",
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
  const focusParams = { focusX: Math.round(focus.x * 1000) / 1000, focusY: Math.round(focus.y * 1000) / 1000 };
  // Phase 4: a theme that sets words over full-page pictures searches the whole picture for a measured words box
  // (after the storyboard's own bands, before the layouts that keep the words off the picture).
  const fullArtFamily = layoutFamily("pb.full-art");
  const quality = new Map<string, number>();
  if (f && fullArtFamily && layoutOf(base.design).scrim && c.layout === "full" && c.text.trim() && !framedArt(f).framed) {
    const zones = searchZones(fullArtFamily, { ...base, content, params: { artFit: "cover", ...focusParams } }, f);
    const at = list.findIndex((x) => x.layout !== "pb.full-art");
    list.splice(at < 0 ? list.length : at, 0, ...zones.map((z) => ({ layout: "pb.full-art", params: { ...z.params, artFit: "cover" } as LayoutParams })));
    for (const z of zones) quality.set(JSON.stringify({ ...z.params, artFit: "cover" }), z.quality);
  }
  let last: AutoPlaced | null = null;
  const kept: (AutoPlaced & { score: LayoutScore })[] = [];
  for (const cand of list) {
    const family = layoutFamily(cand.layout);
    if (!family) continue;
    const params = cand.params.artFit === "cover" ? { ...cand.params, ...focusParams } : cand.params;
    const measured = cand.params.textPlace === "zone";
    let placed = family.place({ ...base, content, params });
    // Words on a full page: measured on the picture — over a light area they are set dark, with only a soft light veil.
    // (A measured box already carries its ink and veil.)
    if (cand.layout === "pb.full-art" && f?.light && !measured) {
      const words = placed.pages[0].objects.find((o) => o.kind === "text" && o.role === "storyText");
      const stamp = placed.pages[0].objects.find(isArt);
      const box = words && stamp ? sourceBox(stamp, f, objectRect(words)) : null;
      const light = box ? meanLight(f, box) : null;
      if (light !== null && light >= LIGHT_AREA) {
        params.ink = "dark";
        placed = family.place({ ...base, content, params });
      }
    }
    // What goes on the page after the layout (a speech bubble) is held to the same rules.
    const r = decorate ? { ...placed, pages: placed.pages.map((p, k) => (k === 0 ? { ...p, objects: decorate(p.objects) } : p)) } : placed;
    const notes = [...r.notes, ...(crop ? [{ code: "art.trimmed", level: "info" as const, message: "Flat bars at the picture's edge are left out (the original picture is unchanged).", evidence: { crop } }] : [])];
    // A measured box is held to the cover title's rule: clear of the picture's densest detail, not of every brushstroke.
    const ruleFacts = measured && f?.focal ? (src: string) => (src === c.art.src ? { ...f, detail: f.focal! } : undefined) : factsOf;
    const why = ruleBreaks(r.pages, r.notes, ruleFacts);
    last = { pages: r.pages, notes, choice: { layout: cand.layout, params, reason: REASON[cand.layout] ?? family.description, rejected: [] } };
    if (why.length) {
      rejected.push({ layout: cand.layout, params, why: why.join("; ") });
      continue;
    }
    const arts = r.pages[0].objects.filter(isArt);
    const loss = f ? Math.max(0, ...arts.map((a) => cropLoss(a, f))) : 0;
    const cover = Math.max(0, ...overlaysOnArt(r.pages[0].objects, ruleFacts).map((o) => o.share));
    const same = previous && previous.layout === cand.layout ? (JSON.stringify(stripFocus(previous.params)) === JSON.stringify(stripFocus(params)) ? "same" : "family") : null;
    const score = scoreLayout(r.pages, base.space, base.design.styles.body.fontSize, { wish: wish === cand.layout, place: params.textPlace === undefined || params.textPlace === c.textPlace, repeat: same, cropLoss: loss, cover, penalty: measured ? 0.3 * (1 - (quality.get(JSON.stringify(cand.params)) ?? 0)) : 0 });
    kept.push({ ...last, score });
  }
  if (kept.length) {
    const best = kept.reduce((a, b) => (b.score.total > a.score.total ? b : a));
    const lower = kept.filter((k) => k !== best).map((k) => ({ layout: k.choice.layout, params: k.choice.params, why: `scored lower (${k.score.total} against ${best.score.total})` }));
    return flagRecompose({ pages: best.pages, notes: best.notes, choice: { ...best.choice, rejected: [...rejected, ...lower], score: best.score.total } }, c, f, base.design);
  }
  // Nothing kept every rule (e.g. very long words): the last, safest layout, with the reason on record.
  return flagRecompose({ ...last!, choice: { ...last!.choice, rejected: rejected.slice(0, -1) } }, c, f, base.design);
}

/**
 * Phase 4: a page painted as a full-page picture that ends in a safe layout on a theme that sets words over pictures —
 * kept safe, but marked (in its layout's params, so the book's check can list it) as needing a new composition:
 * "frame" — the picture has a painted border or margin; "no-calm-area" — no measured place for the words.
 */
function flagRecompose(placed: AutoPlaced, c: StoryPageContent, f: ArtFacts | undefined, design: BookDesign): AutoPlaced {
  if (!f || c.layout !== "full" || !c.text.trim() || placed.choice.layout === "pb.full-art" || !layoutOf(design).scrim) return placed;
  const why = framedArt(f).framed ? "frame" : "no-calm-area";
  const pages = placed.pages.map((p, i) => (i === 0 && p.editorial ? { ...p, editorial: { ...p.editorial, params: { ...p.editorial.params, recompose: why } } } : p));
  const message = why === "frame" ? "This picture was painted with a border or paper margin, so it can't fill the page: it is shown framed. Draw it again edge to edge." : "This full-page picture has no calm, evenly lit place for the words clear of its densest detail: it is shown in a safe layout. Draw it again with a quieter area for the words.";
  return { pages, notes: [...placed.notes, { code: "art.recompose", level: "warning", message, evidence: { why } }], choice: { ...placed.choice, params: { ...placed.choice.params, recompose: why } } };
}
