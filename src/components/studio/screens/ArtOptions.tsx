"use client";

import { useState } from "react";
import { cn } from "@/utils/cn";
import Toggle from "@/components/studio/ui/Toggle";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { useT, type TFunction } from "@/lib/i18n";
import { PAGE_PROBLEMS, type PageProblem } from "@/lib/pageProblems";
import { FEATURES } from "@/lib/features";
import { cleanSnapshot, presetById, snapshotOf, type StyleOutput, type StyleSnapshot } from "@/lib/styleLibrary";
import StyleGallery from "@/components/studio/screens/StyleGallery";

/**
 * How a book's pictures are made — shared by "New book from a description",
 * "Story book" and the editor's page series:
 *  - quality: Google's fast model, or Pro (sharper, truer to the subject; 2K line art, 4K color);
 *  - sameStyle: every page follows page 1's drawing style (it's sent along as a reference);
 *  - check: the AI looks at each page and draws it once more if it finds a clear problem.
 *  - styleSpec: a drawing style from the Style Library, frozen when picked (its
 *    version and settings travel with every picture, so a later change to the
 *    library doesn't silently change a book being made). Coloring pages keep
 *    their line-art rules; the style is only added to them.
 * Remembered on this device.
 */
export interface ArtOptionsValue {
  quality: "draft" | "print";
  sameStyle: boolean;
  check: boolean;
  styleSpec?: StyleSnapshot;
}

/** The chosen style, when it fits the pictures being made (a color style is never sent for line art, nor the other way). */
export function styleFor(value: ArtOptionsValue, output: StyleOutput): StyleSnapshot | undefined {
  return FEATURES.styleLibrary && value.styleSpec?.output === output ? value.styleSpec : undefined;
}

const KEY = "pagewright-art-options";
const DEFAULTS: ArtOptionsValue = { quality: "draft", sameStyle: true, check: true };

function stored(): ArtOptionsValue {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ArtOptionsValue> | null;
    const styleSpec = cleanSnapshot(raw?.styleSpec) ?? undefined;
    return { quality: raw?.quality === "print" ? "print" : "draft", sameStyle: raw?.sameStyle !== false, check: raw?.check !== false, ...(styleSpec ? { styleSpec } : {}) };
  } catch {
    return DEFAULTS;
  }
}

export function useArtOptions(): [ArtOptionsValue, (next: ArtOptionsValue) => void] {
  const [value, setValue] = useState<ArtOptionsValue>(() => (typeof window === "undefined" ? DEFAULTS : stored()));
  return [
    value,
    (next) => {
      setValue(next);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // not remembered in private mode
      }
    },
  ];
}

export default function ArtOptions({ value, onChange, showSameStyle = true, compact = false, output }: { value: ArtOptionsValue; onChange: (next: ArtOptionsValue) => void; showSameStyle?: boolean; compact?: boolean; /** Which pictures these are — shows the drawing-style choice. */ output?: StyleOutput }) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const style = output ? styleFor(value, output) : undefined;
  const choices = [
    { quality: "draft" as const, label: t("Fast"), hint: t("A few seconds a page") },
    { quality: "print" as const, label: t("Professional"), hint: t("Sharper and truer, ~25 s a page") },
  ];
  return (
    <fieldset className={cn("flex flex-col gap-2", !compact && "rounded-row-sm border border-hairline p-3")}>
      <legend className={cn(compact ? "sr-only" : "px-1 text-card-title font-semibold text-ink")}>{t("Pictures")}</legend>
      <MetaLabel>{t("Picture quality")}</MetaLabel>
      <div role="radiogroup" aria-label={t("Picture quality")} className="grid grid-cols-2 gap-1.5">
        {choices.map((c) => (
          <button
            key={c.quality}
            type="button"
            role="radio"
            aria-checked={value.quality === c.quality}
            onClick={() => onChange({ ...value, quality: c.quality })}
            className={cn("flex flex-col items-start rounded-row-sm border px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent", value.quality === c.quality ? "border-accent bg-accent-tint" : "border-hairline hover:bg-inset-alt")}
          >
            <span className={cn("text-body font-semibold", value.quality === c.quality ? "text-accent" : "text-ink")}>{c.label}</span>
            <span className="text-helper text-ink-muted">{c.hint}</span>
          </button>
        ))}
      </div>
      {output && FEATURES.styleLibrary && (
        <div className="flex flex-col gap-1.5">
          <MetaLabel>{t("Drawing style")}</MetaLabel>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body text-ink" data-testid="art-style-name">
              {style ? t("{name} · v{version}", { name: style.name, version: style.version }) : t("Default")}
            </span>
            <button type="button" onClick={() => setPicking(!picking)} aria-expanded={picking} className="rounded-row-sm border border-hairline px-2 py-1 text-helper font-semibold text-ink outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
              {picking ? t("Close styles") : t("Choose a style…")}
            </button>
            {style && (
              <button type="button" onClick={() => onChange({ ...value, styleSpec: undefined })} className="rounded-row-sm px-2 py-1 text-helper text-ink-muted outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
                {t("Use the default")}
              </button>
            )}
          </div>
          {output === "lineart" && <p className="text-helper text-ink-muted">{t("Coloring pages stay clean black outlines on white — the style only shapes the drawing.")}</p>}
          {picking && (
            <StyleGallery
              value={style?.id ?? ""}
              output={output}
              category={output === "lineart" ? "coloring-book" : "picture-book"}
              paletteId={style?.paletteId}
              onPalette={(paletteId) => {
                const preset = style && presetById(style.id);
                if (preset) onChange({ ...value, styleSpec: snapshotOf(preset, { paletteId }) });
              }}
              onChange={(preset) => onChange({ ...value, styleSpec: snapshotOf(preset) })}
            />
          )}
        </div>
      )}
      {showSameStyle && <Toggle checked={value.sameStyle} onChange={(sameStyle) => onChange({ ...value, sameStyle })} label={t("Same drawing style on every page")} />}
      <Toggle checked={value.check} onChange={(check) => onChange({ ...value, check })} label={t("AI check of every page")} />
      {value.check && <p className="text-helper text-ink-muted">{t("A page with a clear problem (gray shading, text, cut off, drawing mistakes) is drawn once more — one more AI credit.")}</p>}
    </fieldset>
  );
}

/** "Redrawn after the check" / "Check: Gray shading, Has color" — under a finished page in the progress lists. */
export function pictureNote(t: TFunction, picture: { redrawn: boolean; problems: PageProblem[] }): string | undefined {
  if (picture.problems.length) return t("Check: {problems}", { problems: picture.problems.map((p) => t(PAGE_PROBLEMS[p.code].label)).join(", ") });
  return picture.redrawn ? t("Redrawn after the AI check") : undefined;
}
