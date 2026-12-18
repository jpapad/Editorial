"use client";

import { useState } from "react";
import Button from "@/components/studio/ui/Button";
import Card from "@/components/studio/ui/Card";
import MetaLabel from "@/components/studio/ui/MetaLabel";
import StatusDot from "@/components/studio/ui/StatusDot";
import ActivityChart from "@/components/studio/screens/ActivityChart";
import { daysLeft, formatUsd } from "@/lib/googleCost";
import { useT } from "@/lib/i18n";
import type { AiCreditSummary } from "@/types/database";

const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const cents = (usd: number) => Math.round(Number(usd) * 100);
const fromCents = (c: number) => formatUsd(c / 100);

/**
 * The Google Cloud credit (Nano Banana pictures): spent / left / days left,
 * per model and per day, with the budget and end date editable. Figures are
 * estimates from Google's token counts; Billing > Reports has the exact ones.
 */
export default function GoogleCreditsCard({ credits, onSave }: { credits: AiCreditSummary; onSave: (budgetUsd: number, expiresOn: string | null) => Promise<void> }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [budget, setBudget] = useState(String(credits.budget_usd ?? ""));
  const [expires, setExpires] = useState(credits.expires_on ?? "");

  const budgetUsd = credits.budget_usd === null ? null : Number(credits.budget_usd);
  const spent = Number(credits.spent_usd);
  const remaining = credits.remaining_usd === null ? null : Number(credits.remaining_usd);
  const usedPct = budgetUsd ? Math.min(100, (spent / budgetUsd) * 100) : 0;
  const days = daysLeft(credits.expires_on);
  const ended = (days !== null && days < 0) || (remaining !== null && remaining <= 1);
  const low = !ended && ((budgetUsd !== null && remaining !== null && remaining < budgetUsd * 0.2) || (days !== null && days < 14));
  // image_usd arrives with sql/14; before that every row is a picture.
  const imageUsd = credits.image_usd ?? spent;
  const avgPerPicture = credits.images ? Number(imageUsd) / credits.images : null;

  async function save() {
    const value = Number(budget);
    if (!Number.isFinite(value) || value < 0) return;
    await onSave(value, expires || null);
    setEditing(false);
  }

  return (
    <section aria-label={t("Google credits (Nano Banana)")}>
    <Card className="flex flex-col">
      <div className="flex items-center justify-between gap-4 border-b border-hairline px-5 py-4">
        <div className="flex items-center gap-2">
          <StatusDot tone={ended ? "error" : low ? "warning" : "success"} />
          <p className="text-section-title font-semibold text-ink">{t("Google credits (Nano Banana)")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setEditing((v) => !v)}>
          {editing ? t("Cancel") : t("Edit")}
        </Button>
      </div>

      <div className="flex flex-col gap-4 px-5 py-4">
        {ended && <p className="text-body font-medium text-error">{t("The credit has run out or ended — pictures now come from OpenAI / Fal.")}</p>}

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-body text-ink-secondary">
            <span className="text-page-title font-semibold text-ink" data-testid="credits-remaining">
              {remaining === null ? "—" : formatUsd(remaining)}
            </span>{" "}
            {budgetUsd === null ? t("left") : t("left of {budget}", { budget: formatUsd(budgetUsd) })}
          </p>
          <MetaLabel>
            {days === null
              ? t("No end date")
              : days < 0
                ? t("Ended {date}", { date: dayFmt.format(new Date(`${credits.expires_on}T00:00:00`)) })
                : t("{n} days left · until {date}", { n: days, date: dayFmt.format(new Date(`${credits.expires_on}T00:00:00`)) })}
          </MetaLabel>
        </div>

        {budgetUsd !== null && (
          <div
            role="progressbar"
            aria-label={t("Credit used")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(usedPct)}
            className="h-2 w-full overflow-hidden rounded-pill bg-inset"
          >
            <div className={`h-full rounded-pill ${ended ? "bg-error" : low ? "bg-warning" : "bg-accent"}`} style={{ width: `${Math.max(usedPct, spent > 0 ? 1 : 0)}%` }} />
          </div>
        )}

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Figure label={t("Spent")} value={formatUsd(spent)} />
          <Figure label={t("Today")} value={formatUsd(credits.today_usd)} />
          <Figure label={t("This month")} value={formatUsd(credits.month_usd)} />
          <Figure label={t("Pictures")} value={`${credits.images}${avgPerPicture === null ? "" : ` · ${t("{cost} each", { cost: formatUsd(avgPerPicture) })}`}`} />
          <Figure label={t("Text requests")} value={`${credits.text_requests ?? 0} · ${formatUsd(credits.text_usd ?? 0)}`} />
        </dl>

        {credits.by_model.length > 0 && (
          <ul className="flex flex-col gap-1" aria-label={t("Cost per model")}>
            {credits.by_model.map((m) => (
              <li key={m.model} className="flex items-center justify-between gap-3 text-helper text-ink-secondary">
                <span className="font-pw-mono text-mono text-ink">{m.model}</span>
                <span>
                  {m.kind === "text" ? t("{n} text requests", { n: m.images }) : t("{n} pictures", { n: m.images })} · {formatUsd(m.cost_usd)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <ActivityChart title={t("Google spend per day")} unit="" format={fromCents} points={credits.daily.map((d) => ({ day: d.day, value: cents(d.cost_usd) }))} />

        {editing && (
          <div className="flex flex-wrap items-end gap-3 rounded-row-sm bg-surface/60 p-3">
            <label className="flex flex-col gap-1 text-helper text-ink-secondary">
              {t("Credit (USD)")}
              <input
                type="number"
                min={0}
                step="0.01"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="h-8 w-28 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent"
              />
            </label>
            <label className="flex flex-col gap-1 text-helper text-ink-secondary">
              {t("Ends on")}
              <input
                type="date"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
                className="h-8 rounded-row-sm border border-hairline bg-panel px-2 text-body text-ink outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent"
              />
            </label>
            <Button variant="dark" size="sm" onClick={() => void save()}>
              {t("Save")}
            </Button>
          </div>
        )}

        <p className="text-helper text-ink-muted">{t("Estimated from the tokens Google reports for each picture. The exact amount is in Google Cloud → Billing → Reports, about a day later.")}</p>
      </div>
    </Card>
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt>
        <MetaLabel>{label}</MetaLabel>
      </dt>
      <dd className="text-card-title font-semibold text-ink">{value}</dd>
    </div>
  );
}
