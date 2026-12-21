"use client";

// The Visual Style Bible editor (Pagewright 2.0, phase 1C), opened from the
// picture-book studio: the art direction, characters, places, objects and
// continuity rules of a book or series, with their approved reference
// pictures. A draft is saved freely; "Approve" makes it a numbered version
// that can't change. The preview shows exactly what a picture would be told
// (no AI call, nothing paid). Optional: a book works without one.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Eye, ImagePlus, Loader2, Lock, Plus, Trash2, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { cn } from "@/utils/cn";
import { useT } from "@/lib/i18n";
import { uploadBookImage } from "@/lib/imageUploader";
import { assetIdFromUrl } from "@/lib/imageAsset";
import { supabase } from "@/lib/supabase/client";
import { approveBible, saveBibleDraft, type VisualBibleRow } from "@/lib/visualBibles";
import { bibleIssues, cleanBibleContent, emptyBible, freezeBible, makeEntityId, mentions, PROP_KINDS, type BibleContent, type BibleRef, type BibleSnapshot, type CharacterEntry, type LocationEntry, type PropEntry } from "@/lib/visualBible";
import { composeBibleArt } from "@/services/bibleArt";
import type { ArtLook } from "@/services/pictureBook";

type Tab = "identity" | "characters" | "locations" | "objects" | "continuity" | "references";
const TABS: { id: Tab; label: string }[] = [
  { id: "identity", label: "Identity" },
  { id: "characters", label: "Characters" },
  { id: "locations", label: "Places" },
  { id: "objects", label: "Objects" },
  { id: "continuity", label: "Continuity" },
  { id: "references", label: "References" },
];

/** A picture the user can attach: a model sheet of this book, by storage id. */
export interface PickablePicture {
  asset: string;
  label: string;
  src: string;
}

const input = "rounded-row-sm border border-hairline bg-panel px-3 py-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";
const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);

export default function VisualBibleEditor({
  row,
  seriesId,
  look,
  pictures,
  onClose,
  onSaved,
  onApproved,
  seed,
}: {
  /** The Bible to edit (null: a new one). */
  row: VisualBibleRow | null;
  seriesId?: string | null;
  /** The book's style, for the preview. */
  look: ArtLook;
  pictures: PickablePicture[];
  onClose: () => void;
  onSaved: (row: VisualBibleRow) => void;
  onApproved: (row: VisualBibleRow, snapshot: BibleSnapshot) => void;
  /** A first draft for a new Bible (the professional flow seeds it from the book's cast). */
  seed?: BibleContent;
}) {
  const t = useT();
  const [draft, setDraft] = useState<BibleContent>(() => row?.draft ?? seed ?? emptyBible(t("My Visual Bible")));
  const [id, setId] = useState<string | null>(row?.id ?? null);
  const [latest, setLatest] = useState(row?.latestVersion ?? 0);
  const [tab, setTab] = useState<Tab>("identity");
  const [busy, setBusy] = useState<"save" | "approve" | "upload" | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ identity: null, characters: null, locations: null, objects: null, continuity: null, references: null });
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    tabRefs.current.identity?.focus();
    return () => prev?.focus?.();
  }, []);

  const edit = (patch: Partial<BibleContent>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setNote(null);
    setPreview(null);
  };
  const setIdentity = (patch: Partial<BibleContent["identity"]>) => edit({ identity: { ...draft.identity, ...patch } });
  const allIds = () => [...draft.characters, ...draft.locations, ...draft.props].map((e) => e.id);

  // ---- entities
  const newRefs: BibleRef[] = [];
  const addCharacter = () => edit({ characters: [...draft.characters, { id: makeEntityId("character", allIds()), name: "", role: "", kind: "", age: "", proportions: "", face: "", surface: "", clothing: "", accessories: "", colors: [], personality: "", expressions: "", fixed: [], mayVary: [], references: newRefs }] });
  const addLocation = () => edit({ locations: [...draft.locations, { id: makeEntityId("place", allIds()), name: "", description: "", architecture: "", landscape: "", landmarks: [], colors: [], details: [], mayVary: [], tags: [], references: newRefs }] });
  const addProp = () => edit({ props: [...draft.props, { id: makeEntityId("object", allIds()), name: "", kind: "other", description: "", colors: [], mayVary: [], tags: [], references: newRefs }] });
  const setChar = (cid: string, patch: Partial<CharacterEntry>) => edit({ characters: draft.characters.map((c) => (c.id === cid ? { ...c, ...patch } : c)) });
  const setLoc = (cid: string, patch: Partial<LocationEntry>) => edit({ locations: draft.locations.map((c) => (c.id === cid ? { ...c, ...patch } : c)) });
  const setProp = (cid: string, patch: Partial<PropEntry>) => edit({ props: draft.props.map((c) => (c.id === cid ? { ...c, ...patch } : c)) });
  /** A new entry's id follows its first name; once approved in a version it never changes. */
  const renamed = (old: string, name: string, placeholder: string) => (old.startsWith(placeholder) && name.trim() ? makeEntityId(name, allIds().filter((x) => x !== old)) : old);
  const removeEntity = (cid: string) =>
    edit({
      characters: draft.characters.filter((c) => c.id !== cid),
      locations: draft.locations.filter((c) => c.id !== cid),
      props: draft.props.filter((c) => c.id !== cid),
      continuity: { ...draft.continuity, states: draft.continuity.states.filter((s) => s.entityId !== cid), exceptions: draft.continuity.exceptions.filter((e) => e.entityId !== cid) },
    });

  // ---- references (always by storage id, never a link)
  const entityRefs = (cid: string) => [...draft.characters, ...draft.locations, ...draft.props].find((e) => e.id === cid)?.references ?? [];
  const setRefs = (cid: string, refs: BibleRef[]) => {
    if (draft.characters.some((c) => c.id === cid)) setChar(cid, { references: refs });
    else if (draft.locations.some((c) => c.id === cid)) setLoc(cid, { references: refs });
    else setProp(cid, { references: refs });
  };
  const addRef = (cid: string, asset: string, label: string) => {
    const refs = entityRefs(cid);
    if (refs.some((r) => r.asset === asset)) return;
    if (refs.length >= 4) return setNote({ text: t("At most 4 pictures for each entry."), error: true });
    setRefs(cid, [...refs, { asset, label, approved: false }]);
  };
  async function upload(cid: string, file: File | undefined) {
    if (!file) return;
    setBusy("upload");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("unreadable"));
        reader.readAsDataURL(file);
      });
      const asset = assetIdFromUrl(await uploadBookImage(dataUrl));
      if (!asset) throw new Error("upload");
      addRef(cid, asset, file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 60));
    } catch {
      setNote({ text: t("The picture couldn't be stored. Sign in, and check that picture storage is set up."), error: true });
    } finally {
      setBusy(null);
    }
  }

  // ---- save / approve
  async function save() {
    setBusy("save");
    try {
      const saved = await saveBibleDraft(draft, { id: id ?? undefined, ...(id ? {} : { seriesId: seriesId ?? null }) });
      setId(saved.id);
      setLatest(saved.latestVersion);
      setDraft(saved.draft);
      onSaved(saved);
      setNote({ text: t("Draft saved.") });
    } catch (err) {
      setNote({ text: err instanceof Error ? t(err.message) : t("Could not save."), error: true });
    } finally {
      setBusy(null);
    }
  }
  async function approve() {
    setBusy("approve");
    try {
      const saved = await saveBibleDraft(draft, { id: id ?? undefined, ...(id ? {} : { seriesId: seriesId ?? null }) });
      const snap = await approveBible(saved.id, saved.draft);
      setId(saved.id);
      setLatest(snap.version);
      const row2 = { ...saved, latestVersion: snap.version };
      onSaved(row2);
      onApproved(row2, snap);
      setNote({ text: t("Approved as version {n}. Books already using an earlier version keep it until you apply this one.", { n: snap.version }) });
    } catch (err) {
      setNote({ text: err instanceof Error ? t(err.message) : t("Could not approve."), error: true });
    } finally {
      setBusy(null);
    }
  }
  function showPreview() {
    const content = cleanBibleContent(draft);
    const cast = content.characters.filter((c) => mentions(sample, c.name)).map((c) => ({ id: c.id, name: c.name, look: "" }));
    const plan = composeBibleArt({
      kind: "page",
      snapshot: freezeBible(id ?? "local", latest + 1, content),
      bible: content,
      look,
      category: "picture-book",
      quality: "draft",
      page: { scene: sample || t("Sample scene"), shot: "medium", layout: "full", textPlace: "top", pageNumber: 1, cast: cast.length ? cast : content.characters.slice(0, 1).map((c) => ({ id: c.id, name: c.name, look: "" })) },
    });
    setPreview(plan.prompt);
  }

  const issues = bibleIssues(cleanBibleContent(draft));
  const tabIndex = TABS.findIndex((x) => x.id === tab);
  const onTabKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(tabIndex + step + TABS.length) % TABS.length].id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-2 sm:p-6" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onClose();
          }
        }}
        className="flex max-h-[calc(100dvh-1rem)] w-[820px] max-w-full flex-col gap-3 overflow-y-auto overscroll-contain rounded-[20px] bg-panel p-4 shadow-toolbar sm:max-h-[90vh] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p id={titleId} className="text-modal-title font-bold tracking-[-0.02em] text-ink">
              {t("Visual Bible")}
            </p>
            <p className="text-helper text-ink-muted">
              {latest ? t("Draft · last approved version {n}", { n: latest }) : t("Draft · not approved yet")}
            </p>
          </div>
          {!busy && (
            <button type="button" aria-label={t("Close")} onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent">
              <X size={17} />
            </button>
          )}
        </div>
        <Field label={t("Name")}>
          <input value={draft.name} maxLength={80} onChange={(e) => edit({ name: e.target.value })} className={input} />
        </Field>

        <div role="tablist" aria-label={t("Visual Bible sections")} className="flex flex-wrap gap-1.5" onKeyDown={onTabKey}>
          {TABS.map((x) => (
            <button
              key={x.id}
              ref={(el) => {
                tabRefs.current[x.id] = el;
              }}
              type="button"
              role="tab"
              id={`${panelId}-${x.id}`}
              aria-selected={tab === x.id}
              aria-controls={`${panelId}-panel`}
              tabIndex={tab === x.id ? 0 : -1}
              onClick={() => setTab(x.id)}
              className={cn("rounded-pill border px-3 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", tab === x.id ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary hover:bg-inset-alt")}
            >
              {t(x.label)}
              {x.id === "characters" ? ` (${draft.characters.length})` : x.id === "locations" ? ` (${draft.locations.length})` : x.id === "objects" ? ` (${draft.props.length})` : ""}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`${panelId}-panel`} aria-labelledby={`${panelId}-${tab}`} className="flex flex-col gap-3">
          {tab === "identity" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <p className="text-helper text-ink-muted sm:col-span-2">{t("The book's own style is used; these rules add to it. Write them in English — that's what the AI is told.")}</p>
              <TextField label={t("Medium")} value={draft.identity.medium} onChange={(v) => setIdentity({ medium: v })} />
              <TextField label={t("Palette")} value={draft.identity.palette} onChange={(v) => setIdentity({ palette: v })} />
              <ListField label={t("Color rules (one per line)")} value={draft.identity.colorRules} onChange={(v) => setIdentity({ colorRules: v })} />
              <ListField label={t("Composition (one per line)")} value={draft.identity.composition} onChange={(v) => setIdentity({ composition: v })} />
              <TextField label={t("Light")} value={draft.identity.lighting} onChange={(v) => setIdentity({ lighting: v })} />
              <TextField label={t("Texture")} value={draft.identity.texture} onChange={(v) => setIdentity({ texture: v })} />
              <TextField label={t("Atmosphere")} value={draft.identity.atmosphere} onChange={(v) => setIdentity({ atmosphere: v })} />
              <TextField label={t("Line weight")} value={draft.identity.lineWeight} onChange={(v) => setIdentity({ lineWeight: v })} />
              <TextField label={t("Level of detail")} value={draft.identity.detailLevel} onChange={(v) => setIdentity({ detailLevel: v })} />
              <TextField label={t("Negative space")} value={draft.identity.negativeSpace} onChange={(v) => setIdentity({ negativeSpace: v })} />
              <TextField label={t("Room for the words")} value={draft.identity.typography} onChange={(v) => setIdentity({ typography: v })} />
              <ListField label={t("Always (one per line)")} value={draft.identity.must} onChange={(v) => setIdentity({ must: v })} />
              <ListField label={t("Never (one per line)")} value={draft.identity.avoid} onChange={(v) => setIdentity({ avoid: v })} />
            </div>
          )}

          {tab === "characters" && (
            <Entities empty={t("No characters yet.")} onAdd={addCharacter} addLabel={t("Add a character")}>
              {draft.characters.map((c) => (
                <Entry key={c.id} id={c.id} title={c.name || t("New character")} refs={c.references.length} onRemove={() => removeEntity(c.id)} t={t}>
                  <TextField label={t("Name")} value={c.name} onChange={(v) => setChar(c.id, { name: v, id: renamed(c.id, v, "character") })} />
                  <TextField label={t("Role")} value={c.role} onChange={(v) => setChar(c.id, { role: v })} />
                  <TextField label={t("Species or type")} value={c.kind} onChange={(v) => setChar(c.id, { kind: v })} />
                  <TextField label={t("Age")} value={c.age} onChange={(v) => setChar(c.id, { age: v })} />
                  <TextField label={t("Proportions")} value={c.proportions} onChange={(v) => setChar(c.id, { proportions: v })} />
                  <TextField label={t("Face")} value={c.face} onChange={(v) => setChar(c.id, { face: v })} />
                  <TextField label={t("Hair, fur or skin")} value={c.surface} onChange={(v) => setChar(c.id, { surface: v })} />
                  <TextField label={t("Clothing")} value={c.clothing} onChange={(v) => setChar(c.id, { clothing: v })} />
                  <TextField label={t("Accessories")} value={c.accessories} onChange={(v) => setChar(c.id, { accessories: v })} />
                  <ListField label={t("Colors (one per line)")} value={c.colors} onChange={(v) => setChar(c.id, { colors: v })} />
                  <TextField label={t("Personality")} value={c.personality} onChange={(v) => setChar(c.id, { personality: v })} />
                  <TextField label={t("Expressions")} value={c.expressions} onChange={(v) => setChar(c.id, { expressions: v })} />
                  <ListField label={t("Never changes (one per line)")} value={c.fixed} onChange={(v) => setChar(c.id, { fixed: v })} />
                  <ListField label={t("May vary (one per line)")} value={c.mayVary} onChange={(v) => setChar(c.id, { mayVary: v })} />
                </Entry>
              ))}
            </Entities>
          )}

          {tab === "locations" && (
            <Entities empty={t("No places yet.")} onAdd={addLocation} addLabel={t("Add a place")}>
              {draft.locations.map((l) => (
                <Entry key={l.id} id={l.id} title={l.name || t("New place")} refs={l.references.length} onRemove={() => removeEntity(l.id)} t={t}>
                  <TextField label={t("Name")} value={l.name} onChange={(v) => setLoc(l.id, { name: v, id: renamed(l.id, v, "place") })} />
                  <TextField label={t("Description")} value={l.description} onChange={(v) => setLoc(l.id, { description: v })} />
                  <TextField label={t("Architecture")} value={l.architecture} onChange={(v) => setLoc(l.id, { architecture: v })} />
                  <TextField label={t("Landscape")} value={l.landscape} onChange={(v) => setLoc(l.id, { landscape: v })} />
                  <ListField label={t("Landmarks (one per line)")} value={l.landmarks} onChange={(v) => setLoc(l.id, { landmarks: v })} />
                  <ListField label={t("Colors (one per line)")} value={l.colors} onChange={(v) => setLoc(l.id, { colors: v })} />
                  <ListField label={t("Always there (one per line)")} value={l.details} onChange={(v) => setLoc(l.id, { details: v })} />
                  <ListField label={t("May vary (one per line)")} value={l.mayVary} onChange={(v) => setLoc(l.id, { mayVary: v })} />
                  <ListField label={t("Words that mean this place (one per line)")} value={l.tags} onChange={(v) => setLoc(l.id, { tags: v })} />
                </Entry>
              ))}
            </Entities>
          )}

          {tab === "objects" && (
            <Entities empty={t("No objects yet.")} onAdd={addProp} addLabel={t("Add an object")}>
              {draft.props.map((p) => (
                <Entry key={p.id} id={p.id} title={p.name || t("New object")} refs={p.references.length} onRemove={() => removeEntity(p.id)} t={t}>
                  <TextField label={t("Name")} value={p.name} onChange={(v) => setProp(p.id, { name: v, id: renamed(p.id, v, "object") })} />
                  <Field label={t("Kind")}>
                    <select value={p.kind} onChange={(e) => setProp(p.id, { kind: e.target.value as PropEntry["kind"] })} className={cn(input, "h-9 py-0")}>
                      {PROP_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(PROP_KIND_LABEL[k])}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <TextField label={t("Description")} value={p.description} onChange={(v) => setProp(p.id, { description: v })} />
                  <ListField label={t("Colors (one per line)")} value={p.colors} onChange={(v) => setProp(p.id, { colors: v })} />
                  <ListField label={t("May vary (one per line)")} value={p.mayVary} onChange={(v) => setProp(p.id, { mayVary: v })} />
                  <ListField label={t("Words that mean this object (one per line)")} value={p.tags} onChange={(v) => setProp(p.id, { tags: v })} />
                </Entry>
              ))}
            </Entities>
          )}

          {tab === "continuity" && (
            <div className="flex flex-col gap-2">
              {(
                [
                  ["identity", "Characters, places and objects keep their identity"],
                  ["proportions", "Characters keep their proportions"],
                  ["costume", "Recurring clothes stay the same"],
                  ["style", "The same rendering style on every page"],
                  ["environment", "Places keep their layout and landmarks"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-body text-ink">
                  <input type="checkbox" checked={draft.continuity[k]} onChange={(e) => edit({ continuity: { ...draft.continuity, [k]: e.target.checked } })} className="h-4 w-4 accent-[var(--accent)]" />
                  {t(label)}
                </label>
              ))}
              <ListField label={t("Other rules (one per line)")} value={draft.continuity.rules} onChange={(v) => edit({ continuity: { ...draft.continuity, rules: v } })} />
              <p className="text-helper text-ink-muted">{t("The rules above go into every picture. A rule about one character, place or object belongs below: it goes only into the pictures that show it.")}</p>
              <OwnedRuleList draft={draft} edit={edit} t={t} />
              <p className="text-helper text-ink-muted">{t("Changes on purpose (an object lit from page 4, muddy paws on page 3) are approved here; anything not approved is never sent.")}</p>
              <StateList draft={draft} edit={edit} t={t} />
            </div>
          )}

          {tab === "references" && (
            <div className="flex flex-col gap-3">
              <p className="text-helper text-ink-muted">{t("Each picture belongs to one entry and is only ever sent for it. Only approved pictures are sent. A missing picture is never replaced by another one.")}</p>
              {[...draft.characters, ...draft.locations, ...draft.props].length === 0 && <p className="text-body text-ink-muted">{t("Add characters, places or objects first.")}</p>}
              {[...draft.characters, ...draft.locations, ...draft.props].map((e) => (
                <section key={e.id} aria-label={e.name || e.id} className="flex flex-col gap-2 rounded-row-sm border border-hairline p-2.5">
                  <p className="text-body font-semibold text-ink">
                    {e.name || t("Untitled")} <span className="font-normal text-ink-muted">[{e.id}]</span>
                  </p>
                  {e.references.length === 0 && <p className="text-helper text-ink-muted">{t("No pictures — drawn from the description alone.")}</p>}
                  <ul className="flex flex-wrap gap-2">
                    {e.references.map((r) => (
                      <li key={r.asset} className="flex w-[150px] flex-col gap-1 rounded-row-sm border border-hairline p-1.5">
                        <RefThumb asset={r.asset} alt={r.label || e.name} privateLabel={t("Private picture")} />
                        <input aria-label={t("Label")} value={r.label} maxLength={80} onChange={(ev) => setRefs(e.id, e.references.map((x) => (x.asset === r.asset ? { ...x, label: ev.target.value } : x)))} className={cn(input, "px-2 py-1 text-helper")} />
                        <label className="flex items-center gap-1.5 text-helper text-ink">
                          <input type="checkbox" checked={r.approved} onChange={(ev) => setRefs(e.id, e.references.map((x) => (x.asset === r.asset ? { ...x, approved: ev.target.checked } : x)))} className="accent-[var(--accent)]" />
                          {t("Approved")}
                        </label>
                        <button type="button" onClick={() => setRefs(e.id, e.references.filter((x) => x.asset !== r.asset))} className="flex items-center gap-1 self-start rounded-pill px-1.5 text-helper text-ink-muted outline-none hover:text-error focus-visible:ring-2 focus-visible:ring-accent">
                          <Trash2 size={12} aria-hidden /> {t("Remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2">
                    {pictures.length > 0 && (
                      <select aria-label={t("Add one of this book's pictures to {name}", { name: e.name || e.id })} value="" onChange={(ev) => ev.target.value && addRef(e.id, ev.target.value, pictures.find((p) => p.asset === ev.target.value)?.label ?? "")} className={cn(input, "h-8 py-0 text-helper")}>
                        <option value="">{t("Add one of this book's pictures…")}</option>
                        {pictures.map((p) => (
                          <option key={p.asset} value={p.asset}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <label className="flex cursor-pointer items-center gap-1 rounded-pill border border-hairline px-2.5 py-1 text-helper text-ink-secondary focus-within:ring-2 focus-within:ring-accent hover:bg-inset-alt">
                      <ImagePlus size={13} aria-hidden /> {t("Upload a picture")}
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy !== null} onChange={(ev) => void upload(e.id, ev.target.files?.[0])} />
                    </label>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {issues.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-helper text-ink-muted" aria-label={t("Suggestions")}>
            {issues.slice(0, 6).map((i) => (
              <li key={`${i.where}:${i.problem}`}>
                · [{i.where}] {t(ISSUE_TEXT[i.problem])}
                {i.detail ? <span className="text-ink-secondary"> “{i.detail}”</span> : null}
              </li>
            ))}
          </ul>
        )}

        <details className="rounded-row-sm border border-hairline p-2.5" onToggle={(e) => (e.currentTarget.open ? showPreview() : setPreview(null))}>
          <summary className="flex cursor-pointer items-center gap-1.5 text-body font-semibold text-ink">
            <Eye size={14} aria-hidden /> {t("Preview what a picture is told")}
          </summary>
          <p className="mt-1 text-helper text-ink-muted">{t("Exactly what the AI would receive for a sample scene. Nothing is drawn and nothing is charged.")}</p>
          <div className="mt-2 flex gap-2">
            <input value={sample} onChange={(e) => setSample(e.target.value)} placeholder={t("A sample scene, e.g. Pip carries the lantern to the cottage")} aria-label={t("Sample scene")} className={cn(input, "min-w-0 flex-1")} />
            <Button variant="secondary" size="sm" onClick={showPreview}>
              {t("Preview")}
            </Button>
          </div>
          {preview && <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-row-sm bg-inset p-2.5 text-helper text-ink" data-testid="bible-preview">{preview}</pre>}
        </details>

        {note && (
          <p role={note.error ? "alert" : "status"} className={cn("text-helper", note.error ? "text-error" : "text-ink-secondary")}>
            {note.text}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-hairline pt-3">
          <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
            {t("Close")}
          </Button>
          <Button variant="secondary" onClick={() => void save()} disabled={busy !== null} icon={busy === "save" ? <Loader2 size={13} className="animate-spin" /> : undefined}>
            {t("Save draft")}
          </Button>
          <Button variant="primary" onClick={() => void approve()} disabled={busy !== null || !draft.name.trim()} icon={busy === "approve" ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}>
            {t("Approve as version {n}", { n: latest + 1 })}
          </Button>
        </div>
      </div>
    </div>
  );
}

const PROP_KIND_LABEL: Record<PropEntry["kind"], string> = { toy: "Toy", magical: "Magical object", accessory: "Accessory", vehicle: "Vehicle", furniture: "Furniture", "story-item": "Story item", other: "Other" };
const ISSUE_TEXT = { "no-name": "Give it a name.", "no-description": "Describe how it looks.", "unapproved-refs": "None of its pictures is approved yet, so none will be sent.", "no-refs": "No pictures yet.", "too-many": "Too many entries.", "rule-owner-unclear": "A rule for every picture names this entry: it is also sent where the entry isn't shown. Move it to the rules for specific entries.", "rule-owner-missing": "A rule belongs to an entry that isn't in this Bible, so it is never sent." } as const;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <MetaLabel>{label}</MetaLabel>
      {children}
    </label>
  );
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <input value={value} maxLength={300} onChange={(e) => onChange(e.target.value)} className={input} />
    </Field>
  );
}

/** One item per line; kept as typed until the field is left. */
function ListField({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const text = value.join("\n");
  return (
    <Field label={label}>
      <textarea key={text} defaultValue={text} rows={2} onBlur={(e) => e.target.value !== text && onChange(lines(e.target.value).slice(0, 10))} className={cn(input, "resize-y text-helper")} />
    </Field>
  );
}

function Entities({ children, empty, onAdd, addLabel }: { children: ReactNode[]; empty: string; onAdd: () => void; addLabel: string }) {
  return (
    <div className="flex flex-col gap-2">
      {children.length === 0 && <p className="text-body text-ink-muted">{empty}</p>}
      {children}
      <Button variant="secondary" size="sm" onClick={onAdd} icon={<Plus size={13} />} className="self-start">
        {addLabel}
      </Button>
    </div>
  );
}

function Entry({ id, title, refs, onRemove, children, t }: { id: string; title: string; refs: number; onRemove: () => void; children: ReactNode; t: ReturnType<typeof useT> }) {
  return (
    <details open className="rounded-row-sm border border-hairline p-2.5">
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-body font-semibold text-ink">
        <span className="min-w-0 truncate">
          {title} <span className="font-normal text-ink-muted">[{id}] · {t("Pictures: {n}", { n: refs })}</span>
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onRemove();
          }}
          aria-label={t("Remove “{name}”", { name: title })}
          className="flex h-7 w-7 items-center justify-center rounded-pill text-ink-muted outline-none hover:bg-inset hover:text-error focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Trash2 size={13} />
        </button>
      </summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{children}</div>
    </details>
  );
}

function StateList({ draft, edit, t }: { draft: BibleContent; edit: (p: Partial<BibleContent>) => void; t: ReturnType<typeof useT> }) {
  const entities = [...draft.characters, ...draft.locations, ...draft.props];
  const c = draft.continuity;
  const nextId = (prefix: string, taken: string[]) => makeEntityId(prefix, taken);
  if (!entities.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {c.states.map((s) => (
        <div key={s.id} className="flex flex-wrap items-end gap-2 rounded-row-sm border border-hairline p-2">
          <Field label={t("Entry")}>
            <select value={s.entityId} onChange={(e) => edit({ continuity: { ...c, states: c.states.map((x) => (x.id === s.id ? { ...x, entityId: e.target.value } : x)) } })} className={cn(input, "h-9 py-0")}>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name || e.id}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("From page")}>
            <input type="number" min={1} max={999} value={s.fromPage} onChange={(e) => edit({ continuity: { ...c, states: c.states.map((x) => (x.id === s.id ? { ...x, fromPage: Math.max(1, Number(e.target.value) || 1) } : x)) } })} className={cn(input, "w-20")} />
          </Field>
          <div className="min-w-[180px] flex-1">
            <Field label={t("Changes to")}>
              <input value={s.state} maxLength={300} onChange={(e) => edit({ continuity: { ...c, states: c.states.map((x) => (x.id === s.id ? { ...x, state: e.target.value } : x)) } })} className={input} />
            </Field>
          </div>
          <label className="flex items-center gap-1.5 pb-2 text-helper text-ink">
            <input type="checkbox" checked={s.approved} onChange={(e) => edit({ continuity: { ...c, states: c.states.map((x) => (x.id === s.id ? { ...x, approved: e.target.checked } : x)) } })} className="accent-[var(--accent)]" />
            {t("Approved")}
          </label>
          <button type="button" aria-label={t("Remove")} onClick={() => edit({ continuity: { ...c, states: c.states.filter((x) => x.id !== s.id) } })} className="mb-1 flex h-7 w-7 items-center justify-center rounded-pill text-ink-muted outline-none hover:text-error focus-visible:ring-2 focus-visible:ring-accent">
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      {c.exceptions.map((x) => (
        <div key={x.id} className="flex flex-wrap items-end gap-2 rounded-row-sm border border-hairline p-2">
          <Field label={t("Pages (e.g. 3, 5)")}>
            <input
              defaultValue={x.pages.join(", ")}
              onBlur={(e) => edit({ continuity: { ...c, exceptions: c.exceptions.map((y) => (y.id === x.id ? { ...y, pages: [...new Set(e.target.value.split(/[ ,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 999))].sort((a, b) => a - b) } : y)) } })}
              className={cn(input, "w-28")}
            />
          </Field>
          <Field label={t("Entry")}>
            <select value={x.entityId} onChange={(e) => edit({ continuity: { ...c, exceptions: c.exceptions.map((y) => (y.id === x.id ? { ...y, entityId: e.target.value } : y)) } })} className={cn(input, "h-9 py-0")}>
              <option value="">{t("The whole picture")}</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name || e.id}
                </option>
              ))}
            </select>
          </Field>
          <div className="min-w-[180px] flex-1">
            <Field label={t("Exception for these pages")}>
              <input value={x.note} maxLength={300} onChange={(e) => edit({ continuity: { ...c, exceptions: c.exceptions.map((y) => (y.id === x.id ? { ...y, note: e.target.value } : y)) } })} className={input} />
            </Field>
          </div>
          <label className="flex items-center gap-1.5 pb-2 text-helper text-ink">
            <input type="checkbox" checked={x.approved} onChange={(e) => edit({ continuity: { ...c, exceptions: c.exceptions.map((y) => (y.id === x.id ? { ...y, approved: e.target.checked } : y)) } })} className="accent-[var(--accent)]" />
            {t("Approved")}
          </label>
          <button type="button" aria-label={t("Remove")} onClick={() => edit({ continuity: { ...c, exceptions: c.exceptions.filter((y) => y.id !== x.id) } })} className="mb-1 flex h-7 w-7 items-center justify-center rounded-pill text-ink-muted outline-none hover:text-error focus-visible:ring-2 focus-visible:ring-accent">
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" icon={<Plus size={13} />} onClick={() => edit({ continuity: { ...c, states: [...c.states, { id: nextId("change", c.states.map((s) => s.id)), entityId: entities[0].id, fromPage: 1, state: "", approved: false }] } })}>
          {t("Add a change from a page on")}
        </Button>
        <Button variant="secondary" size="sm" icon={<Plus size={13} />} onClick={() => edit({ continuity: { ...c, exceptions: [...c.exceptions, { id: nextId("exception", c.exceptions.map((s) => s.id)), pages: [1], entityId: "", note: "", approved: false }] } })}>
          {t("Add an exception for some pages")}
        </Button>
      </div>
    </div>
  );
}

/** Rules with an owner (phase 1D.1): each belongs to the entries it names by id, and goes only into pictures that show all of them. */
function OwnedRuleList({ draft, edit, t }: { draft: BibleContent; edit: (p: Partial<BibleContent>) => void; t: ReturnType<typeof useT> }) {
  const entities = [...draft.characters, ...draft.locations, ...draft.props];
  const c = draft.continuity;
  const owned = c.owned ?? [];
  const set = (next: typeof owned) => edit({ continuity: { ...c, owned: next } });
  if (!entities.length) return null;
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t("Rules for specific entries")}>
      {owned.map((r) => (
        <div key={r.id} className="flex flex-col gap-2 rounded-row-sm border border-hairline p-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("This rule belongs to")}>
            <span className="text-helper text-ink-muted">{t("This rule belongs to")}</span>
            {entities.map((e) => {
              const on = r.about.includes(e.id);
              return (
                <button key={e.id} type="button" aria-pressed={on} onClick={() => set(owned.map((x) => (x.id === r.id ? { ...x, about: on ? x.about.filter((id) => id !== e.id) : [...x.about, e.id].slice(0, 4) } : x)))} className={cn("rounded-pill border px-2 py-0.5 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "border-accent bg-accent-tint font-semibold text-accent" : "border-hairline text-ink-secondary")}>
                  {e.name || e.id}
                </button>
              );
            })}
            {r.about.filter((id) => !entities.some((e) => e.id === id)).map((id) => (
              <span key={id} className="rounded-pill border border-error px-2 py-0.5 text-helper text-error">
                {t("missing: {id}", { id })}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("Kind")}>
              <select value={r.kind} onChange={(e) => set(owned.map((x) => (x.id === r.id ? { ...x, kind: e.target.value === "color" ? "color" : "rule" } : x)))} className={cn(input, "h-9 py-0")}>
                <option value="color">{t("Color rule")}</option>
                <option value="rule">{t("Other rule")}</option>
              </select>
            </Field>
            <div className="min-w-[200px] flex-1">
              <Field label={t("Rule (in English)")}>
                <input value={r.text} maxLength={300} onChange={(e) => set(owned.map((x) => (x.id === r.id ? { ...x, text: e.target.value } : x)))} className={input} />
              </Field>
            </div>
            <button type="button" aria-label={t("Remove")} onClick={() => set(owned.filter((x) => x.id !== r.id))} className="mb-1 flex h-7 w-7 items-center justify-center rounded-pill text-ink-muted outline-none hover:text-error focus-visible:ring-2 focus-visible:ring-accent">
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      ))}
      <div>
        <Button variant="secondary" size="sm" icon={<Plus size={13} />} onClick={() => set([...owned, { id: makeEntityId("rule", owned.map((x) => x.id)), about: [entities[0].id], kind: "rule", text: "" }])}>
          {t("Add a rule for specific entries")}
        </Button>
      </div>
    </div>
  );
}

/** A reference picture: a public one through its public link; a private one through a short-lived signed link, never kept. */
function RefThumb({ asset, alt, privateLabel }: { asset: string; alt: string; privateLabel: string }) {
  const [signed, setSigned] = useState<{ asset: string; url: string | null } | null>(null);
  const [bucket, ...rest] = asset.split("/");
  const path = rest.join("/");
  const isPrivate = bucket === "book-private";
  useEffect(() => {
    if (!isPrivate) return;
    let live = true;
    void supabase.storage
      .from(bucket)
      .createSignedUrl(path, 600)
      .then(({ data }) => live && setSigned({ asset, url: data?.signedUrl ?? null }));
    return () => {
      live = false;
    };
  }, [asset, bucket, path, isPrivate]);
  const src = isPrivate ? (signed?.asset === asset ? signed.url : null) : supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  return (
    <div className="relative flex h-[90px] items-center justify-center overflow-hidden rounded-row-sm bg-inset">
      {/* eslint-disable-next-line @next/next/no-img-element -- storage pictures of any size, shown as they are */}
      {src ? <img src={src} alt={alt} className="h-full w-full object-contain" /> : null}
      {bucket === "book-private" && <Lock size={12} aria-label={privateLabel} className="absolute right-1 top-1 text-ink-muted" />}
    </div>
  );
}
