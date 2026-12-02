"use client";

import { Check, Copy, Send } from "lucide-react";
import { useState } from "react";
import type { CreatorDayStat, CreatorPayoutDto, CreatorTotals } from "@ethio/shared";
import { cx } from "@/components/ui";
import { formatBirr, formatDate } from "@/lib/plans";
import { getWebApp, haptic } from "@/lib/telegram";
import { APP_NAME } from "@/lib/config";

/* Pieces shared by Profile → Creator and Admin → Creators. Totals only, never who joined. */

/** The creator's link with Copy and Share. */
export function CreatorLinkBox({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      haptic.success();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      haptic.error();
    }
  };
  const share = () => {
    const text = `Get the jobs that match you on Telegram with ${APP_NAME}.`;
    const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
    const wa = getWebApp();
    if (wa) wa.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  };
  return (
    <div>
      <div className="flex items-center gap-2 rounded-xl border border-separator bg-neutral-50 px-3 py-2.5">
        <p className="min-w-0 flex-1 truncate font-mono text-[13px]">{link.replace(/^https:\/\//, "")}</p>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-separator text-[14px] font-semibold transition-colors hover:bg-neutral-50"
        >
          {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy link"}
        </button>
        <button
          type="button"
          onClick={share}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ink text-[14px] font-semibold text-white transition-colors hover:bg-ink-hover"
        >
          <Send className="size-4" />
          Share
        </button>
      </div>
    </div>
  );
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "0%");

/** People and money, as two small groups of figures. */
export function CreatorTotalsGrid({ totals: t }: { totals: CreatorTotals }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Joined" value={t.joined.toLocaleString("en-US")} sub={`${t.setUp} set up`} />
        <Figure label="Paid" value={t.paying.toLocaleString("en-US")} sub={`${pct(t.paying, t.joined)} of joined`} />
        <Figure label="Paying now" value={t.payingNow.toLocaleString("en-US")} sub="Plan running" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Earned" value={formatBirr(t.earnedEtb)} sub={`from ${formatBirr(t.revenueEtb)}`} />
        <Figure label="Paid out" value={formatBirr(t.paidOutEtb)} />
        <Figure label="Owed" value={formatBirr(t.owedEtb)} strong={t.owedEtb > 0} />
      </div>
    </div>
  );
}

function Figure({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={cx("rounded-xl border border-separator px-3 py-2.5", strong && "border-accent-border bg-accent-soft")}>
      <p className="text-[11px] font-medium text-hint">{label}</p>
      <p className="mt-0.5 truncate text-[17px] font-bold tracking-tight">{value}</p>
      {sub && <p className="truncate text-[11px] text-hint">{sub}</p>}
    </div>
  );
}

const METRICS = {
  joined: { label: "Joined", value: (d: CreatorDayStat) => d.joined, format: (n: number) => `${n} joined` },
  payments: { label: "Payments", value: (d: CreatorDayStat) => d.payments, format: (n: number) => `${n} ${n === 1 ? "payment" : "payments"}` },
  earned: { label: "Earned", value: (d: CreatorDayStat) => d.earnedEtb, format: (n: number) => formatBirr(n) },
} as const;
type Metric = keyof typeof METRICS;

const dayLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Last 30 days as one series of thin bars; tap a bar for its day. */
export function CreatorDaysChart({ days }: { days: CreatorDayStat[] }) {
  const [metric, setMetric] = useState<Metric>("joined");
  const [active, setActive] = useState<number | null>(null);
  const m = METRICS[metric];
  const values = days.map(m.value);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const shown = active !== null ? days[active] : null;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1 rounded-lg bg-pill p-0.5" role="tablist">
          {(Object.keys(METRICS) as Metric[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={metric === k}
              onClick={() => {
                setMetric(k);
                setActive(null);
              }}
              className={cx("rounded-md px-2.5 py-1 text-[12px] font-semibold", metric === k ? "bg-surface text-text shadow-sm" : "text-hint")}
            >
              {METRICS[k].label}
            </button>
          ))}
        </div>
        <p className="text-right text-[12px] text-hint">
          {shown ? (
            <>
              <span className="font-semibold text-text">{m.format(m.value(shown))}</span> · {dayLabel(shown.date)}
            </>
          ) : (
            <>
              <span className="font-semibold text-text">{m.format(total)}</span> · 30 days
            </>
          )}
        </p>
      </div>
      <div className="relative mt-3 h-28 border-b border-separator" onMouseLeave={() => setActive(null)}>
        {/* Recessive mid gridline. */}
        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-separator-subtle" aria-hidden />
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {days.map((d, i) => {
            const v = values[i];
            return (
              <button
                key={d.date}
                type="button"
                aria-label={`${dayLabel(d.date)}: ${m.format(v)}`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onClick={() => setActive(active === i ? null : i)}
                className="flex h-full min-w-0 flex-1 items-end"
              >
                <span
                  className={cx("block w-full rounded-t-[4px] transition-colors", v ? (active === i ? "bg-sky-700" : "bg-sky-500") : "bg-transparent")}
                  style={{ height: v ? `${Math.max(4, (v / max) * 100)}%` : 0 }}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-hint">
        <span>{days[0] && dayLabel(days[0].date)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

export function PayoutList({ payouts, empty }: { payouts: (CreatorPayoutDto & { paidBy?: string | null })[]; empty: string }) {
  if (!payouts.length) return <p className="text-[13px] text-hint">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y divide-separator-subtle">
      {payouts.map((p) => (
        <li key={p.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold">{formatBirr(p.amountEtb)}</p>
            <p className="truncate text-[12px] text-hint">
              {[formatDate(p.paidAt), p.method, p.reference, p.paidBy ? `by ${p.paidBy}` : null].filter(Boolean).join(" · ")}
            </p>
            {p.note && <p className="mt-0.5 text-[12px] text-hint">{p.note}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

