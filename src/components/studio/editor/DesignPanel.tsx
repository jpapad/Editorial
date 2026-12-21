"use client";

// Editorial design panel (phase 2): page layouts with a preview before
// anything changes, the book's type and colour system, the layout check
// (kept apart from the pictures' quality reviews) and a pages overview.
// Every change is an explicit action, goes through the editor's undo
// history and is saved with the book; a layout never changes a picture's
// approval.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Info, Plus, RotateCcw, X } from "lucide-react";
import Card from "@/components/studio/ui/Card";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import SegmentedControl from "@/components/studio/ui/SegmentedControl";
import Toggle from "@/components/studio/ui/Toggle";
import { cn } from "@/utils/cn";
import { useT, type TFunction } from "@/lib/i18n";
import type { BookPage, EditorialContent, PageSpace, StampData } from "@/types/editor";
import { LAYOUT_FAMILIES, layoutFamily, layoutsFor, type LayoutCategory, type LayoutFamily, type LayoutNote, type LayoutParams } from "@/lib/editorialLayouts";
import { applyLaidOut, commitPlans, contentFromPage, manualOverrides, planLayout, type Harvest, type PlannedPage } from "@/lib/applyLayout";
import { suggestLayouts, type Suggestion } from "@/lib/layoutSuggestions";
import { checkLayout, summarise } from "@/lib/layoutQuality";
import { DESIGN_PRESETS, MIN_SIZE, layoutOf, makeDesign, themeValues, type AgeGroup, type BookDesign } from "@/lib/typography";
import type { Finding } from "@/lib/qualityReview";
import { loadFindingsByPicture, pictureSha } from "@/lib/qualityReviews";
import { FONT_OPTIONS } from "@/components/editor/kidFonts";
import { createPageFromTemplate, makeId } from "@/components/editor/pageTemplates";
import { pageZones } from "@/utils/pageGeometry";
import { tokenId } from "@/utils/privateAssets";
import { browserMeasure, drawPage, fontsReady, naturalSize, spaceOf, type PreviewPage } from "@/components/studio/editor/editorialPreview";

export interface DesignPanelProps {
  pages: BookPage[];
  activePageId: string;
  space: PageSpace;
  age: AgeGroup;
  design: BookDesign | null;
  /** True for reviewers: look, don't change. */
  readOnly?: boolean;
  onDesignChange: (design: BookDesign) => void;
  /** Replace the book's pages (the editor records an undo step first). */
  onCommit: (pages: BookPage[], selectPageId?: string) => void;
  onSelectPage: (pageId: string) => void;
  onClose: () => void;
}

type Tab = "layout" | "design" | "check" | "pages";
type Size = { width: number; height: number };

const FIELD = "h-8 w-full min-w-0 rounded-row-sm border border-hairline bg-panel px-2 text-helper text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent";
const PRIVATE_LABEL = "Private picture";
const CATEGORIES: { value: LayoutCategory; label: string }[] = [
  { value: "picture-book", label: "Story" },
  { value: "cover", label: "Cover" },
  { value: "matter", label: "Book pages" },
  { value: "coloring", label: "Coloring" },
];

/** Option and basis names (shown through t()). */
const OPTION_LABEL: Record<string, { label: string }> = {
  top: { label: "Words on top" },
  bottom: { label: "Words below" },
  contain: { label: "Whole picture" },
  cover: { label: "Fill (crop)" },
  left: { label: "Picture left" },
  right: { label: "Picture right" },
  page: { label: "One page" },
  spread: { label: "Two pages" },
  automatic: { label: "Measured" },
  heuristic: { label: "Heuristic" },
  manual: { label: "From your review" },
};
const optionLabel = (v: string, t: TFunction) => (OPTION_LABEL[v] ? t(OPTION_LABEL[v].label) : v);

/** What each note or finding means, in words that are translated (the engine's own messages carry the numbers). */
const EXPLAIN: Record<string, string> = {
  "art.crop": "The picture is cropped to fill its box (nothing is cut from the file). Approve the crop to apply.",
  "art.missing": "This layout needs a picture, and the page has none.",
  "art.not_wide": "The picture isn't wide enough for a panorama — it will have empty space or a heavy crop.",
  "text.overflow": "The words don't fit at the smallest readable size for this age — shorten them or choose another layout.",
  "spread.gutter": "Something important may sit in the fold between the two pages.",
  "cover.title_missing": "The title is empty — a placeholder marks its place until you write it.",
  "matter.empty": "A field is empty — a placeholder marks its place. Nothing is filled in for you.",
  "coloring.no_title": "No title or instruction given — the page is laid out without one.",
  "layout.empty_text": "A text box is empty.",
  "layout.text_overflow": "The words don't fit in their box.",
  "layout.long_word": "A word is wider than its line and was broken.",
  "layout.text_clipped": "Words run off the page.",
  "layout.text_unsafe": "Words sit outside the safe area, near the edge.",
  "layout.text_gutter": "Words sit in the fold.",
  "layout.min_size": "Text is smaller than the readable size for this age.",
  "layout.missing_glyphs": "The font has no letters for some characters — they will show in another font.",
  "layout.contrast": "The words may be hard to read against what is behind them.",
  "layout.missing_art": "A picture is missing.",
  "layout.art_private": "A private picture — not measured here.",
  "layout.art_unmeasured": "The picture's size couldn't be read.",
  "layout.distortion": "The picture is stretched out of shape.",
  "layout.resolution": "The picture is too small for its size on the page — it may look soft.",
  "layout.art_unsafe": "The picture's edge is near the trim without bleeding off.",
  "layout.art_gutter": "The picture crosses the fold.",
  "layout.coloring_background": "Coloring pages should be white behind the outlines.",
  "layout.coloring_text_colour": "Text on a coloring page should be black.",
  "layout.coloring_decor": "A coloring page should have no decorative fills.",
  "layout.coloring_margin": "The picture is too close to the edge for a coloring page.",
};

const explain = (code: string, t: TFunction) => {
  const key = Object.keys(EXPLAIN).find((k) => code === k || code.startsWith(`${k}.`));
  return key ? t(EXPLAIN[key]) : null;
};

const familyCategory = (page: BookPage): LayoutCategory => layoutFamily(page.editorial?.layout)?.category ?? (page.isCover ? "cover" : page.inColor === false ? "coloring" : "picture-book");

/** The page's content, with the picture's natural size filled in (or null when it can't be known). */
function withArtSize(h: Harvest, page: BookPage, sizes: Record<string, Size | null | undefined>): Harvest {
  const art = h.content.art;
  if (!art || (art.width > 0 && art.height > 0)) return h;
  const known = sizes[art.src];
  if (known) return { ...h, content: { ...h.content, art: { ...art, width: known.width, height: known.height } } };
  // A private picture can't be read here: its placed shape (kept in proportion when it was placed) stands in.
  if (tokenId(art.src)) {
    const stamp = page.objects.find((o): o is StampData => o.kind === "stamp" && o.src === art.src);
    if (stamp) return { ...h, content: { ...h.content, art: { ...art, width: Math.round(Math.abs(stamp.width * stamp.scaleX) * 4), height: Math.round(Math.abs(stamp.height * stamp.scaleY) * 4) } } };
  }
  return h;
}

const artKnown = (h: Harvest) => !h.content.art || (h.content.art.width > 0 && h.content.art.height > 0);

function defaultParams(f: LayoutFamily): LayoutParams {
  const p: LayoutParams = {};
  if (f.options.textPlace) p.textPlace = f.options.textPlace[0];
  if (f.options.artFit) p.artFit = f.options.artFit[0];
  if (f.options.artSide) p.artSide = f.options.artSide[0];
  if (f.options.span) p.span = f.options.span[0];
  return p;
}

// ---------------------------------------------------------------------------

function PreviewCanvas({ page, space, width, guides, label }: { page: PreviewPage; space: PageSpace; width: number; guides?: boolean; label: string }) {
  const t = useT();
  const ref = useRef<HTMLCanvasElement>(null);
  const W = space.width + 2 * space.bleed;
  const H = space.height + 2 * space.bleed;
  const scale = width / W;
  useEffect(() => {
    if (!ref.current) return;
    const z = pageZones(space);
    void drawPage(ref.current, page, { scale, space, privateLabel: t(PRIVATE_LABEL), guides: guides ? { safe: z.safe } : undefined });
  }, [page, space, scale, guides, t]);
  return <canvas ref={ref} role="img" aria-label={label} style={{ width, height: H * scale }} className="block rounded-[4px] bg-white shadow-resting" />;
}

function NoteRow({ code, level, message, t }: { code: string; level: string; message: string; t: TFunction }) {
  const words = explain(code, t);
  const Icon = level === "failed" || level === "approval" ? AlertTriangle : level === "warning" || level === "needs_human" ? AlertTriangle : Info;
  const tone = level === "failed" ? "text-error" : level === "approval" || level === "warning" || level === "needs_human" ? "text-warning" : "text-ink-muted";
  return (
    <li className="flex gap-2 text-helper text-ink">
      <Icon size={13} className={cn("mt-0.5 shrink-0", tone)} aria-hidden />
      <span>
        {words ?? message}
        {words && <span className="block text-ink-muted">{message}</span>}
      </span>
    </li>
  );
}

// ---------------------------------------------------------------------------

export default function DesignPanel(props: DesignPanelProps) {
  const { pages, activePageId, space, age, readOnly } = props;
  const t = useT();
  const [tab, setTab] = useState<Tab>("layout");
  const [ready, setReady] = useState(false);
  const [sizes, setSizes] = useState<Record<string, Size | null>>({});
  const [findingsBySha, setFindingsBySha] = useState<Record<string, Finding[]> | null>(null);
  const design = useMemo(() => props.design ?? makeDesign(pages.some((p) => p.inColor === false) && !pages.some((p) => p.inColor) ? "coloring-plain" : "classic-storybook", age), [props.design, pages, age]);
  const page = pages.find((p) => p.id === activePageId) ?? pages[0];
  const pageSpace = spaceOf(page, space);

  useEffect(() => {
    let live = true;
    void fontsReady().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);

  // Natural sizes of every picture in the book (read once each).
  const sources = useMemo(() => [...new Set(pages.flatMap((p) => [...p.objects.flatMap((o) => (o.kind === "stamp" && !tokenId(o.src) ? [o.src] : [])), ...(p.background?.image && !tokenId(p.background.image) ? [p.background.image] : [])]))], [pages]);
  useEffect(() => {
    let live = true;
    const missing = sources.filter((s) => !(s in sizes));
    if (!missing.length) return;
    void Promise.all(missing.map(async (s) => [s, await naturalSize(s)] as const)).then((pairs) => live && setSizes((prev) => ({ ...prev, ...Object.fromEntries(pairs) })));
    return () => {
      live = false;
    };
  }, [sources, sizes]);

  // The pictures' quality reviews (read only — suggestions rest on them; a layout never changes a review).
  const shas = useMemo(() => [...new Set(pages.flatMap((p) => p.objects.flatMap((o) => (o.kind === "stamp" ? [pictureSha(o.src)] : [])).concat(pictureSha(p.background?.image))).filter((s): s is string => Boolean(s)))], [pages]);
  const shaKey = shas.join(",");
  useEffect(() => {
    let live = true;
    if (!shaKey) return;
    loadFindingsByPicture(shaKey.split(","))
      .then((r) => live && setFindingsBySha(r ?? {}))
      .catch(() => live && setFindingsBySha({}));
    return () => {
      live = false;
    };
  }, [shaKey]);

  const spaceKey = `${pageSpace.width}x${pageSpace.height}+${pageSpace.bleed}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useMemo<Base>(() => ({ space: pageSpace, design, age, measure: browserMeasure, newId: (k: string) => makeId(k), translate: (s: string) => t(s) }), [spaceKey, design, age, t]);

  return (
    <aside aria-label={t("Book design")} className="absolute bottom-[18px] right-[18px] top-[106px] flex w-[300px] max-w-[calc(100vw-36px)] flex-col gap-3 overflow-y-auto pb-1">
      <div className="flex shrink-0 items-center justify-between px-1">
        <MetaLabel>{t("Book design")}</MetaLabel>
        <button type="button" aria-label={t("Close book design")} onClick={props.onClose} className="flex h-7 w-7 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
          <X size={14} />
        </button>
      </div>
      <SegmentedControl<Tab>
        className="shrink-0"
        value={tab}
        onChange={setTab}
        options={[
          { value: "layout", label: t("Layout") },
          { value: "design", label: t("Style") },
          { value: "check", label: t("Check") },
          { value: "pages", label: t("Pages") },
        ]}
      />
      {!ready && <p className="px-1 text-helper text-ink-muted">{t("Loading the book's fonts…")}</p>}
      {ready && tab === "layout" && <LayoutTab {...props} page={page} pageSpace={pageSpace} base={base} sizes={sizes} findingsBySha={findingsBySha} readOnly={readOnly} />}
      {ready && tab === "design" && <DesignTab {...props} design={design} sizes={sizes} base={base} readOnly={readOnly} />}
      {ready && tab === "check" && <CheckTab pages={pages} space={space} age={age} sizes={sizes} onSelectPage={props.onSelectPage} />}
      {ready && tab === "pages" && <PagesTab pages={pages} space={space} activePageId={activePageId} onSelectPage={props.onSelectPage} />}
    </aside>
  );
}

type Base = { space: PageSpace; design: BookDesign; age: AgeGroup; measure: typeof browserMeasure; newId: (k: string) => string; translate: (s: string) => string };

// ---------------------------------------------------------------------------
// Layout

function LayoutTab(props: DesignPanelProps & { page: BookPage; pageSpace: PageSpace; base: Base; sizes: Record<string, Size | null>; findingsBySha: Record<string, Finding[]> | null }) {
  const { page, pages, base, sizes, readOnly } = props;
  const t = useT();
  const current = layoutFamily(page.editorial?.layout);
  const [category, setCategory] = useState<LayoutCategory>(familyCategory(page));
  const [familyId, setFamilyId] = useState<string>(current?.id ?? layoutsFor(familyCategory(page))[0].id);
  const family = layoutFamily(familyId) ?? LAYOUT_FAMILIES[0];
  const [params, setParams] = useState<LayoutParams>(() => (current ? { ...defaultParams(current), ...(page.editorial?.params ?? {}) } : defaultParams(family)));
  const [fields, setFields] = useState<Partial<EditorialContent>>({});
  const [reset, setReset] = useState(false);
  const [cropOk, setCropOk] = useState(false);
  const [guides, setGuides] = useState(true);
  const [batch, setBatch] = useState<string[] | null>(null);
  const [lastPage, setLastPage] = useState(page.id);

  // Another page: start from what it has.
  if (lastPage !== page.id) {
    setLastPage(page.id);
    const cur = layoutFamily(page.editorial?.layout);
    const cat = familyCategory(page);
    setCategory(cat);
    setFamilyId(cur?.id ?? layoutsFor(cat)[0].id);
    setParams(cur ? { ...defaultParams(cur), ...(page.editorial?.params ?? {}) } : defaultParams(layoutsFor(cat)[0]));
    setFields({});
    setReset(false);
    setCropOk(false);
    setBatch(null);
  }

  const harvest = useMemo(() => {
    const h = withArtSize(contentFromPage(page), page, sizes);
    return { ...h, content: { ...h.content, ...fields } };
  }, [page, sizes, fields]);

  const plan = useMemo<{ plan?: PlannedPage; error?: string }>(() => {
    if (!artKnown(harvest)) return { error: t("The picture's size isn't known yet — wait a moment, or check that the picture loads.") };
    try {
      return { plan: planLayout(page, family, base, params, harvest, () => makeId("page"), { reset }) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [page, family, base, params, harvest, reset, t]);

  const art = harvest.content.art;
  const findings = props.findingsBySha && art ? (props.findingsBySha[pictureSha(art.src) ?? ""] ?? null) : null;
  const suggestions: Suggestion[] = useMemo(
    () => (category === "picture-book" ? suggestLayouts({ art: art && art.width > 0 ? { width: art.width, height: art.height } : null, page: { width: props.pageSpace.width, height: props.pageSpace.height }, findings, current: page.editorial?.layout ?? null, hasText: Boolean(harvest.content.text?.trim()) }) : []),
    [category, art, props.pageSpace, findings, page.editorial?.layout, harvest.content.text]
  );

  const notes: LayoutNote[] = plan.plan?.notes ?? [];
  const needsCropOk = notes.some((n) => n.level === "approval");
  const overrides = manualOverrides(page);
  const canApply = !readOnly && Boolean(plan.plan) && (!needsCropOk || cropOk);

  function choose(id: string, p?: LayoutParams) {
    const f = layoutFamily(id);
    if (!f) return;
    setFamilyId(id);
    setParams(p ?? defaultParams(f));
    setCropOk(false);
  }

  function apply() {
    if (!plan.plan || !canApply) return;
    props.onCommit(commitPlans(pages, [plan.plan]), plan.plan.pages[0].id);
  }

  function insertPage() {
    if (readOnly) return;
    const blank = { ...createPageFromTemplate(page.pageNumber + 1, props.pageSpace), objects: [] };
    try {
      const planned = planLayout(blank, family, base, params, { content: { ...fields }, consumed: [] }, () => makeId("page"));
      const idx = pages.findIndex((p) => p.id === page.id);
      const next = [...pages.slice(0, idx + 1), ...planned.pages, ...pages.slice(idx + 1)].map((p, i) => ({ ...p, pageNumber: i + 1 }));
      props.onCommit(next, planned.pages[0].id);
    } catch {
      /* needs a picture: the button is hidden then */
    }
  }

  const fieldKeys: (keyof EditorialContent)[] = category === "cover" ? ["title", "subtitle", "author", "series"] : family.id === "matter.title" ? ["title", "subtitle", "author"] : category === "matter" ? (["matter.closing"].includes(family.id) ? ["heading"] : ["matter.about", "matter.series"].includes(family.id) ? ["heading", "text"] : ["text"]) : family.id === "pb.text-only" ? ["heading", "text"] : family.id === "coloring.titled" ? ["title"] : ["text"];
  const FIELD_LABEL: Record<string, string> = { title: "Title", subtitle: "Subtitle", author: "Author's name", series: "Series name", heading: "Heading", text: "Words" };

  const preview: PreviewPage[] = plan.plan ? plan.plan.pages : [page];

  return (
    <div className="flex flex-col gap-3">
      <Card className="flex flex-col gap-2 p-3.5">
        <p className="text-card-title font-semibold text-ink">
          {t("Page")} {page.pageNumber} · {current ? t(current.label) : t("Free layout")}
        </p>
        {overrides.length > 0 && <p className="text-helper text-ink-muted">{t("{n} item(s) moved by hand — kept when a layout is applied.", { n: overrides.length })}</p>}
        {findings === null && art && pictureSha(art.src) && <p className="text-helper text-ink-muted">{t("This picture has no quality review — suggestions rest on its shape only.")}</p>}
      </Card>

      {suggestions.length > 0 && (
        <Card className="flex flex-col gap-2 p-3.5">
          <MetaLabel>{t("Suggested")}</MetaLabel>
          <ul className="flex flex-col gap-1.5">
            {suggestions.slice(0, 3).map((s) => (
              <li key={`${s.layout}-${JSON.stringify(s.params)}`}>
                <button type="button" onClick={() => choose(s.layout, { ...defaultParams(layoutFamily(s.layout)!), ...s.params })} className="w-full rounded-row-sm border border-hairline px-2.5 py-2 text-left outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent">
                  <span className="block text-helper font-semibold text-ink">{t(layoutFamily(s.layout)?.label ?? s.layout)}</span>
                  <span className="block text-helper text-ink-muted">{s.reason}</span>
                  <MetaLabel className="mt-1 block">
                    {optionLabel(s.basis, t)}
                    {s.crops ? ` · ${t("crops the picture")}` : ""}
                  </MetaLabel>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-helper text-ink-muted">{t("Nothing changes until you apply it.")}</p>
        </Card>
      )}

      <Card className="flex flex-col gap-2.5 p-3.5">
        <label className="flex flex-col gap-1 text-helper text-ink-secondary">
          {t("Kind of page")}
          <select
            aria-label={t("Kind of page")}
            className={FIELD}
            value={category}
            onChange={(e) => {
              const c = e.target.value as LayoutCategory;
              setCategory(c);
              choose(c === "cover" && layoutFamily(layoutOf(base.design).cover) ? layoutOf(base.design).cover : layoutsFor(c)[0].id);
            }}
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {t(c.label)}
              </option>
            ))}
          </select>
        </label>
        <div role="radiogroup" aria-label={t("Layout")} className="grid grid-cols-2 gap-1.5">
          {layoutsFor(category).map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={f.id === familyId} onClick={() => choose(f.id)} className={cn("rounded-row-sm border px-2 py-1.5 text-left text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", f.id === familyId ? "border-accent bg-accent-tint text-ink" : "border-hairline text-ink-secondary hover:bg-inset")}>
              {f.letter && <span className="mr-1 font-semibold text-accent">{f.letter}</span>}
              {t(f.label)}
            </button>
          ))}
        </div>
        <p className="text-helper text-ink-muted">{t(family.description)}</p>

        {family.options.textPlace && (
          <SegmentedControl<string> value={String(params.textPlace ?? family.options.textPlace[0])} onChange={(v) => setParams({ ...params, textPlace: v })} options={family.options.textPlace.map((v) => ({ value: v, label: v === "left" ? t("Words upper left") : v === "right" ? t("Words upper right") : optionLabel(v, t) }))} />
        )}
        {family.options.artFit && (
          <SegmentedControl<string> value={String(params.artFit ?? family.options.artFit[0])} onChange={(v) => { setParams({ ...params, artFit: v }); setCropOk(false); }} options={family.options.artFit.map((v) => ({ value: v, label: optionLabel(v, t) }))} />
        )}
        {family.options.artSide && (
          <SegmentedControl<string> value={String(params.artSide ?? family.options.artSide[0])} onChange={(v) => setParams({ ...params, artSide: v })} options={family.options.artSide.map((v) => ({ value: v, label: optionLabel(v, t) }))} />
        )}
        {family.options.span && (
          <SegmentedControl<string> value={String(params.span ?? family.options.span[0])} onChange={(v) => setParams({ ...params, span: v })} options={family.options.span.map((v) => ({ value: v, label: optionLabel(v, t) }))} />
        )}

        {fieldKeys.map((k) => (
          <label key={k} className="flex flex-col gap-1 text-helper text-ink-secondary">
            {t(FIELD_LABEL[k])}
            {k === "text" ? (
              <textarea rows={3} aria-label={t(FIELD_LABEL[k])} className={cn(FIELD, "h-auto py-1.5")} value={String(fields[k] ?? harvest.content[k] ?? "")} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
            ) : (
              <input aria-label={t(FIELD_LABEL[k])} className={FIELD} value={String(fields[k] ?? harvest.content[k] ?? "")} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
            )}
          </label>
        ))}
      </Card>

      <Card className="flex flex-col gap-2.5 p-3.5">
        <div className="flex items-center justify-between">
          <MetaLabel>{t("Preview")}</MetaLabel>
          <Toggle checked={guides} onChange={setGuides} label={t("Guides")} />
        </div>
        <div className="flex justify-center gap-1.5">
          {preview.map((p, i) => (
            <PreviewCanvas key={i} page={p} space={spaceOf(p as BookPage, props.pageSpace)} width={preview.length > 1 ? 128 : 236} guides={guides} label={t("Preview of page {n}", { n: page.pageNumber + i })} />
          ))}
        </div>
        {guides && <p className="text-helper text-ink-muted">{t("Blue dashes: the safe area. Guides are never exported.")}</p>}
        {plan.error && <p className="text-helper text-error">{plan.error}</p>}
        {notes.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {notes.map((n, i) => (
              <NoteRow key={i} code={n.code} level={n.level} message={n.message} t={t} />
            ))}
          </ul>
        )}
        {needsCropOk && (
          <label className="flex items-start gap-2 text-helper text-ink">
            <input type="checkbox" checked={cropOk} onChange={(e) => setCropOk(e.target.checked)} className="mt-0.5" />
            {t("I've looked at the crop and approve it")}
          </label>
        )}
        {page.editorial && (
          <label className="flex items-start gap-2 text-helper text-ink">
            <input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} className="mt-0.5" />
            {t("Reset items I moved by hand")}
          </label>
        )}
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Check size={14} />} disabled={!canApply} onClick={apply}>
              {t("Apply to this page")}
            </Button>
            {(category === "matter" || (category === "picture-book" && family.id === "pb.text-only")) && (
              <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={insertPage}>
                {t("Insert as a new page")}
              </Button>
            )}
            {family.pages === 1 && (category === "picture-book" || category === "coloring") && (
              <Button size="sm" variant="ghost" onClick={() => setBatch(batch ? null : [])}>
                {t("Apply to several pages…")}
              </Button>
            )}
          </div>
        )}
      </Card>

      {batch && <BatchCard {...props} family={family} params={params} batch={batch} setBatch={setBatch} />}
    </div>
  );
}

function BatchCard(props: DesignPanelProps & { base: Base; sizes: Record<string, Size | null>; family: LayoutFamily; params: LayoutParams; batch: string[]; setBatch: (b: string[] | null) => void }) {
  const { pages, base, sizes, family, params, batch, setBatch } = props;
  const t = useT();
  const [cropOk, setCropOk] = useState(false);
  const candidates = pages.filter((p) => !p.isBlankBack && !p.isCover);
  const plans = useMemo(
    () =>
      batch.map((id) => {
        const p = pages.find((x) => x.id === id)!;
        const h = withArtSize(contentFromPage(p), p, sizes);
        if (!artKnown(h)) return { id, error: t("The picture's size isn't known yet — wait a moment, or check that the picture loads.") };
        try {
          return { id, plan: planLayout(p, family, { ...base, space: spaceOf(p, base.space) }, params, h, () => makeId("page")) };
        } catch (e) {
          return { id, error: e instanceof Error ? e.message : String(e) };
        }
      }),
    [batch, pages, sizes, family, base, params, t]
  );
  const ok = plans.flatMap((x) => (x.plan ? [x.plan] : []));
  const crops = ok.some((p) => p.notes.some((n) => n.level === "approval"));
  return (
    <Card className="flex flex-col gap-2 p-3.5">
      <MetaLabel>{t("Apply “{name}” to", { name: t(family.label) })}</MetaLabel>
      <ul className="flex max-h-[220px] flex-col gap-1 overflow-y-auto">
        {candidates.map((p) => {
          const r = plans.find((x) => x.id === p.id);
          return (
            <li key={p.id}>
              <label className="flex items-start gap-2 text-helper text-ink">
                <input type="checkbox" checked={batch.includes(p.id)} onChange={(e) => setBatch(e.target.checked ? [...batch, p.id] : batch.filter((x) => x !== p.id))} className="mt-0.5" />
                <span>
                  {t("Page")} {p.pageNumber}
                  {r?.error && <span className="block text-error">{r.error}</span>}
                  {r?.plan && r.plan.notes.filter((n) => n.level !== "info").length > 0 && <span className="block text-warning">{t("{n} note(s) — open the page to see them", { n: r.plan.notes.filter((n) => n.level !== "info").length })}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {crops && (
        <label className="flex items-start gap-2 text-helper text-ink">
          <input type="checkbox" checked={cropOk} onChange={(e) => setCropOk(e.target.checked)} className="mt-0.5" />
          {t("Some pictures will be cropped — I approve the crops")}
        </label>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={!ok.length || (crops && !cropOk)} onClick={() => { props.onCommit(commitPlans(pages, ok)); setBatch(null); }}>
          {t("Apply to {n} page(s)", { n: ok.length })}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setBatch(null)}>
          {t("Cancel")}
        </Button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Book style

function DesignTab(props: DesignPanelProps & { design: BookDesign; base: Base; sizes: Record<string, Size | null> }) {
  const { design, age, pages, readOnly, base, sizes } = props;
  const t = useT();
  const min = MIN_SIZE[age];
  const greekFonts = FONT_OPTIONS.filter((f) => f.greek && f.google);
  const set = (d: BookDesign) => !readOnly && props.onDesignChange(d);
  const setFont = (roles: (keyof BookDesign["styles"])[], fontFamily: string) => set({ ...design, styles: Object.fromEntries(Object.entries(design.styles).map(([r, s]) => [r, roles.includes(r as keyof BookDesign["styles"]) ? { ...s, fontFamily } : s])) as BookDesign["styles"] });
  const laidOut = pages.filter((p) => layoutFamily(p.editorial?.layout));
  const [themeCover, setThemeCover] = useState(true);

  function reapply() {
    const plans: PlannedPage[] = [];
    const L = layoutOf(design);
    const restyle = themeValues(design);
    for (const p of laidOut) {
      let f = layoutFamily(p.editorial!.layout)!;
      // The cover can take the theme's own cover composition (asked for with the checkbox).
      if (themeCover && f.category === "cover" && layoutFamily(L.cover)) f = layoutFamily(L.cover)!;
      const h = withArtSize(contentFromPage(p), p, sizes);
      if (!artKnown(h)) continue;
      const b = { ...base, design, space: spaceOf(p, base.space) };
      const params = f.id === p.editorial!.layout ? (p.editorial!.params ?? {}) : {};
      try {
        const part = params.part;
        if (part) {
          // One page of a two-page family (a spread's picture or words): lay out the pair, keep this page's half.
          const r = f.place({ ...b, content: h.content, params });
          const laid = r.pages.find((x) => x.editorial.params?.part === part);
          if (laid) {
            const applied = applyLaidOut(p, laid, h, { restyle });
            plans.push({ pageId: p.id, pages: [applied.page], notes: r.notes, report: applied.report });
          }
        } else plans.push(planLayout(p, f, b, params, h, () => makeId("page"), { restyle }));
      } catch {
        /* skipped: reported by the count below */
      }
    }
    props.onCommit(commitPlans(pages, plans.map((pl) => ({ ...pl, pages: pl.pages.slice(0, 1) }))));
  }

  return (
    <div className="flex flex-col gap-3">
      <Card className="flex flex-col gap-2.5 p-3.5">
        <MetaLabel>{t("Book theme")}</MetaLabel>
        <div role="radiogroup" aria-label={t("Book theme")} className="flex flex-col gap-2">
          {DESIGN_PRESETS.map((p) => {
            const d = p.make(age);
            const active = p.id === design.preset;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={readOnly}
                onClick={() => set(makeDesign(p.id, age))}
                className={cn("flex items-stretch gap-3 rounded-row-sm border p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent", active ? "border-accent bg-accent-tint" : "border-hairline hover:bg-inset")}
              >
                <span aria-hidden className="flex w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-[6px] border border-hairline" style={{ background: d.colors.paper }}>
                  <span style={{ fontFamily: d.styles.title.fontFamily, fontWeight: d.styles.title.fontWeight, color: d.styles.title.color, fontSize: 20, lineHeight: 1 }}>Αα</span>
                  <span className="flex gap-0.5">
                    {[d.colors.ink, ...d.colors.accent.slice(0, 2)].map((c, i) => (
                      <span key={i} className="h-2 w-2 rounded-full" style={{ background: c }} />
                    ))}
                  </span>
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-helper font-semibold text-ink">{t(p.label)}</span>
                  <span className="text-helper text-ink-muted">{t(p.description)}</span>
                </span>
              </button>
            );
          })}
        </div>
        {!props.design && <p className="text-helper text-warning">{t("Not saved yet — choose or change something to keep a style for this book.")}</p>}
      </Card>
      <Card className="flex flex-col gap-2.5 p-3.5">
        <MetaLabel>{t("Letters")}</MetaLabel>
        {(
          [
            ["Story text", ["body", "subtitle", "caption", "pageNumber"], design.styles.body.fontFamily],
            ["Titles", ["title", "heading"], design.styles.title.fontFamily],
          ] as const
        ).map(([label, roles, value]) => (
          <label key={label} className="flex flex-col gap-1 text-helper text-ink-secondary">
            {t(label)}
            <select className={FIELD} disabled={readOnly} value={value} onChange={(e) => setFont([...roles], e.target.value)}>
              {!greekFonts.some((f) => f.value === value) && <option value={value}>{value}</option>}
              {greekFonts.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="flex flex-col gap-1 text-helper text-ink-secondary">
          {t("Story text size (pt) — at least {n} for this age", { n: min.body })}
          <input
            type="number"
            className={FIELD}
            disabled={readOnly}
            min={min.body}
            max={48}
            value={design.styles.body.fontSize}
            onChange={(e) => {
              const v = Math.max(min.body, Math.min(48, Number(e.target.value) || min.body));
              set({ ...design, styles: { ...design.styles, body: { ...design.styles.body, fontSize: v } } });
            }}
          />
        </label>
        <p className="text-helper text-ink-muted">{t("Only fonts with full Greek are offered. Text is never set below the readable size for the reader's age.")}</p>
      </Card>
      <Card className="flex flex-col gap-2.5 p-3.5">
        <MetaLabel>{t("Colours")}</MetaLabel>
        {(
          [
            ["Paper", design.colors.paper, (v: string) => set({ ...design, colors: { ...design.colors, paper: v } })],
            ["Text", design.colors.ink, (v: string) => set({ ...design, colors: { ...design.colors, ink: v }, styles: Object.fromEntries(Object.entries(design.styles).map(([r, s]) => [r, { ...s, color: v }])) as BookDesign["styles"] })],
            ["Accent", design.colors.accent[0] ?? "#000000", (v: string) => set({ ...design, colors: { ...design.colors, accent: [v, ...design.colors.accent.slice(1)] }, frame: { ...design.frame, color: v } })],
          ] as const
        ).map(([label, value, onChange]) => (
          <label key={label} className="flex items-center justify-between gap-2 text-helper text-ink-secondary">
            {t(label)}
            <input type="color" disabled={readOnly} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="h-7 w-12 cursor-pointer rounded border border-hairline bg-panel" />
          </label>
        ))}
        <label className="flex flex-col gap-1 text-helper text-ink-secondary">
          {t("Frame")}
          <select className={FIELD} disabled={readOnly} value={design.frame.kind} onChange={(e) => set({ ...design, frame: { ...design.frame, kind: e.target.value as BookDesign["frame"]["kind"] } })}>
            <option value="none">{t("None")}</option>
            <option value="line">{t("Thin line")}</option>
            <option value="rounded">{t("Rounded")}</option>
            <option value="mat">{t("Soft mount")}</option>
          </select>
        </label>
      </Card>
      {!readOnly && (
        <Card className="flex flex-col gap-2 p-3.5">
          <p className="text-helper text-ink-muted">{t("{n} page(s) use a layout. Applying the style lays them out again; items you moved by hand stay where they are.", { n: laidOut.length })}</p>
          <label className="flex items-start gap-2 text-helper text-ink">
            <input type="checkbox" checked={themeCover} onChange={(e) => setThemeCover(e.target.checked)} className="mt-0.5" />
            {t("Use the theme's cover composition")}
          </label>
          <Button size="sm" icon={<RotateCcw size={14} />} disabled={!laidOut.length} onClick={reapply}>
            {t("Apply the theme to the book")}
          </Button>
          <p className="text-helper text-ink-muted">{t("One undo step reverses it.")}</p>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Check

function CheckTab({ pages, space, age, sizes, onSelectPage }: { pages: BookPage[]; space: PageSpace; age: AgeGroup; sizes: Record<string, Size | null>; onSelectPage: (id: string) => void }) {
  const t = useT();
  const results = useMemo(() => pages.map((p) => ({ page: p, findings: checkLayout({ page: p, space: spaceOf(p, space), age, measure: browserMeasure, sizes: Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, v ?? undefined])), output: "digital" }) })), [pages, space, age, sizes]);
  const sum = summarise(results.map((r) => r.findings));
  const shown = results.filter((r) => r.findings.some((f) => f.result !== "passed"));
  return (
    <div className="flex flex-col gap-3">
      <Card className="flex flex-col gap-1.5 p-3.5">
        <MetaLabel>{t("Layout check")}</MetaLabel>
        <p className="text-helper text-ink">
          {t("{f} problem(s), {w} to look at, {n} not checked — {p} page(s).", { f: sum.failed, w: sum.warnings, n: sum.notEvaluated, p: sum.pages })}
        </p>
        <p className="text-helper text-ink-muted">{t("Words, margins, folds, sizes and readability only — the pictures' own reviews are separate and aren't changed by layouts.")}</p>
      </Card>
      {shown.length === 0 && <p className="px-1 text-helper text-ink-muted">{t("Nothing to look at.")}</p>}
      {shown.map(({ page, findings }) => (
        <Card key={page.id} className="flex flex-col gap-2 p-3.5">
          <button type="button" onClick={() => onSelectPage(page.id)} className="self-start text-helper font-semibold text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">
            {t("Page")} {page.pageNumber}
          </button>
          <ul className="flex flex-col gap-1.5">
            {findings
              .filter((f) => f.result !== "passed")
              .map((f, i) => (
                <NoteRow key={i} code={f.code} level={f.result} message={f.message} t={t} />
              ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pages overview

function PagesTab({ pages, space, activePageId, onSelectPage }: { pages: BookPage[]; space: PageSpace; activePageId: string; onSelectPage: (id: string) => void }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {pages.map((p) => {
        const f = layoutFamily(p.editorial?.layout);
        return (
          <button key={p.id} type="button" aria-current={p.id === activePageId ? "page" : undefined} onClick={() => onSelectPage(p.id)} className={cn("flex flex-col items-center gap-1 rounded-row-sm border p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-accent", p.id === activePageId ? "border-accent" : "border-hairline hover:bg-inset")}>
            <PreviewCanvas page={p} space={spaceOf(p, space)} width={120} label={t("Page {n}", { n: p.pageNumber })} />
            <span className="text-helper text-ink-secondary">
              {p.pageNumber} · {f ? (f.letter ? `${f.letter} ` : "") + t(f.label) : t("Free layout")}
            </span>
          </button>
        );
      })}
    </div>
  );
}
