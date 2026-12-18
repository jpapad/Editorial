"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import { cn } from "@/utils/cn";
import { useT } from "@/lib/i18n";
import { supabase } from "@/lib/supabase/client";
import { pageFromImage } from "@/utils/imagePages";
import type { BookPage, PageSpace } from "@/types/editor";
import type { PageLibraryRow } from "@/types/database";

const MAX_PICK = 60;

type Load = { kind: "loading" } | { kind: "missing" } | { kind: "ready"; categories: { category: string; pages: number }[] };

/**
 * The ready-made page library (sql/15_page_library.sql): browse by
 * category, pick any number of pages, add them to the book — one page each,
 * the picture filling the safe area, like "Pictures as pages".
 */
export default function LibraryPagesDialog({ space, onAdd, onClose }: { space: PageSpace; onAdd: (pages: BookPage[]) => void; onClose: () => void }) {
  const t = useT();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [category, setCategory] = useState<string | null>(null);
  const [rows, setRows] = useState<PageLibraryRow[] | null>(null);
  const [picked, setPicked] = useState<PageLibraryRow[]>([]);

  useEffect(() => {
    void supabase.rpc("page_library_categories").then(({ data, error }) => {
      if (error) return setLoad({ kind: "missing" });
      const categories = (data ?? []).map((c) => ({ category: c.category, pages: Number(c.pages) }));
      setLoad({ kind: "ready", categories });
      setCategory(categories[0]?.category ?? null);
    });
  }, []);

  useEffect(() => {
    if (!category) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the grid while the next category loads
    setRows(null);
    void supabase
      .from("page_library")
      .select("*")
      .eq("category", category)
      .order("created_at", { ascending: false })
      .limit(200)
      .then(({ data }) => setRows(data ?? []));
  }, [category]);

  function toggle(row: PageLibraryRow) {
    setPicked((prev) => (prev.some((p) => p.id === row.id) ? prev.filter((p) => p.id !== row.id) : prev.length < MAX_PICK ? [...prev, row] : prev));
  }

  function add() {
    onAdd(picked.map((row) => pageFromImage(row.src, { width: row.width, height: row.height }, space)));
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lib-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="flex max-h-[90vh] w-[760px] max-w-full flex-col gap-4 rounded-panel bg-panel p-6 shadow-panel"
      >
        <div className="flex items-center justify-between">
          <p id="lib-title" className="text-modal-title font-semibold tracking-[-0.02em] text-ink">
            {t("Ready-made pages")}
          </p>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
            <X size={16} />
          </button>
        </div>

        {load.kind === "loading" && <p className="py-10 text-center text-body text-ink-secondary">{t("Loading…")}</p>}
        {(load.kind === "missing" || (load.kind === "ready" && load.categories.length === 0)) && <p className="py-10 text-center text-body text-ink-secondary">{t("The library is empty for now.")}</p>}

        {load.kind === "ready" && load.categories.length > 0 && (
          <>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("Category")}>
              {load.categories.map((c) => (
                <button
                  key={c.category}
                  type="button"
                  aria-pressed={category === c.category}
                  onClick={() => setCategory(c.category)}
                  className={cn("rounded-pill px-3 py-1 text-helper font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent", category === c.category ? "bg-ink text-on-ink" : "bg-inset text-ink-secondary hover:bg-inset-alt")}
                >
                  {t(c.category)} · {c.pages}
                </button>
              ))}
            </div>
            <div className="min-h-[240px] overflow-y-auto">
              {rows === null ? (
                <p className="py-10 text-center text-body text-ink-secondary">{t("Loading…")}</p>
              ) : (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {rows.map((row) => {
                    const on = picked.some((p) => p.id === row.id);
                    return (
                      <li key={row.id}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(row)}
                          title={row.subject}
                          className={cn("relative block aspect-[3/4] w-full overflow-hidden rounded-row-sm border bg-white outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "border-accent ring-2 ring-accent" : "border-hairline")}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- Storage links, any size */}
                          <img src={row.src} alt={row.subject} className="h-full w-full object-contain" loading="lazy" />
                          {on && (
                            <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-pill bg-accent text-white">
                              <Check size={12} aria-hidden />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-hairline pt-4">
          <Button variant="ghost" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="primary" onClick={add} disabled={picked.length === 0}>
            {picked.length === 1 ? t("Add 1 page") : t("Add {n} pages", { n: picked.length })}
          </Button>
        </div>
      </div>
    </div>
  );
}
