"use client";

import { useState } from "react";
import { CheckCircle2, Eye, FileDown, Loader2, X } from "lucide-react";
import Button from "@/components/studio/ui/Button";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import Toggle from "@/components/studio/ui/Toggle";
import { cn } from "@/utils/cn";
import { useT } from "@/lib/i18n";
import type { DigitalProfile } from "@/utils/digitalPdf";
import type { DigitalExportReport } from "@/utils/digitalPdfCapture";

export interface DigitalExportChoice {
  profile: DigitalProfile;
  title: string;
  author: string;
  lang: string;
  skipBlankBacks: boolean;
}

const LANGS = [
  { value: "el", label: "Greek" },
  { value: "en", label: "English" },
  { value: "", label: "Not set" },
];

/**
 * Digital PDF (phase 3): for reading on a screen and sharing — real, searchable text in the book's
 * own fonts, pictures at their best for the size they're shown. No page-count rule (that is a
 * saddle-stitch printing constraint; a book set up for print, with bleed, exports for print).
 * Title, author and language go into the file only as the user writes them here.
 */
export default function DigitalExportDialog({
  pageCount,
  blankBacks,
  title,
  author,
  lang,
  thumbnails,
  onPreview,
  onExport,
  onClose,
}: {
  pageCount: number;
  blankBacks: number;
  title: string;
  author: string;
  lang: string;
  thumbnails: (string | undefined)[];
  onPreview: () => void;
  onExport: (choice: DigitalExportChoice, progress: (text: string) => void) => Promise<{ fileName: string; report: DigitalExportReport }>;
  onClose: () => void;
}) {
  const t = useT();
  const [profile, setProfile] = useState<DigitalProfile>("standard");
  const [docTitle, setDocTitle] = useState(title);
  const [docAuthor, setDocAuthor] = useState(author);
  const [docLang, setDocLang] = useState(lang);
  const [skipBlankBacks, setSkipBlankBacks] = useState(blankBacks > 0);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ fileName: string; report: DigitalExportReport } | null>(null);
  const busy = progress !== null;
  const count = pageCount - (skipBlankBacks ? blankBacks : 0);

  const option = (value: DigitalProfile, label: string, hint: string) => (
    <button
      key={value}
      type="button"
      role="radio"
      aria-checked={profile === value}
      onClick={() => setProfile(value)}
      disabled={busy}
      className={cn("flex flex-1 flex-col items-start gap-0.5 rounded-row border px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent", profile === value ? "border-accent bg-accent-tint" : "border-hairline hover:bg-inset-alt")}
    >
      <span className={cn("text-body font-semibold", profile === value ? "text-accent" : "text-ink")}>{t(label)}</span>
      <span className="text-helper text-ink-muted">{t(hint)}</span>
    </button>
  );

  async function run() {
    setError(null);
    setDone(null);
    setProgress(t("Getting ready…"));
    try {
      setDone(await onExport({ profile, title: docTitle, author: docAuthor, lang: docLang, skipBlankBacks }, setProgress));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The PDF could not be made. Nothing was downloaded — try again."));
    } finally {
      setProgress(null);
    }
  }

  const field = "h-8 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent";
  const mb = (n: number) => (n / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: n < 1024 * 1024 ? 2 : 1, minimumFractionDigits: n < 100 * 1024 ? 2 : 0 });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="digital-export-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
        className="flex max-h-[calc(100vh-48px)] w-[560px] max-w-full flex-col gap-4 overflow-y-auto rounded-panel bg-panel p-6 shadow-panel"
      >
        <div className="flex items-center justify-between">
          <p id="digital-export-title" className="flex items-center gap-2 text-modal-title font-semibold tracking-[-0.02em] text-ink">
            <FileDown size={19} aria-hidden />
            {t("Export digital PDF")}
          </p>
          <button type="button" aria-label={t("Close")} onClick={onClose} disabled={busy} className="flex h-8 w-8 items-center justify-center rounded-pill text-ink-secondary outline-none hover:bg-inset-alt focus-visible:ring-2 focus-visible:ring-accent">
            <X size={16} />
          </button>
        </div>
        <p className="text-helper text-ink-muted">{t("For reading on screens and sharing: the words stay real text you can select and search, in the book's own fonts.")}</p>

        <div className="flex flex-col gap-1.5">
          <MetaLabel>{t("Quality")}</MetaLabel>
          <div role="radiogroup" aria-label={t("Quality")} className="flex gap-2 max-md:flex-col">
            {option("standard", "Standard digital", "Smaller file for reading and sharing. Pictures sized for screens.")}
            {option("high", "High quality digital", "Larger file. Keeps the pictures at their full source detail.")}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <MetaLabel>{t("{n} pages", { n: count })}</MetaLabel>
            <Button variant="ghost" onClick={onPreview} disabled={busy} icon={<Eye size={14} />}>
              {t("Preview pages")}
            </Button>
          </div>
          <div aria-label={t("Pages in the PDF")} className="flex gap-1.5 overflow-x-auto pb-1">
            {thumbnails.map((src, i) => (
              <div key={i} className="flex shrink-0 flex-col items-center gap-0.5">
                <div className="h-14 w-14 overflow-hidden rounded-[3px] border border-hairline bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the page's own snapshot (data URL) */}
                  {src ? <img src={src} alt="" className="h-full w-full object-contain" /> : null}
                </div>
                <span className="text-[10px] tabular-nums text-ink-muted">{i + 1}</span>
              </div>
            ))}
          </div>
          {blankBacks > 0 && <Toggle checked={skipBlankBacks} onChange={setSkipBlankBacks} label={t("Leave out the {n} blank back page(s) (only needed for printing)", { n: blankBacks })} />}
        </div>

        <div className="flex flex-col gap-1.5">
          <MetaLabel>{t("Document details (optional)")}</MetaLabel>
          <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} maxLength={200} placeholder={t("Title")} aria-label={t("Title")} className={field} disabled={busy} />
          <input value={docAuthor} onChange={(e) => setDocAuthor(e.target.value)} maxLength={120} placeholder={t("Author (only if you want it in the file)")} aria-label={t("Author")} className={field} disabled={busy} />
          <select value={docLang} onChange={(e) => setDocLang(e.target.value)} aria-label={t("Language")} className={field} disabled={busy}>
            {LANGS.map((l) => (
              <option key={l.value} value={l.value}>
                {t(l.label)}
              </option>
            ))}
          </select>
        </div>

        {progress && (
          <p role="status" className="flex items-center gap-1.5 text-helper text-ink-secondary">
            <Loader2 size={12} className="animate-spin" /> {progress}
          </p>
        )}
        {error && (
          <p role="alert" className="text-helper text-error">
            {error}
          </p>
        )}
        {done && (
          <div role="status" className="flex flex-col gap-1 rounded-row border border-hairline bg-inset-alt px-3 py-2 text-helper text-ink-secondary">
            <p className="flex items-center gap-1.5 font-semibold text-ink">
              <CheckCircle2 size={14} className="text-success" aria-hidden /> {t("Downloaded {name}", { name: done.fileName })}
            </p>
            <p>{t("{size} MB · {pages} pages · real text on {text} of them", { size: mb(done.report.bytes), pages: done.report.pages, text: done.report.textPages })}</p>
            {done.report.textAsImage > 0 && <p>{t("{n} text box(es) use letters or effects the PDF can't set as text (a system font, bent or hollow letters), so they are kept as pictures.", { n: done.report.textAsImage })}</p>}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-hairline pt-4">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {done ? t("Close") : t("Cancel")}
          </Button>
          <Button variant="primary" onClick={() => void run()} disabled={busy || count === 0} icon={busy ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}>
            {done ? t("Export again") : t("Export PDF")}
          </Button>
        </div>
      </div>
    </div>
  );
}
