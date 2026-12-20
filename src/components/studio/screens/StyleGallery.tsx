"use client";

// The Visual Style Gallery (Pagewright 2.0, phase 1B): the library presets,
// the classic picture-book styles and the user's own styles as large visual
// cards — search, families, book types, favorites, details, and creating,
// duplicating or editing a style of one's own. Used by the picture-book
// studio (color styles) and by the coloring-book flows through ArtOptions
// (line-art styles).
//
// A style without a generated preview shows a placeholder made from its
// palette, labelled as such — never passed off as a real result of the model.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Copy, Heart, ImageOff, Pencil, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { cn } from "@/utils/cn";
import { useLanguage, useT } from "@/lib/i18n";
import {
  ALL_PRESETS,
  CATEGORY_LABEL,
  cleanCustomStyle,
  customPreset,
  duplicateAsCustom,
  FAMILY_LABEL,
  filterStyles,
  recommendedFor,
  type BookCategory,
  type CustomStyle,
  type StyleFamily,
  type StyleOutput,
  type StylePreset,
} from "@/lib/styleLibrary";
import { deleteCustomStyle, loadShelf, saveCustomStyle, toggleFavorite, type StyleShelf } from "@/lib/styleStore";

const FAMILIES: (StyleFamily | "all" | "favorites")[] = ["all", "favorites", "children", "fantasy-editorial", "coloring", "culinary", "classic", "custom"];

export interface StyleGalleryProps {
  /** The selected style's id. */
  value: string;
  onChange: (preset: StylePreset) => void;
  /** Color styles (picture books, color pages) or line-art styles (coloring pages). */
  output: StyleOutput;
  /** The kind of book being made: its best styles get a "Recommended" badge. */
  category?: BookCategory;
  /** The chosen palette of the selected style (library presets), and a way to change it. */
  paletteId?: string;
  onPalette?: (id: string) => void;
}

export default function StyleGallery({ value, onChange, output, category, paletteId, onPalette }: StyleGalleryProps) {
  const t = useT();
  const { lang } = useLanguage();
  const L = (x: { el: string; en: string }) => (lang === "el" ? x.el : x.en);
  const [shelf, setShelf] = useState<StyleShelf>({ styles: [], favorites: [], remote: true });
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<StyleFamily | "all" | "favorites">("all");
  const [bookType, setBookType] = useState<BookCategory | "all">("all");
  const [editing, setEditing] = useState<CustomStyle | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    loadShelf().then(setShelf, () => undefined);
  }, []);

  const everything = useMemo(() => [...ALL_PRESETS, ...shelf.styles.map(customPreset)], [shelf.styles]);
  const recommended = useMemo(() => new Set(category ? recommendedFor(category, output) : []), [category, output]);
  const shown = filterStyles(everything, { query, family, category: bookType, output, favorites: shelf.favorites });
  const selected = everything.find((s) => s.id === value);
  const bookTypes = useMemo(() => [...new Set(everything.filter((s) => s.output === output).flatMap((s) => s.categories))], [everything, output]);

  async function star(id: string) {
    try {
      setShelf({ ...shelf, favorites: await toggleFavorite(id, shelf) });
    } catch (err) {
      setNote(err instanceof Error ? t(err.message) : t("Could not save."));
    }
  }

  async function save(style: CustomStyle) {
    try {
      const saved = await saveCustomStyle(style, shelf);
      setShelf({ ...shelf, styles: [saved, ...shelf.styles.filter((s) => s.id !== saved.id)] });
      setEditing(null);
      onChange(customPreset(saved));
      setNote(t("Saved “{name}” (version {v}). Books already started keep the version they began with.", { name: saved.name, v: saved.version }));
    } catch (err) {
      setNote(err instanceof Error ? t(err.message) : t("Could not save."));
    }
  }

  async function remove(id: string) {
    try {
      await deleteCustomStyle(id, shelf);
      setShelf({ ...shelf, styles: shelf.styles.filter((s) => s.id !== id) });
      setNote(t("Style deleted. Books made with it keep their own copy."));
    } catch (err) {
      setNote(err instanceof Error ? t(err.message) : t("Could not save."));
    }
  }

  const input = "rounded-row-sm border border-hairline bg-panel px-3 py-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <div className="flex flex-col gap-3" data-testid="style-gallery">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[12rem] flex-1">
          <span className="sr-only">{t("Search styles")}</span>
          <Search size={14} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search styles")} className={cn(input, "h-9 w-full py-0 pl-8")} />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-helper text-ink-muted">{t("Book type")}</span>
          <select value={bookType} onChange={(e) => setBookType(e.target.value as BookCategory | "all")} className={cn(input, "h-9 py-0")}>
            <option value="all">{t("All")}</option>
            {bookTypes.map((c) => (
              <option key={c} value={c}>
                {L(CATEGORY_LABEL[c])}
              </option>
            ))}
          </select>
        </label>
        <Button variant="secondary" size="sm" icon={<Plus size={13} />} onClick={() => setEditing(selected ? duplicateAsCustom(selected, t("My {name}", { name: L(selected.name) })) : null)} disabled={!selected}>
          {t("New style")}
        </Button>
      </div>
      <div role="group" aria-label={t("Style families")} className="flex flex-wrap gap-1.5">
        {FAMILIES.filter((f) => f === "all" || f === "favorites" || everything.some((s) => s.family === f && s.output === output)).map((f) => (
          <button key={f} type="button" aria-pressed={family === f} onClick={() => setFamily(f)} className={cn("rounded-pill border px-2.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", family === f ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}>
            {f === "all" ? t("All") : f === "favorites" ? t("Favorites") : L(FAMILY_LABEL[f])}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-row-sm border border-dashed border-hairline p-4 text-center text-helper text-ink-muted">{family === "favorites" ? t("No favorites yet — tap the heart on a style to keep it here.") : t("No style matches.")}</p>
      ) : (
        <ul role="radiogroup" aria-label={t("Illustration style")} className="grid grid-cols-2 gap-3 p-0.5 sm:grid-cols-3 lg:max-h-[26rem] lg:grid-cols-4 lg:overflow-y-auto">
          {shown.map((s) => {
            const on = s.id === value;
            const fav = shelf.favorites.includes(s.id);
            return (
              <li key={s.id} className="relative">
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={L(s.name)}
                  onClick={() => onChange(s)}
                  className={cn("flex h-full w-full flex-col overflow-hidden rounded-[16px] border text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-accent", on ? "border-accent shadow-resting ring-2 ring-accent" : "border-hairline hover:shadow-resting")}
                >
                  <PreviewArt preset={s} />
                  <span className="flex flex-col gap-0.5 p-2.5">
                    <span className="flex items-center gap-1.5 text-body font-semibold text-ink">{L(s.name)}</span>
                    <span className="line-clamp-2 text-helper text-ink-muted">{L(s.description) || t("Your own style.")}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {recommended.has(s.id) && <Badge tone="accent">{t("Recommended")}</Badge>}
                      {s.family === "custom" && <Badge>{t("v{n}", { n: s.version })}</Badge>}
                      {s.quality === "print" && s.family !== "classic" && <Badge>{t("Best in Pro")}</Badge>}
                    </span>
                  </span>
                </button>
                <button type="button" aria-pressed={fav} aria-label={t("Favorite: {name}", { name: L(s.name) })} onClick={() => void star(s.id)} className={cn("absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-pill bg-panel/85 shadow-resting outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-accent", fav ? "text-error" : "text-ink-muted hover:text-ink")}>
                  <Heart size={15} fill={fav ? "currentColor" : "none"} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {selected && !editing && (
        <section aria-label={t("Style details")} className="grid items-start gap-3 rounded-[16px] border border-hairline bg-inset/40 p-3 sm:grid-cols-[minmax(0,14rem)_1fr]">
          <div className="mx-auto w-full max-w-[18rem] self-start overflow-hidden rounded-row-sm border border-hairline sm:max-w-none">
            <PreviewArt preset={selected} large />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div>
              <p className="text-card-title font-semibold text-ink">{L(selected.name)}</p>
              <p className="text-helper text-ink-secondary">{L(selected.description)}</p>
            </div>
            {selected.palettes.length > 0 && selected.family !== "classic" && (
              <div role="radiogroup" aria-label={t("Palette")} className="flex flex-wrap gap-1.5">
                {selected.palettes.map((p, i) => {
                  const active = (paletteId ?? selected.palettes[0].id) === p.id || (!selected.palettes.some((x) => x.id === paletteId) && i === 0);
                  return (
                    <button key={p.id} type="button" role="radio" aria-checked={active} onClick={() => onPalette?.(p.id)} className={cn("flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", active ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}>
                      <span aria-hidden className="flex">
                        {p.colors.slice(0, 4).map((c) => (
                          <span key={c} className="-ml-0.5 h-3 w-3 rounded-full border border-white first:ml-0" style={{ background: c }} />
                        ))}
                      </span>
                      {L(p.name)}
                    </button>
                  );
                })}
              </div>
            )}
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-helper sm:grid-cols-2">
              <Detail label={t("Book types")}>{selected.categories.map((c) => L(CATEGORY_LABEL[c])).join(", ")}</Detail>
              <Detail label={t("Quality")}>{selected.quality === "print" ? t("Professional (Pro) recommended") : t("Fast is fine")}</Detail>
              {selected.lighting && <Detail label={t("Light")}>{selected.lighting}</Detail>}
              {selected.texture && <Detail label={t("Texture")}>{selected.texture}</Detail>}
              {selected.composition.length > 0 && <Detail label={t("Composition")}>{selected.composition.join(" · ")}</Detail>}
              {selected.textSafe && <Detail label={t("Room for words")}>{selected.textSafe}</Detail>}
              {selected.references && <Detail label={t("References")}>{selected.references}</Detail>}
              <Detail label={t("Preview")}>
                {selected.preview.status === "placeholder"
                  ? t("Not generated yet — the colors are a placeholder, not a result of the model.")
                  : `${t("An example drawn by {model} ({w}×{h}) — one picture, not a promise of every page.", { model: selected.preview.model ?? "", w: selected.preview.width ?? "?", h: selected.preview.height ?? "?" })}${selected.preview.status === "candidate" ? ` ${t("Not approved yet — a candidate awaiting review.")}` : ""}`}
              </Detail>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={<Copy size={13} />} onClick={() => setEditing(duplicateAsCustom(selected, t("My {name}", { name: L(selected.name) })))}>
                {t("Duplicate as my style")}
              </Button>
              {selected.family === "custom" && (
                <>
                  <Button variant="secondary" size="sm" icon={<Pencil size={13} />} onClick={() => setEditing(shelf.styles.find((s) => s.id === selected.id) ?? null)}>
                    {t("Edit")}
                  </Button>
                  <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} onClick={() => void remove(selected.id)}>
                    {t("Delete")}
                  </Button>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {editing && <StyleEditor style={editing} output={output} onCancel={() => setEditing(null)} onSave={(s) => void save(s)} />}
      {!shelf.remote && <p className="text-helper text-ink-muted">{t("My styles and favorites are kept on this device only (run sql/18_style_library.sql to keep them in your account).")}</p>}
      {note && (
        <p className="text-helper text-ink-secondary" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/** The card shape: that of the previews drawn so far (Flash at 4:3 returns 1184×864). */
const CARD_ASPECT = "aspect-[37/27]";

/**
 * The style's preview picture — or a placeholder built from its palette, clearly labelled.
 * A real picture is labelled only once it has actually loaded and decoded; until then a
 * neutral "Loading preview…" shows, and if the file fails, an honest "Preview unavailable".
 */
function PreviewArt({ preset, large = false }: { preset: StylePreset; large?: boolean }) {
  const t = useT();
  const img = useRef<HTMLImageElement>(null);
  const src = preset.preview.status !== "placeholder" ? preset.preview.src : null;
  const [load, setLoad] = useState<{ src: string | null; state: "loading" | "ready" | "failed" }>({ src, state: "loading" });
  const state = load.src === src ? load.state : "loading";
  // A cached picture may finish before React attaches onLoad (hydration): read it once mounted.
  useEffect(() => {
    const i = img.current;
    if (i && i.complete) setLoad({ src, state: i.naturalWidth > 0 ? "ready" : "failed" });
  }, [src]);
  if (src && state !== "failed") {
    const { width, height } = preset.preview;
    const candidate = preset.preview.status === "candidate";
    // Never cropped or stretched: the detail view takes the picture's own shape; a card keeps the shared card shape and fits the whole picture in it.
    return (
      <span className={cn("relative block w-full overflow-hidden bg-inset", !large && CARD_ASPECT)} style={large && width && height ? { aspectRatio: `${width} / ${height}` } : undefined} data-preview-state={state}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static preview files */}
        <img
          ref={img}
          src={src}
          alt={large ? t("Preview of {name}", { name: preset.name.en }) : ""}
          width={width}
          height={height}
          loading="lazy"
          decoding="async"
          onLoad={(e) => {
            const i = e.currentTarget;
            void i
              .decode()
              .catch(() => undefined)
              .then(() => setLoad({ src, state: i.naturalWidth > 0 ? "ready" : "failed" }));
          }}
          onError={() => setLoad({ src, state: "failed" })}
          className={cn("h-full w-full object-contain transition-opacity duration-200", state === "ready" ? "opacity-100" : "opacity-0")}
        />
        {state === "ready" ? (
          <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-pill bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
            <Sparkles size={11} aria-hidden />
            {candidate ? t("Candidate — not approved") : t("AI preview")}
          </span>
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-helper text-ink-muted motion-safe:animate-pulse">{t("Loading preview…")}</span>
        )}
      </span>
    );
  }
  const colors = preset.palettes[0]?.colors.length ? preset.palettes[0].colors : preset.swatch;
  const [a, b, c, d] = [colors[0], colors[1] ?? colors[0], colors[2] ?? colors[0], colors[3] ?? colors[1] ?? colors[0]];
  return (
    <span className={cn("relative block w-full overflow-hidden", CARD_ASPECT)} style={{ background: `linear-gradient(135deg, ${a} 0%, ${b} 55%, ${c} 100%)` }} aria-hidden={!large}>
      <span className="absolute -bottom-6 -left-4 h-20 w-20 rounded-full opacity-80" style={{ background: d }} />
      <span className="absolute right-6 top-5 h-10 w-10 rounded-full opacity-70" style={{ background: c }} />
      {preset.output === "lineart" && <span className="absolute inset-3 rounded-[10px] border-[3px] border-black/70 bg-white/70" />}
      <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-pill bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
        <ImageOff size={11} aria-hidden />
        {src ? t("Preview unavailable") : t("Placeholder")}
      </span>
      {preset.family === "custom" && <Sparkles size={22} aria-hidden className="absolute right-3 top-3 text-white/90" />}
    </span>
  );
}

function Badge({ children, tone }: { children: ReactNode; tone?: "accent" }) {
  return <span className={cn("rounded-pill px-1.5 py-0.5 text-[11px] font-semibold", tone === "accent" ? "bg-accent-tint text-accent" : "bg-inset text-ink-secondary")}>{children}</span>;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-semibold text-ink">{label}</dt>
      <dd className="text-ink-secondary">{children}</dd>
    </div>
  );
}

/** Creating or editing one's own style. Saving makes a new version; books already started keep theirs. */
function StyleEditor({ style, output, onCancel, onSave }: { style: CustomStyle; output: StyleOutput; onCancel: () => void; onSave: (s: CustomStyle) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<CustomStyle>({ ...style, output });
  const set = (patch: Partial<CustomStyle>) => setDraft((d) => ({ ...d, ...patch }));
  const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
  const input = "rounded-row-sm border border-hairline bg-panel px-3 py-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";
  const valid = Boolean(cleanCustomStyle(draft));
  return (
    // Not a <form>: the gallery sits inside the studio's own form, and forms can't nest.
    <div role="form" aria-label={t("My style")} className="flex flex-col gap-2 rounded-[16px] border border-accent/50 p-3">
      <p className="text-card-title font-semibold text-ink">{t("My style")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t("Name")}>
          <input value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} required className={input} />
        </Field>
        <Field label={t("Description")}>
          <input value={draft.description} onChange={(e) => set({ description: e.target.value })} maxLength={400} className={input} />
        </Field>
      </div>
      <Field label={t("Art direction (what the AI is told, in English)")}>
        <textarea value={draft.masterPrompt} onChange={(e) => set({ masterPrompt: e.target.value })} rows={4} maxLength={1200} required className={cn(input, "resize-y")} />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t("Avoid (one per line)")}>
          <textarea value={draft.negative.join("\n")} onChange={(e) => set({ negative: lines(e.target.value) })} rows={3} className={cn(input, "resize-y")} />
        </Field>
        <Field label={t("Composition (one per line)")}>
          <textarea value={draft.composition.join("\n")} onChange={(e) => set({ composition: lines(e.target.value) })} rows={3} className={cn(input, "resize-y")} />
        </Field>
        <Field label={t("Light")}>
          <input value={draft.lighting} onChange={(e) => set({ lighting: e.target.value })} maxLength={300} className={input} />
        </Field>
        <Field label={t("Texture")}>
          <input value={draft.texture} onChange={(e) => set({ texture: e.target.value })} maxLength={300} className={input} />
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("Palette")}>
          <span className="flex gap-1.5">
            {[0, 1, 2, 3].map((i) => (
              <input key={i} type="color" aria-label={t("Color {n}", { n: i + 1 })} value={draft.palette.colors[i] ?? "#cccccc"} onChange={(e) => set({ palette: { ...draft.palette, colors: [0, 1, 2, 3].map((k) => (k === i ? e.target.value : (draft.palette.colors[k] ?? "#cccccc"))) } })} className="h-9 w-10 cursor-pointer rounded-row-sm border border-hairline bg-panel" />
            ))}
          </span>
        </Field>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <MetaLabel>{t("Palette in words")}</MetaLabel>
          <input value={draft.palette.prompt} onChange={(e) => set({ palette: { ...draft.palette, prompt: e.target.value } })} maxLength={300} placeholder={t("e.g. warm ochre, olive and deep blue")} className={input} />
        </label>
      </div>
      <p className="text-helper text-ink-muted">{t("Describe the look in your own words — never “in the style of” an artist, studio or existing book.")}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button variant="primary" disabled={!valid} onClick={() => valid && onSave(draft)}>
          {t("Save style")}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <MetaLabel>{label}</MetaLabel>
      {children}
    </label>
  );
}
