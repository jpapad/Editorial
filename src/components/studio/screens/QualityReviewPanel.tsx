"use client";

// The quality review workspace (Pagewright 2.0, phase 1E.5) — an optional
// view of the picture book's drafts step. Per page: what was measured
// (technical checks, editorial heuristics), what a person has to look at
// (the continuity checklist from the approved Bible and storyboard), the
// picture with accurate page overlays (trim, safe area, room for the words,
// the fold — through the real crop), the model sheets beside it, the draft
// beside the finished picture, and the decisions: approve, reject, request
// a correction, review again. Never one score.
//
// Nothing here costs anything: inspecting is measured on the server
// (/api/quality-review, no AI). A correction request only PREPARES the
// words for "Change in words"; drawing is the user's own click there.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Circle, Eye, HelpCircle, Loader2, RefreshCw, Search, Wand2, XCircle } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { cn } from "@/utils/cn";
import { useT } from "@/lib/i18n";
import { placementGeometry, type Placement, type PxRect } from "@/lib/editorialGeometry";
import { bookProgress, finalGate, hardFailures, openFindings, reviewStatus, type BookProgress, type Decision, type Finding, type HumanAnswer, type QualityReview } from "@/lib/qualityReview";
import { correctionInstruction, inspectPicture, loadBookReviews, recordDecision, REVIEWS_MISSING, type DecisionRow } from "@/lib/qualityReviews";
import { findingText, METHOD_LABEL, RESULT_LABEL } from "@/lib/qualityText";
import type { PageLayout, TextPlace } from "@/lib/pictureBookStyles";
import type { BibleSnapshot } from "@/lib/visualBible";
import type { PicArt } from "@/utils/pictureBookSession";

export interface ReviewItem {
  /** The dialog's own page index (COVER for the cover). */
  index: number;
  label: string;
  /** 1-based story page; 0 for the cover. */
  page: number;
  cover: boolean;
  draft?: PicArt;
  final?: PicArt;
  layout: PageLayout;
  textPlace: TextPlace;
  ratio: string;
  scene: string;
  cast: string[];
}

export interface ReviewGate {
  block: boolean;
  warn: boolean;
  progress: BookProgress;
}

interface Props {
  sessionId: string | null;
  items: ReviewItem[];
  trimId: string;
  sheets: Record<string, PicArt>;
  castNames: Record<string, string>;
  bible: BibleSnapshot | null;
  storyboardVersion: number | null;
  /** The professional (directed) workflow: the final step is gated by the reviews. */
  professional: boolean;
  disabled?: boolean;
  onPrepareCorrection: (index: number, text: string) => void;
  onGate: (gate: ReviewGate | null) => void;
}

const ANSWERS: { value: HumanAnswer; label: string }[] = [
  { value: "present", label: "Correct" },
  { value: "wrong", label: "Wrong" },
  { value: "missing", label: "Missing" },
  { value: "obscured", label: "Can't be seen" },
  { value: "not_applicable", label: "Doesn't apply" },
];
const GROUPS: { key: Finding["category"][]; label: string }[] = [
  { key: ["technical"], label: "Technical" },
  { key: ["editorial"], label: "Page layout" },
  { key: ["character", "environment", "object"], label: "Continuity" },
  { key: ["coloring"], label: "Coloring" },
];
const STATE_LABEL: Record<QualityReview["state"], string> = {
  unreviewed: "Not reviewed",
  needs_review: "Needs review",
  approved: "Approved",
  rejected: "Rejected",
  correction_requested: "Correction requested",
};
const DECISION_LABEL: Record<Decision, string> = {
  approve: "Approved",
  reject: "Rejected",
  request_correction: "Correction requested",
  review_again: "Review again",
  override: "Accepted anyway",
  annotate: "Answered",
};

const isSessionStored = (id: string | null) => Boolean(id && !id.startsWith("local-"));
const currentArt = (it: ReviewItem, view: "draft" | "final") => (view === "final" && it.final ? it.final : it.draft ?? it.final);

export default function QualityReviewPanel(props: Props) {
  const t = useT();
  const { items, sessionId, onGate, professional } = props;
  const [reviews, setReviews] = useState<Record<string, QualityReview>>({});
  const [decisions, setDecisions] = useState<DecisionRow[]>([]);
  const [persist, setPersist] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<number>(items[0]?.index ?? 0);
  const [view, setView] = useState<"draft" | "final">("final");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [overlays, setOverlays] = useState({ trim: true, safe: true, text: true, fold: true });
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [overrideFor, setOverrideFor] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const storyRef = (r: QualityReview | undefined) => r?.storyboard ?? null;

  const apply = useCallback((data: Awaited<ReturnType<typeof loadBookReviews>>) => {
    if (!data) {
      setPersist(false);
      return;
    }
    setPersist(true);
    const map: Record<string, QualityReview> = {};
    for (const r of data.reviews) if (!map[r.assetId] || r.updatedAt! > map[r.assetId].updatedAt!) map[r.assetId] = r;
    setReviews((old) => ({ ...old, ...map }));
    setDecisions(data.decisions);
  }, []);
  const failLoad = useCallback((err: unknown) => setMessage({ tone: "error", text: err instanceof Error ? err.message : String(err) }), []);
  const reload = async () => {
    if (isSessionStored(sessionId)) await loadBookReviews(sessionId!).then(apply, failLoad);
  };
  useEffect(() => {
    if (isSessionStored(sessionId)) loadBookReviews(sessionId!).then(apply, failLoad);
  }, [sessionId, apply, failLoad]);

  const reviewOf = (art?: PicArt) => (art?.asset ? reviews[art.asset.id] : undefined);
  const isCurrent = (r: QualityReview | undefined, art?: PicArt) => Boolean(r && art?.asset && reviewStatus(r, { assetId: art.asset.id, bible: r.bible, storyboard: storyRef(r) }) === "current");
  const progress = bookProgress(
    items.map((it) => {
      const a = it.final ?? it.draft;
      const r = reviewOf(a);
      return { review: r ?? null, current: isCurrent(r, a) };
    }),
  );
  useEffect(() => {
    onGate(professional ? { ...finalGate(progress), progress } : null);
  }, [progress, professional, onGate]);

  const item = items.find((it) => it.index === selected) ?? items[0];
  const art = item ? currentArt(item, view) : undefined;
  const review = reviewOf(art);
  const placement: Placement | null = art && item && !item.cover && art.width && art.height ? placementGeometry({ imageWidth: art.width, imageHeight: art.height, trimId: props.trimId, layout: item.layout, textPlace: item.textPlace }) : null;

  async function inspect(it: ReviewItem, which: "draft" | "final") {
    const a = currentArt(it, which);
    if (!a?.asset) return;
    setBusy(`inspect:${it.index}`);
    setMessage(null);
    try {
      const answer = await inspectPicture({
        assetId: a.asset.id,
        subject: it.cover ? "cover:front" : `page:${it.page}`,
        category: it.cover ? "cover" : "picture-book",
        stage: a === it.final ? "final" : "draft",
        sessionId: isSessionStored(sessionId) ? sessionId : null,
        page: it.page,
        layout: it.cover ? null : { trimId: props.trimId, layout: it.layout, textPlace: it.textPlace },
        expectedRatio: it.ratio,
        meta: a.meta ? { provider: a.meta.provider, model: a.meta.model, requestedSize: a.meta.requestedSize, requestedQuality: a.meta.requestedQuality, promptVersion: a.meta.promptVersion } : null,
        bible: props.bible ? { bibleId: props.bible.bibleId, version: props.bible.version, fingerprint: props.bible.fingerprint } : null,
        storyboardVersion: it.cover ? null : props.storyboardVersion,
        pageScene: it.scene,
        cast: it.cast,
      });
      setReviews((r) => ({ ...r, [a.asset!.id]: answer.review }));
      if (!answer.persisted) setPersist(false);
      else await reload();
    } catch (err) {
      setMessage({ tone: "error", text: t(err instanceof Error ? err.message : String(err)) });
    } finally {
      setBusy(null);
    }
  }

  async function inspectAll() {
    for (const it of items) {
      const a = it.final ?? it.draft;
      if (a?.asset && !isCurrent(reviewOf(a), a)) await inspect(it, it.final ? "final" : "draft");
    }
  }

  async function decide(decision: Decision, extra: { findingCode?: string; reason?: string; annotation?: Record<string, unknown> } = {}) {
    if (!review?.id) return;
    setBusy(`decide:${decision}`);
    setMessage(null);
    try {
      await recordDecision(review.id, decision, extra);
      await reload();
      return true;
    } catch (err) {
      setMessage({ tone: "error", text: t(err instanceof Error ? err.message : String(err)) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function requestCorrection() {
    if (!item || !review) return;
    const chosen = review.findings.filter((f) => picked.includes(f.code));
    if (!chosen.length && reason.trim().length < 3) {
      setMessage({ tone: "error", text: t("Pick the findings to correct, or say what to change.") });
      return;
    }
    const text = correctionInstruction(chosen, reason);
    if (await decide("request_correction", { findingCode: chosen[0]?.code, reason: text.slice(0, 1000) })) {
      props.onPrepareCorrection(item.index, text);
      setPicked([]);
      setReason("");
      setMessage({ tone: "info", text: t("The correction is written in this page's “Change in words” box. Nothing is drawn until you press its wand (1 AI image).") });
    }
  }

  if (!item) return null;
  const hard = review ? hardFailures(review.findings) : [];
  const open = review ? openFindings(review.findings) : [];
  const canDecide = Boolean(review?.id) && persist !== false && !props.disabled && !busy;
  const log = review?.id ? decisions.filter((d) => d.reviewId === review.id).slice().reverse() : [];
  const cast = item.cast.filter((c) => props.sheets[c]);

  return (
    <section className="flex flex-col gap-3" aria-label={t("Quality review")} data-testid="quality-review">
      {/* Book progress */}
      <div className="flex flex-col gap-2 rounded-row-sm border border-hairline p-3" data-testid="review-progress">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MetaLabel>{t("Book review")}</MetaLabel>
          <Button variant="secondary" disabled={Boolean(busy) || props.disabled} onClick={() => void inspectAll()} icon={busy?.startsWith("inspect") ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}>
            {t("Check every page (free)")}
          </Button>
        </div>
        <ProgressBar p={progress} />
        <p className="text-helper text-ink-secondary">
          {t("{approved} of {total} approved · {open} need review · {correction} correction requested · {rejected} rejected · {unreviewed} not reviewed", { approved: progress.approved, total: progress.total, open: progress.open, correction: progress.correction, rejected: progress.rejected, unreviewed: progress.unreviewed })}
        </p>
        {professional && progress.hard + progress.rejected + progress.correction > 0 && (
          <p className="text-helper text-error" role="status">{t("The book can't be made yet: pages with a technical failure, a rejection or a requested correction must be fixed first.")}</p>
        )}
        {professional && progress.hard + progress.rejected + progress.correction === 0 && progress.unreviewed + progress.open > 0 && (
          <p className="text-helper text-warning" role="status">{t("Some pages haven't been reviewed. You can still make the book.")}</p>
        )}
        {persist === false && <p className="text-helper text-warning">{t(REVIEWS_MISSING)}</p>}
        {!isSessionStored(sessionId) && <p className="text-helper text-ink-muted">{t("This book isn't saved to your account, so reviews can't be kept.")}</p>}
      </div>

      {/* Pages */}
      <div role="tablist" aria-label={t("Pages")} className="flex flex-wrap gap-1.5">
        {items.map((it) => {
          const a = it.final ?? it.draft;
          const r = reviewOf(a);
          const state = r && isCurrent(r, a) ? r.state : "unreviewed";
          return (
            <button key={it.index} role="tab" aria-selected={it.index === item.index} onClick={() => { setSelected(it.index); setPicked([]); setOverrideFor(null); }} className={cn("flex items-center gap-1 rounded-pill border px-2.5 py-1 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", it.index === item.index ? "border-accent bg-accent-tint text-ink" : "border-hairline text-ink-secondary hover:bg-inset")}>
              <StateIcon state={state} hard={Boolean(r && hardFailures(r.findings).length)} />
              {it.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* The picture */}
        <div className="flex flex-col gap-2">
          {item.draft && item.final && (
            <div role="radiogroup" aria-label={t("Which picture")} className="flex gap-1">
              {(["draft", "final"] as const).map((v) => (
                <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={cn("rounded-pill border px-2.5 py-0.5 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent", view === v ? "border-accent bg-accent-tint text-ink" : "border-hairline text-ink-secondary")}>
                  {v === "draft" ? t("Draft (previous)") : t("Finished (current)")}
                </button>
              ))}
            </div>
          )}
          {art ? <ReviewImage art={art} placement={placement} overlays={overlays} label={item.label} /> : <div className="aspect-square w-full rounded-row-sm bg-inset" />}
          {placement && (
            <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-helper text-ink-secondary">
              <legend className="sr-only">{t("Overlays")}</legend>
              {(
                [
                  ["trim", t("Cut line")],
                  ["safe", t("Safe area")],
                  ["text", t("Room for the words")],
                  ...(placement.fold ? [["fold", t("Centre fold")]] : []),
                ] as [keyof typeof overlays, string][]
              ).map(([k, l]) => (
                <label key={k} className="flex items-center gap-1">
                  <input type="checkbox" checked={overlays[k]} onChange={(e) => setOverlays((o) => ({ ...o, [k]: e.target.checked }))} /> {l}
                </label>
              ))}
            </fieldset>
          )}
          {placement && <p className="text-helper text-ink-muted">{t("Overlays follow the real crop on the {trim} page: {ppi} ppi at print size.", { trim: props.trimId, ppi: placement.ppi })}</p>}
          {cast.length > 0 && (
            <div className="flex flex-col gap-1">
              <MetaLabel>{t("Model sheets")}</MetaLabel>
              <div className="grid grid-cols-3 gap-1.5">
                {cast.map((c) => (
                  <figure key={c} className="flex flex-col gap-0.5">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the book's own model sheets */}
                    <img src={props.sheets[c].src} alt={t("Model sheet: {name}", { name: props.castNames[c] ?? c })} className="aspect-[3/2] w-full rounded-row-sm bg-inset object-contain" />
                    <figcaption className="truncate text-helper text-ink-muted">{props.castNames[c] ?? c}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Findings and decisions */}
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body font-semibold text-ink" data-testid="review-state">
              {review ? t(STATE_LABEL[review.state]) : t("Not reviewed")}
            </span>
            <Button variant="secondary" disabled={!art?.asset || Boolean(busy) || props.disabled} onClick={() => void inspect(item, view)} icon={busy === `inspect:${item.index}` ? <Loader2 size={14} className="animate-spin" /> : review ? <RefreshCw size={14} /> : <Search size={14} />}>
              {review ? t("Check again (free)") : t("Check this page (free)")}
            </Button>
          </div>
          {!art?.asset && art && <p className="text-helper text-ink-muted">{t("This picture isn't stored in your account yet, so it can't be checked.")}</p>}
          {review && (
            <p className="text-helper text-ink-muted">
              {t("Measured checks run on the picture's own pixels; heuristics are hints, not verdicts; continuity is checked by you against the model sheets.")}
            </p>
          )}
          {review &&
            GROUPS.map((g) => {
              // What needs looking at first; passed checks after (the order within each is kept).
              const rank = (f: Finding) => (openFindings([f]).length ? 0 : f.result === "passed" ? 2 : 1);
              const list = review.findings.filter((f) => g.key.includes(f.category)).sort((a, b) => rank(a) - rank(b));
              if (!list.length) return null;
              return (
                <details key={g.label} open={list.some((f) => f.result !== "passed")} className="rounded-row-sm border border-hairline">
                  <summary className="cursor-pointer px-2.5 py-1.5 text-helper font-semibold text-ink">
                    {t(g.label)} · {t("{n} to look at", { n: openFindings(list).length })}
                  </summary>
                  <ul className="flex flex-col divide-y divide-hairline">
                    {list.map((f) => {
                      const { title, detail } = findingText(f, t);
                      const canPick = f.result === "failed" || f.result === "warning" || f.result === "needs_human" || (f.method === "manual" && f.human && f.human.answer !== "present" && f.human.answer !== "not_applicable");
                      return (
                        <li key={f.code} className="flex flex-col gap-1 px-2.5 py-2" data-finding={f.code}>
                          <div className="flex items-start gap-2">
                            <ResultIcon f={f} />
                            <div className="min-w-0 flex-1">
                              <p className="text-helper text-ink">{title}</p>
                              {detail && <p className="text-helper text-ink-secondary">{detail}</p>}
                              <p className="text-helper text-ink-muted">
                                {t(RESULT_LABEL[f.result])} · {t(METHOD_LABEL[f.method])}
                                {f.hard ? ` · ${t("can't be overridden")}` : ""}
                                {f.observability === "may_be_hidden" ? ` · ${t("may be hidden in this shot")}` : ""}
                                {f.overridden ? ` · ${t("accepted: {reason}", { reason: f.overridden.reason })}` : ""}
                              </p>
                            </div>
                            {canPick && (
                              <label className="flex shrink-0 items-center gap-1 text-helper text-ink-secondary">
                                <input type="checkbox" checked={picked.includes(f.code)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.code] : p.filter((c) => c !== f.code)))} aria-label={t("Include in the correction: {what}", { what: title })} />
                                {t("Fix")}
                              </label>
                            )}
                          </div>
                          {f.method === "manual" && (
                            <div role="radiogroup" aria-label={title} className="flex flex-wrap gap-1 pl-6">
                              {ANSWERS.map((a) => (
                                <button key={a.value} role="radio" aria-checked={f.human?.answer === a.value} disabled={!canDecide} onClick={() => void decide("annotate", { findingCode: f.code, annotation: { answer: a.value } })} className={cn("rounded-pill border px-2 py-0.5 text-helper outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50", f.human?.answer === a.value ? "border-accent bg-accent-tint text-ink" : "border-hairline text-ink-secondary hover:bg-inset")}>
                                  {t(a.label)}
                                </button>
                              ))}
                            </div>
                          )}
                          {!f.hard && f.method !== "manual" && (f.result === "warning" || f.result === "failed" || f.result === "needs_human") && !f.overridden && (
                            overrideFor === f.code ? (
                              <form className="flex gap-1 pl-6" onSubmit={(e) => { e.preventDefault(); void decide("override", { findingCode: f.code, reason: overrideReason }).then((done) => { if (done) { setOverrideFor(null); setOverrideReason(""); } }); }}>
                                <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} maxLength={300} placeholder={t("Why is it fine here?")} aria-label={t("Reason")} className="h-8 min-w-0 flex-1 rounded-row-sm border border-hairline bg-panel px-2 text-helper text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent" />
                                <Button variant="secondary" disabled={!canDecide || overrideReason.trim().length < 3}>{t("Accept")}</Button>
                              </form>
                            ) : (
                              <button className="self-start pl-6 text-helper text-accent underline-offset-2 hover:underline disabled:opacity-50" disabled={!canDecide} onClick={() => { setOverrideFor(f.code); setOverrideReason(""); }}>
                                {t("Accept anyway (with a reason)")}
                              </button>
                            )
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </details>
              );
            })}

          {review && (
            <div className="flex flex-col gap-2 rounded-row-sm border border-hairline p-2.5">
              <label className="flex flex-col gap-1 text-helper text-ink-secondary">
                {open.length ? t("Reason or note (needed to approve with {n} open)", { n: open.length }) : t("Note (optional)")}
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} className="rounded-row-sm border border-hairline bg-panel px-2 py-1 text-helper text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent" />
              </label>
              {hard.length > 0 && <p className="text-helper text-error">{t("A technical failure can't be approved: the picture must be redrawn.")}</p>}
              <div className="flex flex-wrap gap-1.5">
                <Button variant="primary" disabled={!canDecide || hard.length > 0 || (open.length > 0 && reason.trim().length < 3)} onClick={() => void decide("approve", { reason }).then((d) => d && setReason(""))} icon={<CheckCircle2 size={14} />}>
                  {t("Approve")}
                </Button>
                <Button variant="secondary" disabled={!canDecide} onClick={() => void requestCorrection()} icon={<Wand2 size={14} />}>
                  {t("Request a correction")}
                </Button>
                <Button variant="ghost" disabled={!canDecide} onClick={() => void decide("reject", { reason })} icon={<XCircle size={14} />}>
                  {t("Reject")}
                </Button>
                {review.state !== "needs_review" && review.state !== "unreviewed" && (
                  <Button variant="ghost" disabled={!canDecide} onClick={() => void decide("review_again")} icon={<Eye size={14} />}>
                    {t("Review again")}
                  </Button>
                )}
              </div>
              {log.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-helper text-ink-secondary">{t("History ({n})", { n: log.length })}</summary>
                  <ol className="mt-1 flex flex-col gap-0.5 text-helper text-ink-muted">
                    {log.map((d) => (
                      <li key={d.id}>
                        {new Date(d.createdAt).toLocaleString()} · {t(DECISION_LABEL[d.decision])}
                        {d.findingCode ? ` · ${d.findingCode}` : ""}
                        {d.reason ? ` — ${d.reason}` : ""}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>
          )}
          {message && (
            <p className={cn("text-helper", message.tone === "error" ? "text-error" : "text-ink-secondary")} role={message.tone === "error" ? "alert" : "status"}>
              {message.text}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function ProgressBar({ p }: { p: BookProgress }) {
  const t = useT();
  const parts = [
    { n: p.approved, cls: "bg-success", label: t("Approved") },
    { n: p.open, cls: "bg-warning", label: t("Needs review") },
    { n: p.correction + p.rejected, cls: "bg-error", label: t("To fix") },
    { n: p.unreviewed, cls: "bg-inset-alt", label: t("Not reviewed") },
  ];
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-pill bg-inset" role="img" aria-label={parts.map((x) => `${x.label}: ${x.n}`).join(", ")}>
      {parts.map((x) => (x.n ? <div key={x.label} className={x.cls} style={{ width: `${(x.n / Math.max(1, p.total)) * 100}%` }} /> : null))}
    </div>
  );
}

function StateIcon({ state, hard }: { state: QualityReview["state"]; hard: boolean }) {
  if (hard || state === "rejected" || state === "correction_requested") return <XCircle size={13} className="text-error" aria-hidden />;
  if (state === "approved") return <CheckCircle2 size={13} className="text-success" aria-hidden />;
  if (state === "needs_review") return <AlertTriangle size={13} className="text-warning" aria-hidden />;
  return <Circle size={13} className="text-ink-muted" aria-hidden />;
}

function ResultIcon({ f }: { f: Finding }) {
  const cls = "mt-0.5 shrink-0";
  if (f.overridden) return <CheckCircle2 size={14} className={cn(cls, "text-ink-muted")} aria-hidden />;
  if (f.result === "passed") return <CheckCircle2 size={14} className={cn(cls, "text-success")} aria-hidden />;
  if (f.result === "failed") return <XCircle size={14} className={cn(cls, "text-error")} aria-hidden />;
  if (f.result === "warning") return <AlertTriangle size={14} className={cn(cls, "text-warning")} aria-hidden />;
  return <HelpCircle size={14} className={cn(cls, "text-ink-muted")} aria-hidden />;
}

/** The picture at its own shape, with the page drawn over it in the picture's own pixels (so the overlay is exact). */
function ReviewImage({ art, placement, overlays, label }: { art: PicArt; placement: Placement | null; overlays: { trim: boolean; safe: boolean; text: boolean; fold: boolean }; label: string }) {
  const t = useT();
  const W = art.width || 1, H = art.height || 1;
  const r = (x: PxRect | null, cls: string, key: string, dash?: string) => (x ? <rect key={key} x={x.x} y={x.y} width={x.w} height={x.h} className={cls} fill="none" strokeWidth={2} strokeDasharray={dash} vectorEffect="non-scaling-stroke" /> : null);
  return (
    <div className="relative w-full overflow-hidden rounded-row-sm bg-inset" style={{ aspectRatio: `${W} / ${H}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the book's own stored picture */}
      <img src={art.src} alt={label} className="absolute inset-0 h-full w-full" />
      {placement && (
        <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full" role="img" aria-label={t("Page overlays")}>
          {placement.fit === "cover" && placement.visible && (
            <path d={`M0 0H${W}V${H}H0Z M${placement.visible.x} ${placement.visible.y}v${placement.visible.h}h${placement.visible.w}v${-placement.visible.h}Z`} fill="rgba(0,0,0,0.45)" fillRule="evenodd" />
          )}
          {overlays.trim && r(placement.trim, "stroke-white", "trim")}
          {overlays.safe && r(placement.safe, "stroke-sky-300", "safe", "6 4")}
          {overlays.text && placement.textZone && <rect x={placement.textZone.x} y={placement.textZone.y} width={placement.textZone.w} height={placement.textZone.h} className="fill-amber-300/25 stroke-amber-300" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
          {overlays.fold && placement.fold && <rect x={placement.fold.x} y={placement.fold.y} width={placement.fold.w} height={placement.fold.h} className="fill-rose-400/20 stroke-rose-400" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
          {overlays.fold && placement.gutterX !== null && <line x1={placement.gutterX} x2={placement.gutterX} y1={0} y2={H} className="stroke-rose-500" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
        </svg>
      )}
    </div>
  );
}
