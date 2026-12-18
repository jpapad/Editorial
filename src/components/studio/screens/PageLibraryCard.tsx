"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Sparkles, Trash2 } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import Card from "@/components/studio/ui/Card";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import { supabase } from "@/lib/supabase/client";
import { generateLineArtPicture } from "@/lib/lineArt";
import { uploadBookImage } from "@/lib/imageUploader";
import { formatUsd } from "@/lib/googleCost";
import { LIBRARY_CATEGORIES, LIBRARY_IDEAS_MAX } from "@/services/pageLibrary";
import { useT } from "@/lib/i18n";
import type { PageLibraryRow } from "@/types/database";

/** A Flash picture, the usual library page (see GOOGLE_PRICES). */
const COST_PER_PAGE = 0.039;
const PARALLEL = 2;

type Progress = { done: number; total: number; failed: string[] } | null;

/**
 * Supervisors fill the ready-made page library (sql/15_page_library.sql):
 * pick a category, let the AI suggest subjects (or type them), and make the
 * pages — each one a normal AI picture (one credit, on the Google counter),
 * traced to vector like any other, uploaded to Storage and catalogued.
 */
export default function PageLibraryCard() {
  const t = useT();
  const [categories, setCategories] = useState<{ category: string; pages: number }[] | null>(null);
  const [recent, setRecent] = useState<PageLibraryRow[]>([]);
  const [category, setCategory] = useState<string>(LIBRARY_CATEGORIES[0]);
  const [count, setCount] = useState(12);
  const [subjects, setSubjects] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [progress, setProgress] = useState<Progress>(null);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef(false);

  const load = useCallback(async () => {
    const [cats, rows] = await Promise.all([supabase.rpc("page_library_categories"), supabase.from("page_library").select("*").order("created_at", { ascending: false }).limit(24)]);
    if (cats.error) return setCategories(null);
    setCategories((cats.data ?? []).map((c) => ({ category: c.category, pages: Number(c.pages) })));
    setRecent(rows.data ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch; setState happens after the awaits
    void load();
  }, [load]);

  const lines = subjects
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  async function suggest() {
    setSuggesting(true);
    setError(null);
    try {
      const { data: existing } = await supabase.from("page_library").select("subject").eq("category", category).limit(200);
      const response = await fetch("/api/page-library-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, count, avoid: (existing ?? []).map((r) => r.subject) }),
      });
      const body = (await response.json().catch(() => null)) as { subjects?: string[]; error?: string } | null;
      if (!response.ok || !body?.subjects) throw new Error(body?.error ?? `HTTP ${response.status}`);
      setSubjects(body.subjects.join("\n"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't get ideas."));
    } finally {
      setSuggesting(false);
    }
  }

  async function makeOne(subject: string): Promise<void> {
    const { src, size } = await generateLineArtPicture(subject, category, t, { aspectRatio: "portrait" });
    const url = await uploadBookImage(src);
    if (!url) throw new Error(t("Couldn't upload the picture — is image storage set up (sql/07)?"));
    const { error: insertError } = await supabase.from("page_library").insert({ category, subject, src: url, width: Math.round(size.width), height: Math.round(size.height) });
    if (insertError) throw new Error(insertError.message);
  }

  async function generate() {
    const queue = [...lines];
    if (queue.length === 0) return;
    stopRef.current = false;
    setError(null);
    const state = { done: 0, total: queue.length, failed: [] as string[] };
    setProgress({ ...state });
    const worker = async () => {
      for (let subject = queue.shift(); subject !== undefined && !stopRef.current; subject = queue.shift()) {
        try {
          await makeOne(subject);
        } catch (err) {
          state.failed.push(`${subject}: ${err instanceof Error ? err.message : "failed"}`);
        }
        state.done++;
        setProgress({ ...state, failed: [...state.failed] });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    setSubjects(state.failed.map((f) => f.slice(0, f.indexOf(": "))).join("\n"));
    await load();
  }

  async function remove(row: PageLibraryRow) {
    if (!window.confirm(t("Remove “{subject}” from the library?", { subject: row.subject }))) return;
    const { error: deleteError } = await supabase.from("page_library").delete().eq("id", row.id);
    if (deleteError) return window.alert(deleteError.message);
    await load();
  }

  if (categories === null) return null; // sql/15_page_library.sql not run yet

  const running = progress !== null && progress.done < progress.total;
  const total = categories.reduce((s, c) => s + c.pages, 0);
  const field = "h-8 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <section aria-label={t("Ready-made page library")}>
      <Card className="flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-hairline px-5 py-4">
          <p className="text-section-title font-semibold text-ink">{t("Ready-made page library")}</p>
          <MetaLabel>{t("{n} pages", { n: total })}</MetaLabel>
        </div>
        <div className="flex flex-col gap-3 px-5 py-4">
          <p className="text-helper text-ink-muted">{t("Make coloring pages in bulk while the Google credit lasts. Everyone can add them to a book from the editor's “Add page” menu, and they stay after the credit ends.")}</p>

          {categories.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("Pages per category")}>
              {categories.map((c) => (
                <li key={c.category} className="rounded-pill bg-inset px-2.5 py-1 text-helper text-ink-secondary">
                  {t(c.category)} · {c.pages}
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-helper text-ink-secondary">
              {t("Category")}
              <input list="library-categories" value={category} onChange={(e) => setCategory(e.target.value.slice(0, 80))} className={`${field} w-48`} />
              <datalist id="library-categories">
                {LIBRARY_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="flex flex-col gap-1 text-helper text-ink-secondary">
              {t("How many")}
              <input type="number" min={1} max={LIBRARY_IDEAS_MAX} value={count} onChange={(e) => setCount(Math.max(1, Math.min(LIBRARY_IDEAS_MAX, Number(e.target.value) || 1)))} className={`${field} w-20`} />
            </label>
            <Button variant="secondary" size="sm" icon={suggesting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} disabled={suggesting || running || !category.trim()} onClick={() => void suggest()}>
              {t("Suggest subjects")}
            </Button>
          </div>

          <label className="flex flex-col gap-1 text-helper text-ink-secondary">
            {t("Subjects, one per line (in English draws best)")}
            <textarea value={subjects} onChange={(e) => setSubjects(e.target.value)} rows={6} disabled={running} className="rounded-row-sm border border-hairline bg-panel px-2 py-1.5 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent" />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            {running ? (
              <Button variant="secondary" size="sm" onClick={() => (stopRef.current = true)}>
                {t("Stop")}
              </Button>
            ) : (
              <Button variant="dark" size="sm" icon={<Sparkles size={13} />} disabled={lines.length === 0} onClick={() => void generate()}>
                {t("Make {n} pages", { n: lines.length })}
              </Button>
            )}
            <span className="text-helper text-ink-muted">{t("about {cost} from the Google credit", { cost: formatUsd(lines.length * COST_PER_PAGE) })}</span>
            {progress && (
              <span role="status" className="text-helper font-medium text-ink">
                {t("{done} of {total} done", { done: progress.done, total: progress.total })}
                {progress.failed.length > 0 && ` · ${t("{n} failed", { n: progress.failed.length })}`}
              </span>
            )}
          </div>
          {error && <p className="text-helper text-error">{error}</p>}
          {progress && progress.failed.length > 0 && !running && (
            <details className="text-helper text-ink-secondary">
              <summary>{t("What failed (left in the list to try again)")}</summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {progress.failed.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </details>
          )}

          {recent.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <MetaLabel>{t("Latest pages")}</MetaLabel>
              <ul className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {recent.map((row) => (
                  <li key={row.id} className="group relative aspect-[3/4] overflow-hidden rounded-row-sm border border-hairline bg-white" title={`${t(row.category)} · ${row.subject}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- Storage links, any size */}
                    <img src={row.src} alt={row.subject} className="h-full w-full object-contain" loading="lazy" />
                    <button type="button" onClick={() => void remove(row)} aria-label={t("Remove “{subject}” from the library", { subject: row.subject })} className="absolute right-1 top-1 hidden rounded-pill bg-panel p-1 text-ink-secondary shadow-resting group-hover:block group-focus-within:block">
                      <Trash2 size={12} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}
