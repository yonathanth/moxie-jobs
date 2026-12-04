"use client";

import { useState } from "react";
import { ANALYTICS_RANGES, type AdminAnalyticsDto, type AnalyticsDay, type AnalyticsRange } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminAnalytics } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Card, Chip, cx } from "@/components/ui";
import { formatBirr } from "@/lib/plans";

const n = (x: number) => x.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

type MetricKey = Exclude<keyof AnalyticsDay, "day">;
const METRICS: { key: MetricKey; label: string; note?: string; money?: boolean }[] = [
  { key: "activeUsers", label: "Active people" },
  { key: "newUsers", label: "New users" },
  { key: "setUp", label: "Finished setup" },
  { key: "jobViews", label: "Job views" },
  { key: "sourceClicks", label: "Source clicks", note: "“View on <source>” presses on a job page" },
  { key: "cvs", label: "CVs made" },
  { key: "alerts", label: "Alerts sent" },
  { key: "revenue", label: "Revenue", money: true },
];

const CHARGE_LABEL: Record<string, string> = {
  free_base: "Free first CV",
  taster: "Free tailoring",
  plan: "From a plan",
  credit: "Pack credit",
  purchase: "Bought",
  locked: "Locked (unpaid)",
};

export default function AnalyticsPage() {
  const [days, setDays] = useState<AnalyticsRange>(30);
  const a = useAdminAnalytics(days);

  return (
    <AdminShell title="Analytics">
      <div className="mt-4 flex gap-2">
        {ANALYTICS_RANGES.map((d) => (
          <Chip key={d} selected={days === d} onClick={() => setDays(d)}>
            {d} days
          </Chip>
        ))}
      </div>
      {a.isPending ? (
        <div className="mt-5">
          <RowsSkeleton count={6} />
        </div>
      ) : a.isError ? (
        <p className="mt-6 px-1 text-sm text-danger">{a.error.message}</p>
      ) : (
        <div className={cx("transition-opacity", a.isPlaceholderData && "opacity-60")}>
          <Body a={a.data} />
        </div>
      )}
    </AdminShell>
  );
}

function Body({ a }: { a: AdminAnalyticsDto }) {
  const range = `${a.days} days`;
  return (
    <>
      <Section title="Active people" note="Opened the Mini App or used the bot">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Today" value={n(a.active.today)} sub={`${pct(a.active.today, a.users.total)} of all users`} />
          <Stat label="Yesterday" value={n(a.active.yesterday)} />
          <Stat label="Last 7 days" value={n(a.active.d7)} sub={`${pct(a.active.d7, a.users.total)} of all users`} />
          <Stat label="Last 30 days" value={n(a.active.d30)} sub={`${pct(a.active.d30, a.users.total)} of all users`} />
        </div>
      </Section>

      <TrendCard series={a.series} trackingSince={a.trackingSince} />

      <Section title="Users">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="All users" value={n(a.users.total)} sub={`+${n(a.users.newToday)} today`} />
          <Stat label={`New in ${range}`} value={n(a.users.newInRange)} />
          <Stat label="Finished setup" value={n(a.users.setUp)} sub={`${pct(a.users.setUp, a.users.total)} of all users`} />
          <Stat label="Paying now" value={n(a.users.paidActive)} sub="Active Pro or Career" />
          <Stat label="Alerts paused" value={n(a.users.paused)} />
          <Stat label="Blocked the bot" value={n(a.users.blocked)} sub={pct(a.users.blocked, a.users.total)} />
        </div>
      </Section>

      <Section title="Engagement" note={`Last ${range}`}>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Job views" value={n(a.engagement.jobViews)} sub={`by ${n(a.engagement.jobViewers)} people`} />
          <Stat label="Source clicks" value={n(a.engagement.sourceClicks)} sub={`by ${n(a.engagement.sourceClickers)} people`} />
          <Stat label="Alerts sent" value={n(a.engagement.alerts)} sub={`${n(a.engagement.alertsToday)} today`} />
          <Stat label="Jobs saved" value={n(a.engagement.savedJobs)} />
        </div>
        <p className="mt-2 px-1 text-[12px] text-hint">
          Click-through: {pct(a.engagement.sourceClicks, a.engagement.jobViews)} of job views open the source.
        </p>
      </Section>

      <Section title="CVs">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="All CVs made" value={n(a.cvs.total)} sub={`by ${n(a.cvs.makers)} people`} />
          <Stat label="Today" value={n(a.cvs.today)} />
          <Stat label={`In ${range}`} value={n(a.cvs.inRange)} sub={`by ${n(a.cvs.makersInRange)} people`} />
          <Stat label="Per maker" value={a.cvs.makers ? (a.cvs.total / a.cvs.makers).toFixed(1) : "—"} sub="CVs on average" />
        </div>
        <Card className="mt-3">
          <h3 className="text-[13px] font-semibold text-hint">In {range}: how they were made</h3>
          <Breakdown
            rows={[
              ["Created", a.cvs.byFlow.create],
              ["Improved", a.cvs.byFlow.improve],
              ["Tailored to a job", a.cvs.byFlow.tailor],
            ]}
          />
          <h3 className="mt-4 text-[13px] font-semibold text-hint">How they were paid for</h3>
          <Breakdown rows={Object.entries(a.cvs.byCharge).map(([k, v]) => [CHARGE_LABEL[k] ?? k, v] as [string, number]).sort((x, y) => y[1] - x[1])} />
        </Card>
      </Section>

      <Section title="Revenue" note={`Last ${range}, real payments only`}>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Total" value={formatBirr(a.revenue.inRange)} sub={`${n(a.revenue.payments)} payments`} />
          <Stat label="Payers" value={n(a.revenue.payers)} />
          <Stat label="Plans" value={formatBirr(a.revenue.plans)} />
          <Stat label="CV packs" value={formatBirr(a.revenue.packs)} />
        </div>
      </Section>

      <Section title="Funnel" note={`People who joined in the last ${range}`}>
        <Card>
          <Funnel
            steps={[
              ["Joined", a.funnel.joined],
              ["Finished setup", a.funnel.setUp],
              ["Viewed a job", a.funnel.viewedJob],
              ["Opened a source", a.funnel.clickedSource],
              ["Made a CV", a.funnel.madeCv],
              ["Paid", a.funnel.paid],
            ]}
          />
        </Card>
      </Section>

      <Section title="Most viewed jobs" note={`Last ${range}`}>
        {a.topJobs.length === 0 ? (
          <Card className="text-center text-sm text-hint">No job views recorded yet.</Card>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-separator-subtle">
              {a.topJobs.map((j) => (
                <li key={j.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium">{j.title}</p>
                    {j.company && <p className="truncate text-[12px] text-hint">{j.company}</p>}
                  </div>
                  <div className="shrink-0 text-right text-[12px] text-hint">
                    <p>
                      <span className="font-semibold text-text">{n(j.views)}</span> views
                    </p>
                    <p>{n(j.clicks)} clicks</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Section>
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {note && <p className="truncate text-[12px] text-hint">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-3.5">
      <p className="text-xs font-medium text-hint">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
      {sub && <p className="mt-0.5 truncate text-[11px] text-hint">{sub}</p>}
    </Card>
  );
}

function Breakdown({ rows }: { rows: [string, number][] }) {
  const total = rows.reduce((a, [, v]) => a + v, 0);
  if (!total) return <p className="mt-2 text-[13px] text-hint">None in this range.</p>;
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {rows.map(([label, v]) => (
        <li key={label}>
          <div className="flex justify-between text-[13px]">
            <span>{label}</span>
            <span className="text-hint">
              {n(v)} · {pct(v, total)}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-pill">
            <div className="h-full rounded-full bg-ink" style={{ width: `${(v / total) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Funnel({ steps }: { steps: [string, number][] }) {
  const top = steps[0]?.[1] ?? 0;
  return (
    <ul className="flex flex-col gap-2.5">
      {steps.map(([label, v], i) => (
        <li key={label}>
          <div className="flex justify-between text-[13px]">
            <span>{label}</span>
            <span className="text-hint">
              <span className="font-semibold text-text">{n(v)}</span>
              {i > 0 && ` · ${pct(v, top)}`}
            </span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-pill">
            <div className="h-full rounded-full bg-ink" style={{ width: top ? `${(v / top) * 100}%` : 0 }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** One metric per day as bars; tap or hover a bar to read its day. */
function TrendCard({ series, trackingSince }: { series: AnalyticsDay[]; trackingSince: string | null }) {
  const [key, setKey] = useState<MetricKey>("activeUsers");
  const [hover, setHover] = useState<number | null>(null);
  const metric = METRICS.find((m) => m.key === key)!;
  const values = series.map((d) => d[key]);
  const peak = Math.max(0, ...values);
  const max = Math.max(1, peak);
  const total = values.reduce((a, b) => a + b, 0);
  const fmt = (v: number) => (metric.money ? formatBirr(v) : n(v));
  const shown = hover !== null ? series[hover] : null;
  const tracked = key === "activeUsers" || key === "jobViews" || key === "sourceClicks";

  return (
    <Section title="Day by day" note="Addis Ababa days">
      <div className="-mx-4 mb-2 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        {METRICS.map((m) => (
          <span key={m.key} className="shrink-0">
            <Chip selected={key === m.key} onClick={() => setKey(m.key)}>
              {m.label}
            </Chip>
          </span>
        ))}
      </div>
      <Card>
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-hint">{shown ? shortDay(shown.day) : `${metric.label}, ${series.length} days`}</p>
            <p className="text-2xl font-bold tracking-tight">{shown ? fmt(shown[key]) : key === "activeUsers" ? `${n(Math.round(total / Math.max(1, series.length)))} / day` : fmt(total)}</p>
          </div>
          <p className="text-right text-[11px] text-hint">peak {fmt(peak)}</p>
        </div>
        <div
          className="mt-3 flex h-36 items-end gap-[2px] border-b border-separator"
          role="img"
          aria-label={`${metric.label} per day: ${series.map((d) => `${shortDay(d.day)} ${d[key]}`).join(", ")}`}
          onMouseLeave={() => setHover(null)}
        >
          {series.map((d, i) => (
            <button
              key={d.day}
              type="button"
              className="group flex h-full min-w-0 flex-1 items-end"
              onMouseEnter={() => setHover(i)}
              onClick={() => setHover(hover === i ? null : i)}
              aria-label={`${shortDay(d.day)}: ${fmt(d[key])}`}
            >
              <span
                className={cx("block w-full rounded-t-[4px] transition-colors", hover === i ? "bg-accent" : "bg-ink/80 group-hover:bg-ink")}
                style={{ height: d[key] ? `max(2px, ${(d[key] / max) * 100}%)` : 0 }}
              />
            </button>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-hint">
          <span>{series[0] && shortDay(series[0].day)}</span>
          <span>{series.length > 0 && shortDay(series[series.length - 1]!.day)}</span>
        </div>
        {(metric.note || tracked) && (
          <p className="mt-2 text-[12px] text-hint">
            {metric.note && `${metric.note}. `}
            {tracked &&
              (trackingSince
                ? `Recorded since ${new Date(trackingSince).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`
                : "Recording starts with this update.")}
          </p>
        )}
      </Card>
    </Section>
  );
}
