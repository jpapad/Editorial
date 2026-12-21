"use client";

import { BookOpen, Calculator, Clapperboard, Download, History, Images, Languages, PackageOpen, Printer, UserRound, LayoutTemplate, Loader2, ShoppingBag, Sparkles, Type } from "lucide-react";
import Card from "@/components/studio/ui/Card";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import Toggle from "@/components/studio/ui/Toggle";
import { MIN_PAGES, PAPER_OPTIONS, SPINE_TEXT_MIN_PAGES, type CoverLayout } from "@/utils/coverGeometry";
import type { PaperType } from "@/types/editor";
import { useT } from "@/lib/i18n";
import { useState } from "react";
import { COVER_STYLES, type CoverStyle } from "@/utils/coverTemplates";

const fmtIn = (pt: number) => `${(pt / 72).toFixed(3)} in`;

/** Book-wide print settings, shown under the Page card in Draw mode. */
export function BookPrintCard({
  trimLabel,
  bleed,
  onToggleBleed,
  converting,
  onOpenListing,
  onShareTemplate,
  onOpenMockups,
  onOpenVersions,
  onOpenPrintAtHome,
  onOpenPack,
  onMakeDigital,
  makingDigital = false,
  onOpenProfit,
  onOpenPersonalize,
  onOpenTranslate,
  onOpenVideo,
}: {
  trimLabel: string;
  bleed: boolean;
  onToggleBleed: (on: boolean) => void;
  converting: boolean;
  onOpenListing: () => void;
  onShareTemplate: () => void;
  onOpenMockups: () => void;
  onOpenVersions: () => void;
  onOpenPrintAtHome: () => void;
  onOpenPack: () => void;
  /** A print book: make a digital edition as a new book (this one unchanged). */
  onMakeDigital?: () => void;
  makingDigital?: boolean;
  onOpenProfit: () => void;
  onOpenPersonalize: () => void;
  onOpenTranslate: () => void;
  onOpenVideo: () => void;
}) {
  const t = useT();
  return (
    <Card className="flex shrink-0 flex-col gap-2.5 p-4">
      <div className="flex items-center justify-between">
        <p className="text-card-title font-semibold text-ink">{t("Book print")}</p>
        <MetaLabel>{trimLabel}</MetaLabel>
      </div>
      <Toggle checked={bleed} onChange={onToggleBleed} label={t("Print to the edge (bleed)")} />
      <p className="text-helper text-ink-muted">
        {bleed
          ? t("Pages extend 0.125 in past the trim (the tinted band). Art that should reach the paper's edge must fill it; it gets cut off.")
          : t("White margin around every page. Turn on bleed for art that runs off the edge.")}
      </p>
      {converting && (
        <p className="flex items-center gap-1.5 text-helper text-ink-secondary">
          <Loader2 size={12} className="animate-spin" /> {t("Resizing pages…")}
        </p>
      )}
      {bleed && onMakeDigital && (
        <>
          <Button variant="secondary" size="sm" icon={makingDigital ? <Loader2 size={13} className="animate-spin" /> : <BookOpen size={13} />} onClick={onMakeDigital} disabled={makingDigital}>
            {makingDigital ? t("Making the digital edition…") : t("Make a digital edition (a copy)")}
          </Button>
          <p className="text-helper text-ink-muted">{t("A new book beside this one: laid out in a page design for screens, with real text and no blank pages. This print book is not changed.")}</p>
        </>
      )}
      <Button variant="secondary" size="sm" icon={<ShoppingBag size={13} />} onClick={onOpenListing}>
        {t("Amazon listing kit")}
      </Button>
      <Button variant="secondary" size="sm" icon={<Calculator size={13} />} onClick={onOpenProfit}>
        {t("Price & royalty")}
      </Button>
      <Button variant="secondary" size="sm" icon={<Images size={13} />} onClick={onOpenMockups}>
        {t("Listing mockups")}
      </Button>
      <Button variant="secondary" size="sm" icon={<Printer size={13} />} onClick={onOpenPrintAtHome}>
        {t("Print at home")}
      </Button>
      <Button variant="secondary" size="sm" icon={<PackageOpen size={13} />} onClick={onOpenPack}>
        {t("Digital download pack")}
      </Button>
      <Button variant="secondary" size="sm" icon={<Clapperboard size={13} />} onClick={onOpenVideo}>
        {t("Video (read aloud)")}
      </Button>
      <Button variant="ghost" size="sm" icon={<UserRound size={13} />} onClick={onOpenPersonalize}>
        {t("Personalize for a child")}
      </Button>
      <Button variant="ghost" size="sm" icon={<Languages size={13} />} onClick={onOpenTranslate}>
        {t("Translate the book")}
      </Button>
      <Button variant="ghost" size="sm" icon={<History size={13} />} onClick={onOpenVersions}>
        {t("Version history")}
      </Button>
      <Button variant="ghost" size="sm" icon={<LayoutTemplate size={13} />} onClick={onShareTemplate}>
        {t("Share as a template")}
      </Button>
    </Card>
  );
}

export interface CoverCardProps {
  layout: CoverLayout;
  pageCount: number;
  paper: PaperType;
  onPaperChange: (paper: PaperType) => void;
  backgroundColor: string;
  onBackgroundColorChange: (color: string) => void;
  onAddSpineText: () => void;
  onExportCover: () => void;
  exporting: boolean;
  /** Lays the title, subtitle, author and a picture from the book out on the cover. */
  onApplyLayout: (style: CoverStyle, subtitle: string, author: string) => void;
  /** Whether the book has a picture to put on the cover. */
  hasPicture: boolean;
  /** Paints the whole front cover with AI, title included. Resolves to an error message, or null when it worked. */
  onGenerateAiCover?: (subtitle: string, author: string, description: string) => Promise<string | null>;
}

/** Cover mode's settings: the spine math (page count × paper), background, spine title, cover PDF. */
export function CoverCard(props: CoverCardProps) {
  const { layout, pageCount } = props;
  const tooFew = pageCount < MIN_PAGES;
  const t = useT();
  const [subtitle, setSubtitle] = useState("");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const field = "h-8 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent";
  return (
    <Card className="flex shrink-0 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <BookOpen size={15} className="text-accent" />
        <p className="text-card-title font-semibold text-ink">{t("Paperback cover")}</p>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-helper">
        <dt className="text-ink-muted">{t("Interior pages")}</dt>
        <dd className="text-right font-medium text-ink">{pageCount}</dd>
        <dt className="text-ink-muted">{t("Spine width")}</dt>
        <dd className="text-right font-medium text-ink">{fmtIn(layout.spine)}</dd>
        <dt className="text-ink-muted">{t("Full cover")}</dt>
        <dd className="text-right font-medium text-ink">
          {(layout.space.width / 72).toFixed(3)} × {(layout.space.height / 72).toFixed(3)} in
        </dd>
      </dl>
      {tooFew && <p className="rounded-row-sm bg-warning/15 px-2.5 py-2 text-helper text-ink-secondary">{t("KDP paperbacks need at least {n} pages — the spine is sized for {n} until you add more.", { n: MIN_PAGES })}</p>}

      <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
        <MetaLabel>{t("Ready-made layouts")}</MetaLabel>
        <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={90} placeholder={t("Subtitle (optional)")} aria-label={t("Subtitle (optional)")} className={field} />
        <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={60} placeholder={t("Author (optional)")} aria-label={t("Author (optional)")} className={field} />
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={t("Ready-made layouts")}>
          {COVER_STYLES.map((s) => (
            <Button key={s.value} variant="secondary" size="sm" onClick={() => props.onApplyLayout(s.value, subtitle, author)}>
              {t(s.label)}
            </Button>
          ))}
        </div>
        <p className="text-helper text-ink-muted">
          {props.hasPicture ? t("Uses the book's title and its first picture. Everything stays editable; choosing another layout replaces this one.") : t("Uses the book's title. Add a picture to a page to have it on the cover too.")}
        </p>
      </div>

      {props.onGenerateAiCover && (
        <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
          <MetaLabel>{t("Cover art with AI")}</MetaLabel>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 400))}
            rows={2}
            placeholder={t("What should it show? e.g. happy farm animals in a sunny meadow")}
            aria-label={t("What should the cover show?")}
            className="rounded-row-sm border border-hairline bg-panel px-2 py-1.5 text-body text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <Button
            variant="dark"
            size="sm"
            icon={aiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            disabled={aiBusy}
            onClick={async () => {
              setAiBusy(true);
              setAiError(null);
              setAiError(await props.onGenerateAiCover!(subtitle, author, description));
              setAiBusy(false);
            }}
          >
            {aiBusy ? t("Painting the cover… (about 30 s)") : t("Paint the front cover")}
          </Button>
          {aiError && <p className="text-helper text-error">{aiError}</p>}
          <p className="text-helper text-ink-muted">{t("A finished color illustration with the title, subtitle and author lettered in, filling the front. Check the spelling before you publish. Uses 1 AI credit.")}</p>
        </div>
      )}

      <label className="flex flex-col gap-1 border-t border-hairline pt-3">
        <MetaLabel>{t("Paper")}</MetaLabel>
        <select
          value={props.paper}
          onChange={(e) => props.onPaperChange(e.target.value as PaperType)}
          className="h-8 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {PAPER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {t(o.label)}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-center justify-between text-helper text-ink-secondary">
        {t("Background color")}
        <input type="color" value={props.backgroundColor} onChange={(e) => props.onBackgroundColorChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded-row-sm border border-hairline" />
      </label>

      <div className="flex flex-col gap-1">
        <Button variant="secondary" size="sm" icon={<Type size={13} />} onClick={props.onAddSpineText} disabled={!layout.spineTextAllowed}>
          {t("Add spine title")}
        </Button>
        {!layout.spineTextAllowed && <p className="text-helper text-ink-muted">{t("KDP allows spine text from {n} pages up.", { n: SPINE_TEXT_MIN_PAGES })}</p>}
      </div>

      <Button variant="primary" size="sm" icon={props.exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} onClick={props.onExportCover} disabled={props.exporting}>
        {t("Export cover PDF")}
      </Button>
      <p className="text-helper text-ink-muted">{t("Upload this PDF as the paperback cover in KDP. The dashed orange lines are the spine folds; keep text inside the blue areas.")}</p>
    </Card>
  );
}
