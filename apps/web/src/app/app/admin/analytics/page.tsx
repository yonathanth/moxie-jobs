"use client";

import { useState } from "react";
import {
  ANALYTICS_RANGES,
  CV_PACK_CONTENTS,
  JOIN_TO_PAY_BUCKETS,
  PERIOD_LABEL,
  PLAN_NAME,
  type AdminAnalyticsDto,
  type AnalyticsDay,
  type AnalyticsPayments,
  type AnalyticsRange,
  type FailedPaymentPeople,
  type BillingPeriod,
  type CvPackId,
  type JoinToPayBucket,
  type Plan,
  type WeeklyEngaged,
} from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminAnalytics, useSendWinback, useTestWinback, useWinbackPreview } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Button, Card, Chip, cx, ErrorText } from "@/components/ui";
import { formatBirr } from "@/lib/plans";

const n = (x: number) => x.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
/** Like pct, with one decimal under 10% (2 of 713 = 0.3%, not 0%). */
const pct1 = (a: number, b: number) => (b && a > 0 && a / b < 0.1 ? `${((a / b) * 100).toFixed(1)}%` : pct(a, b));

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

      <WeeklyEngagedCard weeks={a.weeklyEngaged} />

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
          Click-through: {pct(a.engagement.sourceClicks + a.engagement.applyClicks, a.engagement.jobViews)} of job views open the source or apply directly (
          {n(a.engagement.applyClicks)} direct Apply / email / call taps).
        </p>
        <Card className="mt-3">
          <h3 className="text-[13px] font-semibold text-hint">New jobs in {range}: how people can apply</h3>
          <Breakdown
            rows={[
              ["Employer's link or Telegram", a.applyRoutes.link],
              ["By email", a.applyRoutes.email],
              ["By phone", a.applyRoutes.phone],
              ["Only via the original post", a.applyRoutes.source],
            ]}
          />
          <p className="mt-3 text-[12px] text-hint">
            The first three get a direct Apply button. &ldquo;Only via the original post&rdquo; sends people to the source, which may be a job board
            or aggregator.
          </p>
        </Card>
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

      <PaymentsSection p={a.payments} range={range} />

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

/** Where checkouts start: paywall reasons (paywall.tsx PaywallReason), the Plans page and the CV flow. */
const SOURCE_LABEL: Record<string, string> = {
  "paywall:premium_job": "Premium job",
  "paywall:daily_cap": "Daily alert limit",
  "paywall:apply_locked": "Locked apply (over the limit)",
  "paywall:professions": "Role limit",
  "paywall:categories": "Category limit",
  "paywall:fields": "Field of study limit",
  "paywall:locations": "Location limit",
  "paywall:cv_ai": "CV AI tools",
  "paywall:cvs": "Out of CVs",
  "paywall:renew": "Renewal reminder",
  "paywall:welcome": "Welcome pop-up",
  plans_page: "Plans page",
  cv_flow: "CV flow (packs)",
  winback: "Failed payment message",
  untracked: "Before tracking",
};

const BUCKET_LABEL: Record<JoinToPayBucket, string> = {
  lt10m: "Under 10 minutes",
  lt1h: "10 to 60 minutes",
  lt1d: "1 to 24 hours",
  lt3d: "1 to 3 days",
  lt7d: "3 to 7 days",
  lt30d: "7 to 30 days",
  gte30d: "30 days or more",
};

const PROMO_LABEL: Record<string, string> = {
  upgrade: "Upgrade",
  cv: "Make a CV",
  packs: "CV packs",
  cap: "Alert limit",
  setup: "Setup reminder",
  winback: "Failed payment message",
  premium: "Premium job",
  renew_soon: "Renewal (before)",
  renew_lapsed: "Renewal (ended)",
};

function productLabel(plan: string, period: string): string {
  if (plan in CV_PACK_CONTENTS) return `${CV_PACK_CONTENTS[plan as CvPackId].name} CV pack`;
  // Single CVs, no longer sold (old rows).
  if (plan === "cv_new") return "Single CV";
  if (plan === "cv_tailor") return "Single tailored CV";
  return `${PLAN_NAME[plan as Plan] ?? plan} · ${PERIOD_LABEL[period as BillingPeriod] ?? period}`;
}

const hours = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);

function PaymentsSection({ p, range }: { p: AnalyticsPayments; range: string }) {
  const sources = p.bySource.filter((s) => s.views || s.checkouts);
  return (
    <Section title="Payments" note={`Checkouts started in the last ${range}`}>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Checkouts" value={n(p.checkouts)} sub={p.pending ? `${n(p.pending)} still waiting` : undefined} />
        <Stat label="Went through" value={n(p.paid)} sub={`${pct(p.paid, p.checkouts)} of checkouts`} />
        <Stat label="Failed or abandoned" value={n(p.failed)} sub={pct(p.failed, p.checkouts)} />
        <Stat
          label="Joined to first payment"
          value={p.joinToPay.medianHours === null ? "—" : hours(p.joinToPay.medianHours)}
          sub={`median, ${n(p.joinToPay.payers)} new payers`}
        />
      </div>

      <Card className="mt-3 p-0">
        <h3 className="px-4 pt-3.5 text-[13px] font-semibold text-hint">Which paywall sells</h3>
        {sources.length === 0 ? (
          <p className="px-4 pb-3.5 pt-2 text-[13px] text-hint">No paywall views or checkouts in this range.</p>
        ) : (
          <ul className="mt-1 divide-y divide-separator-subtle">
            {sources.map((s) => (
              <li key={s.source} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">{SOURCE_LABEL[s.source] ?? s.source}</p>
                  <p className="truncate text-[12px] text-hint">
                    {s.source.startsWith("paywall:") && `${n(s.views)} views by ${n(s.viewers)} · `}
                    {n(s.checkouts)} checkouts · {n(s.paid)} paid
                    {s.viewers > 0 && ` · ${pct(s.payers, s.viewers)} of viewers paid`}
                  </p>
                </div>
                <p className="shrink-0 text-right text-[14px] font-semibold">{formatBirr(s.revenue)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-3">
        <h3 className="text-[13px] font-semibold text-hint">Time from joining to first payment</h3>
        <Breakdown rows={JOIN_TO_PAY_BUCKETS.map((b) => [BUCKET_LABEL[b], p.joinToPay.buckets[b]] as [string, number])} />
        <p className="mt-3 text-[12px] text-hint">People whose first payment was in this range.</p>
      </Card>

      <Card className="mt-3 p-0">
        <h3 className="px-4 pt-3.5 text-[13px] font-semibold text-hint">What they buy</h3>
        {p.products.length === 0 ? (
          <p className="px-4 pb-3.5 pt-2 text-[13px] text-hint">None in this range.</p>
        ) : (
          <ul className="mt-1 divide-y divide-separator-subtle">
            {p.products.map((r) => (
              <Row
                key={`${r.plan}-${r.period}`}
                label={productLabel(r.plan, r.period)}
                sub={`${n(r.paid)} of ${n(r.checkouts)} went through (${pct(r.paid, r.checkouts)})`}
                value={formatBirr(r.revenue)}
              />
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-3 p-0">
        <h3 className="px-4 pt-3.5 text-[13px] font-semibold text-hint">Wallets</h3>
        {p.methods.length === 0 ? (
          <p className="px-4 pb-3.5 pt-2 text-[13px] text-hint">None in this range.</p>
        ) : (
          <ul className="mt-1 divide-y divide-separator-subtle">
            {p.methods.map((r) => (
              <Row key={r.method} label={r.method} sub={`${n(r.paid)} of ${n(r.checkouts)} went through`} value={pct(r.paid, r.checkouts)} />
            ))}
          </ul>
        )}
      </Card>

      {p.failures.length > 0 && (
        <Card className="mt-3 p-0">
          <h3 className="px-4 pt-3.5 text-[13px] font-semibold text-hint">Why payments failed</h3>
          <ul className="mt-1 divide-y divide-separator-subtle">
            {p.failures.map((r) => (
              <Row key={r.reason} label={r.reason} value={n(r.count)} wrap />
            ))}
          </ul>
        </Card>
      )}

      <FailedPeopleCard f={p.failedPeople} />

      <Card className="mt-3 p-0">
        <h3 className="px-4 pt-3.5 text-[13px] font-semibold text-hint">Bot promos</h3>
        {p.promos.length === 0 ? (
          <p className="px-4 pb-3.5 pt-2 text-[13px] text-hint">No promos sent in this range.</p>
        ) : (
          <ul className="mt-1 divide-y divide-separator-subtle">
            {p.promos.map((r) => (
              <Row key={r.kind} label={PROMO_LABEL[r.kind] ?? r.kind} sub={`${n(r.sent)} sent · paid within 24 h`} value={`${n(r.paid24h)} · ${pct1(r.paid24h, r.sent)}`} />
            ))}
          </ul>
        )}
      </Card>
    </Section>
  );
}

/** People with a failed checkout: did they pay anyway, were they already paying, or are they lost (the win-back audience)? */
function FailedPeopleCard({ f }: { f: FailedPaymentPeople }) {
  if (f.people === 0) {
    return (
      <Card className="mt-3">
        <h3 className="text-[13px] font-semibold text-hint">People with a failed payment</h3>
        <p className="mt-2 text-[13px] text-hint">No failed payments in this range.</p>
      </Card>
    );
  }
  return (
    <Card className="mt-3">
      <h3 className="text-[13px] font-semibold text-hint">People with a failed payment</h3>
      <p className="mt-1 text-2xl font-bold tracking-tight">{n(f.people)}</p>
      <Breakdown
        rows={[
          ["Paid anyway, later", f.recovered],
          ["Already paying before", f.alreadyPayers],
          ["Never paid (lost)", f.lost],
        ]}
      />

      {f.recovered > 0 && (
        <>
          <h3 className="mt-5 text-[13px] font-semibold text-hint">
            How fast the {n(f.recovered)} who paid anyway came back
            {f.recoveryMedianMinutes !== null && ` (median ${hours(f.recoveryMedianMinutes / 60)})`}
          </h3>
          <Breakdown
            rows={[
              ["Under 10 minutes", f.recovery.lt10m],
              ["10 to 60 minutes", f.recovery.lt1h],
              ["1 to 24 hours", f.recovery.lt1d],
              ["Later", f.recovery.later],
            ]}
          />
        </>
      )}

      {f.lost > 0 && (
        <>
          <h3 className="mt-5 text-[13px] font-semibold text-hint">The {n(f.lost)} lost: when they last tried</h3>
          <Breakdown
            rows={[
              ["Last 24 hours", f.lostRecency.d1],
              ["1 to 7 days ago", f.lostRecency.d7],
              ["Over 7 days ago", f.lostRecency.older],
            ]}
          />
          <p className="mt-2 text-[12px] text-hint">
            {f.lostAvgAttempts !== null && `${f.lostAvgAttempts} failed tries each on average. `}
            {n(f.lostBlocked)} blocked the bot, so {n(f.lost - f.lostBlocked)} can still get a message.
          </p>

          <h3 className="mt-5 text-[13px] font-semibold text-hint">Why their last try failed</h3>
          <Breakdown rows={f.lostReasons.map((r) => [r.reason, r.count] as [string, number])} />

          <h3 className="mt-5 text-[13px] font-semibold text-hint">Wallet they used</h3>
          <Breakdown rows={f.lostWallets.map((r) => [r.method, r.count] as [string, number])} />
        </>
      )}

      <WinbackCatchUp />
    </Card>
  );
}

/**
 * The failed-payment message (the worker sends it automatically a few minutes after a failure) for people
 * whose last try in the last 30 days failed: who would get it, the message one of them gets, then send.
 */
function WinbackCatchUp() {
  const preview = useWinbackPreview();
  const send = useSendWinback();
  const test = useTestWinback();
  const [confirm, setConfirm] = useState(false);
  const [sentTo, setSentTo] = useState<number | null>(null);
  const eligible = preview.data?.eligible ?? 0;

  return (
    <div className="mt-5 border-t border-separator-subtle pt-4">
      <h3 className="text-[13px] font-semibold text-hint">Message them now</h3>
      {sentTo !== null ? (
        <p className="mt-2 text-[13px]">Sending to {n(sentTo)} {sentTo === 1 ? "person" : "people"}. It shows in Bot promos as &ldquo;Failed payment message&rdquo;.</p>
      ) : preview.isPending ? (
        <p className="mt-2 text-[13px] text-hint">Checking who can get it…</p>
      ) : preview.isError ? (
        <ErrorText>{preview.error.message}</ErrorText>
      ) : (
        <>
          <p className="mt-2 text-[13px]">
            {eligible === 0
              ? "Nobody right now: people whose last try failed get it automatically a few minutes later (when it's on in Settings), at most once a week. What it looks like:"
              : `${n(eligible)} ${eligible === 1 ? "person" : "people"} whose last try in the last 30 days failed can get it, with a Try again button that opens the same plan or pack. The picture and wording depend on why it failed. One example:`}
          </p>
          {/* Like the bot message: the picture, then the text. */}
          <div className="mt-2 overflow-hidden rounded-xl border border-separator-subtle bg-pill">
            {preview.data?.exampleImage && (
              // eslint-disable-next-line @next/next/no-img-element -- the bot's own card, drawn by /og/msg
              <img src={preview.data.exampleImage} alt="The picture on the failed payment message" className="block aspect-[1200/630] w-full bg-surface" />
            )}
            {preview.data?.example && (
              <div
                className="whitespace-pre-line px-3.5 py-3 text-[13px] leading-snug"
                // Built by the API from fixed text (wallet and plan names escaped).
                dangerouslySetInnerHTML={{ __html: preview.data.example }}
              />
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Button variant="ghost" loading={test.isPending} onClick={() => test.mutate()}>
              Send me a test
            </Button>
            {test.data && <span className="text-[12px] text-hint">{test.data.sent ? "Sent to your chat." : "Couldn't send. Open the bot first."}</span>}
          </div>
          {test.error && <ErrorText>{test.error.message}</ErrorText>}
          {send.error && <ErrorText>{send.error.message}</ErrorText>}
          {eligible > 0 && <div className="mt-3 flex flex-col gap-2">
            {confirm ? (
              <>
                <Button
                  variant="accent"
                  loading={send.isPending}
                  onClick={() => send.mutate(undefined, { onSuccess: (r) => setSentTo(r.eligible) })}
                >
                  Yes, send to {n(eligible)} {eligible === 1 ? "person" : "people"}
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)} disabled={send.isPending}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="secondary" onClick={() => setConfirm(true)}>
                Send the message
              </Button>
            )}
          </div>}
        </>
      )}
    </div>
  );
}

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Africa/Addis_Ababa" });

/** People who opened at least one job page per rolling week: the measure of whether the alerts are useful. */
function WeeklyEngagedCard({ weeks }: { weeks: WeeklyEngaged[] }) {
  const latest = weeks[weeks.length - 1];
  return (
    <Section title="Weekly engaged people" note="Opened at least one job, rolling 7 days">
      {!latest ? (
        <Card>
          <p className="text-[13px] text-hint">Nothing recorded yet.</p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Last 7 days" value={n(latest.engaged)} sub={`${pct(latest.engaged, latest.reachable)} of ${n(latest.reachable)} reachable`} />
            <Stat label="Came back" value={n(latest.returning)} sub="Also engaged the week before" />
            <Stat label="From an alert" value={n(latest.fromAlerts)} sub={`${pct(latest.fromAlerts, latest.engaged)} opened a job they were sent`} />
          </div>
          <Card className="mt-3 p-0">
            <ul className="divide-y divide-separator-subtle">
              {[...weeks].reverse().map((w) => (
                <Row
                  key={w.from}
                  label={`${shortDate(w.from)} – ${shortDate(w.to)}`}
                  sub={`${n(w.returning)} came back · ${n(w.fromAlerts)} from an alert`}
                  value={`${n(w.engaged)} · ${pct(w.engaged, w.reachable)}`}
                />
              ))}
            </ul>
          </Card>
          <p className="mt-2 px-1 text-[12px] text-hint">
            Reachable: set up and not blocked at the end of the week. Alerts read only in the chat aren&rsquo;t counted, so the real number is higher.
          </p>
        </>
      )}
    </Section>
  );
}

function Row({ label, sub, value, wrap }: { label: string; sub?: string; value: string; wrap?: boolean }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className={cx("text-[14px] font-medium", wrap ? "break-words text-[13px] font-normal" : "truncate")}>{label}</p>
        {sub && <p className="truncate text-[12px] text-hint">{sub}</p>}
      </div>
      <p className="shrink-0 text-right text-[14px] font-semibold">{value}</p>
    </li>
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
