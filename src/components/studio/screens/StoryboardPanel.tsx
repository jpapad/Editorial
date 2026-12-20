"use client";

// The storyboard (Pagewright 2.0, phase 1D): the picture book's pages as an
// art director sees them — each page's beat, shot, place, objects, light,
// the room kept for the words and its picture so far. Without a Visual
// Bible it is an overview of the pages as they are. With one, it can be
// directed: a free deterministic proposal first, edited scene by scene
// (simple fields, advanced ones folded away), checked for continuity, and
// approved as an immutable version (sql/20) that the pictures then follow.
// Nothing here draws a picture; "Suggest with AI" is the only paid action,
// one text request, only on a click.

import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { cn } from "@/utils/cn";
import { useT } from "@/lib/i18n";
import { suggestDirection } from "@/lib/pictureBookArt";
import { approveStoryboard } from "@/lib/artDirections";
import {
  alignStoryboard,
  approveClean,
  CAMERAS,
  cleanStoryboard,
  COMPOSITIONS,
  compositionGeometry,
  continuityReport,
  DEPTHS,
  KIND_SHOT,
  kindFitsShot,
  proposeScene,
  proposeStoryboard,
  PURPOSES,
  readyToApprove,
  SCENE_KINDS,
  sequenceAdvice,
  TIMES,
  WEATHERS,
  type AgeBand,
  type CompositionGeometry,
  type ContinuityIssue,
  type DirectedPage,
  type SceneDirection,
  type Storyboard,
  type StoryboardState,
} from "@/lib/artDirection";
import { SHOT_LABEL, TEXT_PLACE_LABEL, LAYOUT_LABEL } from "@/lib/pictureBookStyles";
import type { BibleContent, BibleOverrides, BibleSnapshot } from "@/lib/visualBible";
import type { PictureBookPage, PictureBookPlan } from "@/services/pictureBook";
import type { PicArt } from "@/utils/pictureBookSession";

export const KIND_LABEL: Record<SceneDirection["kind"], string> = {
  establishing: "Establishing view",
  medium: "Medium shot",
  "close-up": "Close-up",
  portrait: "Emotional portrait",
  "over-shoulder": "Over the shoulder",
  interaction: "Characters together",
  action: "Action",
  detail: "Detail",
  transition: "Transition",
  quiet: "Quiet moment",
  climax: "Climax",
  closing: "Closing scene",
};
const PURPOSE_LABEL: Record<SceneDirection["purpose"], string> = {
  opening: "Opening",
  setup: "Setting the scene",
  problem: "The problem",
  rising: "Building up",
  turning: "Turning point",
  climax: "Climax",
  resolution: "Resolution",
  closing: "Ending",
  transition: "Transition",
};
const CAMERA_LABEL: Record<SceneDirection["camera"], string> = { "eye-level": "Eye level", low: "Low, looking up", high: "High, looking down", "birds-eye": "Bird's-eye" };
const COMPOSITION_LABEL: Record<SceneDirection["composition"], string> = { thirds: "Rule of thirds", centered: "Centred", diagonal: "Diagonal", symmetrical: "Symmetrical", frame: "Frame within a frame", "leading-lines": "Leading lines" };
const DEPTH_LABEL: Record<SceneDirection["depth"], string> = { shallow: "Shallow (soft background)", medium: "Medium", deep: "Deep (near to far)" };
const TIME_LABEL: Record<SceneDirection["time"], string> = { "": "Any time", dawn: "Dawn", morning: "Morning", midday: "Midday", afternoon: "Afternoon", dusk: "Dusk", night: "Night" };
const WEATHER_LABEL: Record<SceneDirection["weather"], string> = { "": "Any weather", clear: "Clear", cloudy: "Cloudy", rain: "Rain", snow: "Snow", fog: "Fog", wind: "Wind", storm: "Storm" };
const STATUS_LABEL: Record<SceneDirection["status"], string> = { draft: "Draft", approved: "Approved", rejected: "Rejected" };
const ISSUE_LABEL: Record<ContinuityIssue["code"], string> = {
  "unknown-entity": "Unknown character, place or object",
  "unapproved-variation": "Variation not approved in the Visual Bible",
  "missing-reference": "No approved picture: drawn from the description",
  "conflicting-description": "Contradicts the approved look",
  "unapproved-change": "A change the Visual Bible doesn't approve",
  "time-conflict": "The time of day contradicts itself",
  "location-change": "The place changes",
  "implicit-location": "A place is mentioned but not chosen",
  "composition-conflict": "This composition can't work",
  "stale-scene": "The page changed since the storyboard was approved",
};
const ADVICE_LABEL = { "repeated-kind": "Three pages in a row look alike", "no-establishing": "No page shows the whole place", "closing-not-quiet": "The last page isn't a calm ending" } as const;

export interface StoryboardPanelProps {
  plan: PictureBookPlan;
  /** The Visual Bible version frozen in the book, and its content with the book's overrides. */
  bible: BibleSnapshot | null;
  content: BibleContent | null;
  bibleOverrides: BibleOverrides | null;
  state: StoryboardState;
  onState: (next: StoryboardState) => void;
  onPage: (i: number, patch: Partial<PictureBookPage>) => void;
  /** Moves a page (null: not possible now — pictures are kept by page). */
  onMove: ((from: number, to: number) => void) | null;
  /** The book's session (null or "local-…": approving needs saved sessions). */
  sessionId: string | null;
  trimId: string;
  age: AgeBand;
  drafts: Record<number, PicArt>;
  finals: Record<number, PicArt>;
  sheets: Record<string, PicArt>;
  disabled?: boolean;
}

const input = "w-full min-w-0 rounded-row-sm border border-hairline bg-panel px-2.5 py-1.5 text-helper text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";
const select = cn(input, "h-8 py-0");

/** The storyboard's Bible link: the version it was planned or approved against. */
const bibleRef = (b: BibleSnapshot) => ({ id: b.bibleId, version: b.version, fingerprint: b.fingerprint });
const sameBible = (sb: Storyboard | null | undefined, b: BibleSnapshot | null) => Boolean(sb?.bible && b && sb.bible.id === b.bibleId && sb.bible.version === b.version && sb.bible.fingerprint === b.fingerprint);

/** The approved storyboard version pictures follow now — null when none, or approved with another Bible version. */
export function storyboardInForce(state: StoryboardState | undefined, bible: BibleSnapshot | null) {
  const a = state?.approved;
  return a && sameBible(a.content, bible) ? a : null;
}

export default function StoryboardPanel(props: StoryboardPanelProps) {
  const t = useT();
  const { plan, bible, content, state, onState, onPage, drafts, finals } = props;
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<"approve" | "suggest" | number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const headingId = useId();

  const pages: DirectedPage[] = plan.pages;
  const names = useMemo(() => Object.fromEntries([...plan.cast.map((c) => [c.id, c.name]), ...(content?.characters ?? []).map((c) => [c.id, c.name])]), [plan.cast, content]);
  const options = useMemo(() => ({ category: "picture-book" as const, age: props.age, trim: props.trimId, bible: bible ? bibleRef(bible) : null, names }), [props.age, props.trimId, bible, names]);
  const aligned = useMemo(() => (state.draft ? alignStoryboard(state.draft, pages, content, options) : null), [state.draft, pages, content, options]);
  const inForce = storyboardInForce(state, bible);
  const report = useMemo(
    () => (aligned ? continuityReport({ storyboard: aligned, bible: content, pages, cast: plan.cast.map((c) => c.id), sheets: new Set(Object.keys(props.sheets)), approved: inForce?.content ?? null }) : []),
    [aligned, content, pages, plan.cast, props.sheets, inForce]
  );
  const advice = aligned ? sequenceAdvice(aligned) : [];
  const nameOf = (id: string) => names[id] ?? content?.locations.find((l) => l.id === id)?.name ?? content?.props.find((p) => p.id === id)?.name ?? id;
  const canApproveVersion = Boolean(props.sessionId && !props.sessionId.startsWith("local-"));
  const changedSinceApproval = Boolean(inForce && aligned && JSON.stringify(cleanStoryboard({ ...aligned, bible: inForce.content.bible })) !== JSON.stringify(inForce.content));

  const save = (next: Storyboard) => onState({ ...state, draft: cleanStoryboard(next) });
  /** The page's shot follows a scene kind that needs another one (a close-up can't be a wide shot). */
  const writeThrough = (sb: Storyboard) => sb.scenes.forEach((s, i) => pages[i] && s.frame.shot !== pages[i].shot && onPage(i, { shot: s.frame.shot }));

  function propose() {
    const sb = proposeStoryboard(pages, content, options);
    writeThrough(sb);
    save(sb);
    setNote(t("A storyboard was proposed for every page (free — no AI). Review it, change anything, then approve it."));
  }

  function update(i: number, patch: Partial<SceneDirection>) {
    if (!aligned) return;
    const scene = { ...aligned.scenes[i], ...patch, status: patch.status ?? "draft" } as SceneDirection;
    if (patch.kind && !kindFitsShot(patch.kind, pages[i].shot)) {
      scene.frame = { ...scene.frame, shot: KIND_SHOT[patch.kind] };
      onPage(i, { shot: KIND_SHOT[patch.kind] });
    }
    save({ ...aligned, scenes: aligned.scenes.map((s, k) => (k === i ? scene : s)) });
  }

  function reproposeScene(i: number) {
    if (!aligned) return;
    const scene = proposeScene(pages[i], i, pages.length, content, options, aligned.scenes[i - 1]);
    if (scene.frame.shot !== pages[i].shot) onPage(i, { shot: scene.frame.shot });
    save({ ...aligned, scenes: aligned.scenes.map((s, k) => (k === i ? scene : s)) });
  }

  async function suggest(targets: number[]) {
    if (!bible || !aligned) return;
    setBusy(targets.length === 1 ? targets[0] - 1 : "suggest");
    setNote(null);
    try {
      const out = await suggestDirection({ bible, bibleOverrides: props.bibleOverrides, pages: pages.map((p) => ({ scene: p.scene, text: p.text, cast: p.cast, shot: p.shot, layout: p.layout, textPlace: p.textPlace })), targets, category: "picture-book", age: props.age, names }, t);
      const next = { ...aligned, scenes: aligned.scenes.map((s) => out.scenes.find((x) => x.page === s.page) ?? s) };
      writeThrough(next);
      save(next);
      setNote(out.rejected.length ? t("AI suggestion added as drafts. Left out (not in the Visual Bible or the page): {n}.", { n: out.rejected.length }) : t("AI suggestion added as drafts — review each scene before approving."));
    } catch (err) {
      setNote(`${err instanceof Error ? err.message : t("The suggestion failed")} ${t("The storyboard keeps its own plan.")}`);
    } finally {
      setBusy(null);
    }
  }

  async function approveVersion() {
    if (!aligned || !bible || !props.sessionId) return;
    setBusy("approve");
    setNote(null);
    try {
      const snap = await approveStoryboard(props.sessionId, { ...aligned, bible: bibleRef(bible) });
      onState({ draft: snap.content, approved: snap });
      setNote(t("Storyboard version {n} approved. Pictures drawn from now on follow it; the ones already drawn keep theirs.", { n: snap.version }));
    } catch (err) {
      setNote(err instanceof Error ? t(err.message) : t("The storyboard couldn't be approved."));
    } finally {
      setBusy(null);
    }
  }

  const issuesOf = (page: number) => report.filter((r) => r.page === page);
  const blockingCount = report.filter((r) => r.severity === "block").length;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3" data-testid="storyboard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={headingId} className="text-card-title font-semibold text-ink">
          {t("Storyboard")}
        </p>
        {bible && (
          <span className="rounded-pill bg-inset px-2.5 py-0.5 text-helper text-ink-secondary" data-testid="storyboard-status">
            {inForce ? (changedSinceApproval ? t("Version {n} in force · changed since — approve again to use the changes", { n: inForce.version }) : t("Version {n} approved · pictures follow it", { n: inForce.version })) : state.approved ? t("Approved with another Visual Bible version — approve again") : aligned ? t("Not approved yet · pictures use the Visual Bible only") : t("No storyboard yet")}
          </span>
        )}
      </div>

      {!bible ? (
        <p className="text-helper text-ink-muted">{t("An overview of the pages. To direct the pictures — shots, places, objects, light — choose a Visual Bible in step 1: the storyboard uses its characters, places and objects.")}</p>
      ) : !aligned ? (
        <div className="flex flex-col items-start gap-2 rounded-row-sm border border-dashed border-hairline p-3">
          <p className="text-helper text-ink-secondary">{t("Plan every picture like an art director: the shot, the place, the light and the room for the words. Optional — without it the book is drawn as before.")}</p>
          <Button variant="secondary" size="sm" disabled={props.disabled} onClick={propose} icon={<Sparkles size={13} />}>
            {t("Propose a storyboard (free)")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" disabled={props.disabled || busy !== null} onClick={() => save(approveClean(aligned, report))} icon={<Check size={13} />}>
            {t("Approve all clean scenes")}
          </Button>
          <Button variant="primary" size="sm" disabled={props.disabled || busy !== null || !readyToApprove(aligned, report) || !canApproveVersion} onClick={() => void approveVersion()} icon={busy === "approve" ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}>
            {t("Approve the storyboard")}
          </Button>
          <Button variant="ghost" size="sm" disabled={props.disabled || busy !== null} onClick={() => void suggest(aligned.scenes.map((s) => s.page))} icon={busy === "suggest" ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}>
            {t("Suggest all with AI")}
          </Button>
          <Button variant="ghost" size="sm" disabled={props.disabled || busy !== null} onClick={propose} icon={<RefreshCw size={13} />}>
            {t("Start over (free)")}
          </Button>
        </div>
      )}
      {bible && aligned && (
        <p className="text-helper text-ink-muted">
          {t("“Suggest with AI” uses one AI text request; the result is a draft to review. Everything else here is free.")} {!canApproveVersion && t("Approving needs saved progress (sql/17).")}{" "}
          {blockingCount > 0 && <span className="text-warning">{t("{n} problems to fix before approving.", { n: blockingCount })}</span>}
        </p>
      )}
      {advice.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-helper text-ink-secondary" aria-label={t("Advice on the sequence")}>
          {advice.map((a) => (
            <li key={`${a.note}-${a.page}`}>
              · {t(ADVICE_LABEL[a.note])} ({t("Page {n}", { n: a.page })})
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p className="text-helper text-ink-secondary" role="status">
          {note}
        </p>
      )}

      <ol className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2" aria-label={t("Storyboard pages")}>
        {pages.map((page, i) => {
          const scene = aligned?.scenes[i];
          const art = finals[i] ?? drafts[i];
          const drawnWith = art?.meta?.direction?.version;
          const geometry = compositionGeometry(props.trimId, page.layout, page.textPlace, scene?.composition);
          const issues = issuesOf(i + 1);
          const cardId = `${headingId}-p${i}`;
          return (
            <li key={i} aria-labelledby={cardId} className="flex min-w-0 flex-col gap-2 rounded-row-sm border border-hairline p-2.5" data-testid={`scene-${i + 1}`}>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <p id={cardId} className="text-body font-semibold text-ink">
                  {t("Page {n}", { n: i + 1 })} {scene && <span className="font-normal text-ink-muted">· {t(PURPOSE_LABEL[scene.purpose])}</span>}
                </p>
                {scene && <span className={cn("rounded-pill px-2 py-0.5 text-helper", scene.status === "approved" ? "bg-accent-tint text-accent" : scene.status === "rejected" ? "bg-inset text-error" : "bg-inset text-ink-secondary")}>{t(STATUS_LABEL[scene.status])}</span>}
              </div>
              <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
                {art ? (
                  // eslint-disable-next-line @next/next/no-img-element -- stored pictures
                  <img src={art.src} alt={t("Picture of page {n}", { n: i + 1 })} className="w-full rounded-row-sm bg-inset object-contain" />
                ) : (
                  <LayoutSketch geometry={geometry} label={t("Layout sketch — not a picture")} />
                )}
                <div className="flex min-w-0 flex-col gap-1 text-helper text-ink-secondary">
                  <p className="line-clamp-3 text-ink">{scene?.summary || page.scene}</p>
                  <p>
                    {scene ? t(KIND_LABEL[scene.kind]) : t(SHOT_LABEL[page.shot])} · {t(LAYOUT_LABEL[page.layout])} · {t(TEXT_PLACE_LABEL[page.textPlace])}
                  </p>
                  {page.cast.length > 0 && <p>{page.cast.map(nameOf).join(", ")}</p>}
                  {scene?.location && <p>📍 {nameOf(scene.location)}</p>}
                  {scene && scene.props.length > 0 && <p>✦ {scene.props.map(nameOf).join(", ")}</p>}
                  {scene && (scene.tone || scene.lighting || scene.time) && <p className="line-clamp-2">{[scene.tone, scene.time && t(TIME_LABEL[scene.time]), scene.lighting].filter(Boolean).join(" · ")}</p>}
                  <p className="text-ink-muted">
                    {art ? (drawnWith ? (inForce && drawnWith < inForce.version ? t("Drawn with an older storyboard (v{n})", { n: drawnWith }) : t("Drawn with storyboard v{n}", { n: drawnWith })) : t("Picture drawn")) : t("No picture yet")}
                    {bible && ` · ${t("Visual Bible v{n}", { n: bible.version })}`}
                  </p>
                </div>
              </div>
              {issues.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-helper" aria-label={t("Continuity checks for page {n}", { n: i + 1 })}>
                  {issues.map((x, k) => (
                    <li key={k} title={x.detail} className={x.severity === "block" ? "text-error" : x.severity === "warn" ? "text-warning" : "text-ink-muted"}>
                      {x.severity === "block" ? "⛔" : x.severity === "warn" ? "⚠" : "ℹ"} {t(ISSUE_LABEL[x.code])}
                      {x.entityId ? ` — ${nameOf(x.entityId)}` : ""}
                    </li>
                  ))}
                </ul>
              )}
              {scene && (
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" aria-expanded={open === i} aria-controls={`${cardId}-edit`} onClick={() => setOpen(open === i ? null : i)} className="flex items-center gap-1 rounded-pill border border-hairline px-2 py-0.5 text-helper text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent">
                    <ChevronDown size={12} className={cn("transition-transform", open === i && "rotate-180")} />
                    {t("Direct this page")}
                  </button>
                  <SmallAction disabled={props.disabled || scene.status === "approved" || issues.some((x) => x.severity === "block")} onClick={() => update(i, { status: "approved" })} icon={<Check size={12} />}>
                    {t("Approve")}
                  </SmallAction>
                  <SmallAction disabled={props.disabled || scene.status === "rejected"} onClick={() => update(i, { status: "rejected" })} icon={<X size={12} />}>
                    {t("Reject")}
                  </SmallAction>
                  <SmallAction disabled={props.disabled || busy !== null} onClick={() => reproposeScene(i)} icon={<RefreshCw size={12} />}>
                    {t("Propose again")}
                  </SmallAction>
                  <SmallAction disabled={props.disabled || busy !== null} onClick={() => void suggest([i + 1])} icon={busy === i ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}>
                    {t("Suggest with AI")}
                  </SmallAction>
                  {props.onMove && (
                    <>
                      <button type="button" aria-label={t("Move page {n} earlier", { n: i + 1 })} disabled={props.disabled || i === 0} onClick={() => props.onMove?.(i, i - 1)} className="flex h-6 w-6 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
                        <ArrowUp size={12} />
                      </button>
                      <button type="button" aria-label={t("Move page {n} later", { n: i + 1 })} disabled={props.disabled || i === pages.length - 1} onClick={() => props.onMove?.(i, i + 1)} className="flex h-6 w-6 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
                        <ArrowDown size={12} />
                      </button>
                    </>
                  )}
                </div>
              )}
              {scene && open === i && content && <SceneEditor id={`${cardId}-edit`} scene={scene} content={content} nameOf={nameOf} onChange={(patch) => update(i, patch)} disabled={props.disabled} />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SmallAction({ onClick, icon, disabled, children }: { onClick: () => void; icon: ReactNode; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex items-center gap-1 rounded-pill border border-hairline px-2 py-0.5 text-helper text-ink-secondary outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
      {icon}
      {children}
    </button>
  );
}

/** A schematic of where things go — clearly not a picture: the safe area, the words' zone, the fold, the focal point. */
function LayoutSketch({ geometry, label }: { geometry: CompositionGeometry; label: string }) {
  const [rw, rh] = geometry.ratio.split(":").map(Number);
  const w = 100;
  const h = Math.round((100 * rh) / rw);
  const g = geometry;
  return (
    <figure className="flex flex-col items-center gap-0.5">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="w-full rounded-row-sm bg-inset text-ink-muted">
        <rect x={g.safe.x * w} y={g.safe.y * h} width={g.safe.w * w} height={g.safe.h * h} fill="none" stroke="currentColor" strokeDasharray="2 2" strokeWidth="0.6" />
        {g.textZone && <rect x={g.textZone.x * w} y={g.textZone.y * h} width={g.textZone.w * w} height={g.textZone.h * h} fill="var(--accent)" opacity="0.18" />}
        {g.textZone && (
          <text x={(g.textZone.x + g.textZone.w / 2) * w} y={(g.textZone.y + g.textZone.h / 2) * h + 2} textAnchor="middle" fontSize="7" fill="currentColor">
            Aa
          </text>
        )}
        {g.fold && <rect x={g.fold.x * w} y={0} width={g.fold.w * w} height={h} fill="currentColor" opacity="0.12" />}
        <circle cx={g.focal.x * w} cy={g.focal.y * h} r="4" fill="none" stroke="var(--accent)" strokeWidth="1.2" />
        <circle cx={g.focal.x * w} cy={g.focal.y * h} r="1.2" fill="var(--accent)" />
      </svg>
      <figcaption className="text-center text-[10px] leading-tight text-ink-muted">{label}</figcaption>
    </figure>
  );
}

function SceneEditor({ id, scene, content, nameOf, onChange, disabled }: { id: string; scene: SceneDirection; content: BibleContent; nameOf: (id: string) => string; onChange: (patch: Partial<SceneDirection>) => void; disabled?: boolean }) {
  const t = useT();
  const field = (label: string, el: ReactNode) => (
    <label className="flex min-w-0 flex-col gap-0.5">
      <MetaLabel>{label}</MetaLabel>
      {el}
    </label>
  );
  return (
    <fieldset id={id} disabled={disabled} className="flex flex-col gap-2 rounded-row-sm bg-inset/50 p-2">
      <legend className="sr-only">{t("Direct this page")}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {field(
          t("Kind of picture"),
          <select value={scene.kind} onChange={(e) => onChange({ kind: e.target.value as SceneDirection["kind"] })} className={select}>
            {SCENE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
          </select>
        )}
        {field(
          t("Place"),
          <select value={scene.location ?? ""} onChange={(e) => onChange({ location: e.target.value || null })} className={select}>
            <option value="">{t("No particular place")}</option>
            {content.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        {field(
          t("Time of day"),
          <select value={scene.time} onChange={(e) => onChange({ time: e.target.value as SceneDirection["time"] })} className={select}>
            {TIMES.map((x) => (
              <option key={x} value={x}>
                {t(TIME_LABEL[x])}
              </option>
            ))}
          </select>
        )}
        {field(
          t("Weather"),
          <select value={scene.weather} onChange={(e) => onChange({ weather: e.target.value as SceneDirection["weather"] })} className={select}>
            {WEATHERS.map((x) => (
              <option key={x} value={x}>
                {t(WEATHER_LABEL[x])}
              </option>
            ))}
          </select>
        )}
        {field(t("Mood (in English)"), <input value={scene.tone} maxLength={200} onChange={(e) => onChange({ tone: e.target.value })} className={input} />)}
        {field(t("Short description (in English)"), <input value={scene.summary} maxLength={300} onChange={(e) => onChange({ summary: e.target.value })} className={input} />)}
      </div>
      {content.props.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Objects in the picture")}>
          <MetaLabel>{t("Objects")}</MetaLabel>
          {content.props.map((p) => {
            const on = scene.props.includes(p.id);
            return (
              <button key={p.id} type="button" aria-pressed={on} onClick={() => onChange({ props: on ? scene.props.filter((x) => x !== p.id) : [...scene.props, p.id] })} className={cn("rounded-pill border px-2 py-0.5 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "border-accent bg-accent-tint text-accent" : "border-hairline text-ink-muted")}>
                {p.name}
              </button>
            );
          })}
        </div>
      )}
      <details className="group">
        <summary className="cursor-pointer text-helper font-semibold text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{t("Advanced art direction")}</summary>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {field(
            t("Story beat"),
            <select value={scene.purpose} onChange={(e) => onChange({ purpose: e.target.value as SceneDirection["purpose"] })} className={select}>
              {PURPOSES.map((x) => (
                <option key={x} value={x}>
                  {t(PURPOSE_LABEL[x])}
                </option>
              ))}
            </select>
          )}
          {field(
            t("Camera"),
            <select value={scene.camera} onChange={(e) => onChange({ camera: e.target.value as SceneDirection["camera"] })} className={select}>
              {CAMERAS.map((x) => (
                <option key={x} value={x}>
                  {t(CAMERA_LABEL[x])}
                </option>
              ))}
            </select>
          )}
          {field(
            t("Composition"),
            <select value={scene.composition} onChange={(e) => onChange({ composition: e.target.value as SceneDirection["composition"] })} className={select}>
              {COMPOSITIONS.map((x) => (
                <option key={x} value={x}>
                  {t(COMPOSITION_LABEL[x])}
                </option>
              ))}
            </select>
          )}
          {field(
            t("Depth"),
            <select value={scene.depth} onChange={(e) => onChange({ depth: e.target.value as SceneDirection["depth"] })} className={select}>
              {DEPTHS.map((x) => (
                <option key={x} value={x}>
                  {t(DEPTH_LABEL[x])}
                </option>
              ))}
            </select>
          )}
          {field(t("Focal point"), <input value={scene.focal} maxLength={200} onChange={(e) => onChange({ focal: e.target.value })} className={input} />)}
          {field(t("Lighting"), <input value={scene.lighting} maxLength={200} onChange={(e) => onChange({ lighting: e.target.value })} className={input} />)}
          {field(t("Foreground"), <input value={scene.foreground} maxLength={200} onChange={(e) => onChange({ foreground: e.target.value })} className={input} />)}
          {field(t("Middle ground"), <input value={scene.middleground} maxLength={200} onChange={(e) => onChange({ middleground: e.target.value })} className={input} />)}
          {field(t("Background"), <input value={scene.background} maxLength={200} onChange={(e) => onChange({ background: e.target.value })} className={input} />)}
          {field(t("Interaction"), <input value={scene.interaction} maxLength={200} onChange={(e) => onChange({ interaction: e.target.value })} className={input} />)}
          {scene.characters.map((c, k) => (
            <div key={c.id} className="grid grid-cols-2 gap-1.5 sm:col-span-2">
              {field(t("{name}: pose", { name: nameOf(c.id) }), <input value={c.pose} maxLength={200} onChange={(e) => onChange({ characters: scene.characters.map((x, j) => (j === k ? { ...x, pose: e.target.value } : x)) })} className={input} />)}
              {field(t("{name}: expression", { name: nameOf(c.id) }), <input value={c.expression} maxLength={200} onChange={(e) => onChange({ characters: scene.characters.map((x, j) => (j === k ? { ...x, expression: e.target.value } : x)) })} className={input} />)}
            </div>
          ))}
          <label className="flex min-w-0 flex-col gap-0.5 sm:col-span-2">
            <MetaLabel>{t("Avoid on this page (one per line)")}</MetaLabel>
            <textarea key={scene.restrictions.join("\n")} defaultValue={scene.restrictions.join("\n")} rows={2} onBlur={(e) => onChange({ restrictions: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} className={cn(input, "resize-y")} />
          </label>
          <label className="flex items-center gap-2 text-helper text-ink sm:col-span-2">
            <input type="checkbox" checked={scene.repeatOk} onChange={(e) => onChange({ repeatOk: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
            {t("Repeat the previous pages' shot on purpose (a refrain)")}
          </label>
        </div>
      </details>
    </fieldset>
  );
}
