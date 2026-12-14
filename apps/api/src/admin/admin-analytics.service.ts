import { Injectable } from "@nestjs/common";
import { Prisma } from "@ethio/db";
import { applyRoute, JOIN_TO_PAY_BUCKETS, type AdminAnalyticsDto, type AnalyticsDay, type AnalyticsPayments, type AnalyticsRange, type FailedPaymentPeople, type JoinToPayBucket, type WeeklyEngaged } from "@ethio/shared";
import { PrismaService } from "../prisma/prisma.service";
import { eatDayStart } from "./admin-users.service";

const DAY = 24 * 3_600_000;
const PAID = ["pro", "career"];

/** The `days` Addis Ababa dates ending today, oldest first ("2026-12-04"). */
export function eatDays(now: Date, days: number): string[] {
  const today = eatDayStart(now).getTime() + 3 * 3_600_000; // midnight EAT, shown as a UTC date
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * DAY).toISOString().slice(0, 10));
}

type DayRow = { day: string; n: bigint | number | null };

/** Admin → Analytics: activity, CVs, revenue and the sign-up funnel over 7 / 30 / 90 days. */
@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Per Addis Ababa day: `value` over rows of `table` whose `col` is in [from, now). Identifiers are constants, never user input. */
  private perDay(table: string, col: string, from: Date, value = "COUNT(*)", extra = Prisma.empty): Promise<DayRow[]> {
    return this.prisma.$queryRaw<DayRow[]>(Prisma.sql`
      SELECT to_char(("${Prisma.raw(col)}" + interval '3 hours')::date, 'YYYY-MM-DD') AS day, ${Prisma.raw(value)} AS n
      FROM "${Prisma.raw(table)}"
      WHERE "${Prisma.raw(col)}" >= ${from} ${extra}
      GROUP BY 1`);
  }

  private async distinctUsers(from: Date, to?: Date): Promise<number> {
    const r = await this.prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT COUNT(DISTINCT "userId") AS n FROM "UserEvent"
      WHERE "createdAt" >= ${from} ${to ? Prisma.sql`AND "createdAt" < ${to}` : Prisma.empty}`);
    return Number(r[0]?.n ?? 0);
  }

  async analytics(days: AnalyticsRange): Promise<AdminAnalyticsDto> {
    const now = new Date();
    const today = eatDayStart(now);
    const yesterday = new Date(today.getTime() - DAY);
    const from = new Date(today.getTime() - (days - 1) * DAY);
    const d7 = new Date(now.getTime() - 7 * DAY);
    const d30 = new Date(now.getTime() - 30 * DAY);
    const p = this.prisma;

    const [
      firstEvent,
      activeToday,
      activeYesterdayEvents,
      active7,
      active30,
      total,
      newToday,
      newInRange,
      setUp,
      blocked,
      paused,
      paidActive,
      jobViews,
      jobViewers,
      sourceClicks,
      sourceClickers,
      alerts,
      alertsToday,
      savedJobs,
      cvTotal,
      cvToday,
      cvInRange,
      makers,
      makersInRange,
      byFlow,
      byCharge,
      revenue,
      payers,
    ] = await Promise.all([
      p.userEvent.findFirst({ orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      // lastSeenAt is refreshed on every Mini App sign-in and bot command, so it covers people from before event tracking.
      p.user.count({ where: { lastSeenAt: { gte: today } } }),
      this.distinctUsers(yesterday, today),
      p.user.count({ where: { lastSeenAt: { gte: d7 } } }),
      p.user.count({ where: { lastSeenAt: { gte: d30 } } }),
      p.user.count(),
      p.user.count({ where: { createdAt: { gte: today } } }),
      p.user.count({ where: { createdAt: { gte: from } } }),
      p.user.count({ where: { onboardedAt: { not: null } } }),
      p.user.count({ where: { botBlockedAt: { not: null } } }),
      p.user.count({ where: { alertsPaused: true } }),
      p.user.count({ where: { plan: { in: PAID }, OR: [{ planExpiresAt: null }, { planExpiresAt: { gt: now } }] } }),
      p.userEvent.count({ where: { kind: "job_view", createdAt: { gte: from } } }),
      p.userEvent.groupBy({ by: ["userId"], where: { kind: "job_view", createdAt: { gte: from } } }).then((g) => g.length),
      p.userEvent.count({ where: { kind: "source_click", createdAt: { gte: from } } }),
      p.userEvent.groupBy({ by: ["userId"], where: { kind: "source_click", createdAt: { gte: from } } }).then((g) => g.length),
      p.delivery.count({ where: { status: "sent", sentAt: { gte: from } } }),
      p.delivery.count({ where: { status: "sent", sentAt: { gte: today } } }),
      p.savedJob.count({ where: { createdAt: { gte: from } } }),
      p.cvDocument.count(),
      p.cvDocument.count({ where: { createdAt: { gte: today } } }),
      p.cvDocument.count({ where: { createdAt: { gte: from } } }),
      p.cvDocument.groupBy({ by: ["userId"] }).then((g) => g.length),
      p.cvDocument.groupBy({ by: ["userId"], where: { createdAt: { gte: from } } }).then((g) => g.length),
      p.cvDocument.groupBy({ by: ["flow"], where: { createdAt: { gte: from } }, _count: true }),
      p.cvDocument.groupBy({ by: ["charge"], where: { createdAt: { gte: from } }, _count: true }),
      p.payment.groupBy({ by: ["period"], where: { status: "paid", paidAt: { gte: from }, amount: { gt: 0 } }, _sum: { amount: true }, _count: true }),
      p.payment.groupBy({ by: ["userId"], where: { status: "paid", paidAt: { gte: from }, amount: { gt: 0 } } }).then((g) => g.length),
    ]);

    // Yesterday: recorded opens, but never fewer than people last seen yesterday (lastSeenAt alone misses returners).
    const seenYesterday = await p.user.count({ where: { lastSeenAt: { gte: yesterday, lt: today } } });

    const [sNew, sSetUp, sActive, sViews, sClicks, sAlerts, sCvs, sRevenue] = await Promise.all([
      this.perDay("User", "createdAt", from),
      this.perDay("User", "onboardedAt", from),
      this.perDay("UserEvent", "createdAt", from, `COUNT(DISTINCT "userId")`),
      this.perDay("UserEvent", "createdAt", from, "COUNT(*)", Prisma.sql`AND "kind" = 'job_view'`),
      this.perDay("UserEvent", "createdAt", from, "COUNT(*)", Prisma.sql`AND "kind" = 'source_click'`),
      this.perDay("Delivery", "sentAt", from, "COUNT(*)", Prisma.sql`AND "status" = 'sent'`),
      this.perDay("CvDocument", "createdAt", from),
      this.perDay("Payment", "paidAt", from, `SUM("amount")`, Prisma.sql`AND "status" = 'paid'`),
    ]);
    const map = (rows: DayRow[]) => new Map(rows.map((r) => [r.day, Number(r.n ?? 0)]));
    const m = { sNew: map(sNew), sSetUp: map(sSetUp), sActive: map(sActive), sViews: map(sViews), sClicks: map(sClicks), sAlerts: map(sAlerts), sCvs: map(sCvs), sRevenue: map(sRevenue) };
    const series: AnalyticsDay[] = eatDays(now, days).map((day) => ({
      day,
      newUsers: m.sNew.get(day) ?? 0,
      setUp: m.sSetUp.get(day) ?? 0,
      activeUsers: m.sActive.get(day) ?? 0,
      jobViews: m.sViews.get(day) ?? 0,
      sourceClicks: m.sClicks.get(day) ?? 0,
      alerts: m.sAlerts.get(day) ?? 0,
      cvs: m.sCvs.get(day) ?? 0,
      revenue: m.sRevenue.get(day) ?? 0,
    }));
    // Today's active count from lastSeenAt is the more complete one.
    const last = series[series.length - 1];
    if (last) last.activeUsers = Math.max(last.activeUsers, activeToday);

    // Funnel: people who joined in the range.
    const funnelRows = await p.$queryRaw<{ joined: bigint; set_up: bigint; viewed: bigint; clicked: bigint; made_cv: bigint; paid: bigint }[]>(Prisma.sql`
      SELECT
        COUNT(*) AS joined,
        COUNT(*) FILTER (WHERE u."onboardedAt" IS NOT NULL) AS set_up,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "UserEvent" e WHERE e."userId" = u.id AND e.kind = 'job_view')) AS viewed,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "UserEvent" e WHERE e."userId" = u.id AND e.kind = 'source_click')) AS clicked,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CvDocument" c WHERE c."userId" = u.id)) AS made_cv,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "Payment" pm WHERE pm."userId" = u.id AND pm.status = 'paid' AND pm.amount > 0)) AS paid
      FROM "User" u WHERE u."createdAt" >= ${from}`);
    const f = funnelRows[0];

    // Top jobs by views in the range, with their source clicks.
    const top = await p.$queryRaw<{ jobId: string; views: bigint; clicks: bigint }[]>(Prisma.sql`
      SELECT "jobId", COUNT(*) FILTER (WHERE kind = 'job_view') AS views, COUNT(*) FILTER (WHERE kind = 'source_click') AS clicks
      FROM "UserEvent" WHERE "jobId" IS NOT NULL AND "createdAt" >= ${from}
      GROUP BY "jobId" ORDER BY views DESC, clicks DESC LIMIT 10`);
    const jobs = top.length ? await p.job.findMany({ where: { id: { in: top.map((t) => t.jobId) } }, select: { id: true, title: true, company: true } }) : [];
    const jobById = new Map(jobs.map((j) => [j.id, j]));

    const flow = (k: string) => byFlow.find((x) => x.flow === k)?._count ?? 0;
    const packs = revenue.filter((r) => r.period === "one_time").reduce((a, r) => a + (r._sum.amount ?? 0), 0);
    const revenueTotal = revenue.reduce((a, r) => a + (r._sum.amount ?? 0), 0);

    return {
      days,
      trackingSince: firstEvent?.createdAt.toISOString() ?? null,
      active: { today: activeToday, yesterday: Math.max(activeYesterdayEvents, seenYesterday), d7: active7, d30: active30 },
      users: { total, newToday, newInRange, setUp, blocked, paused, paidActive },
      engagement: {
        jobViews,
        jobViewers,
        sourceClicks,
        sourceClickers,
        applyClicks: await p.userEvent.count({ where: { kind: "apply_click", createdAt: { gte: from } } }),
        alerts,
        alertsToday,
        savedJobs,
      },
      applyRoutes: await this.applyRoutes(from),
      cvs: {
        total: cvTotal,
        today: cvToday,
        inRange: cvInRange,
        makers,
        makersInRange,
        byFlow: { create: flow("create"), improve: flow("improve"), tailor: flow("tailor") },
        byCharge: Object.fromEntries(byCharge.map((x) => [x.charge, x._count])),
      },
      revenue: {
        inRange: revenueTotal,
        plans: revenueTotal - packs,
        packs,
        payments: revenue.reduce((a, r) => a + r._count, 0),
        payers,
      },
      funnel: {
        joined: Number(f?.joined ?? 0),
        setUp: Number(f?.set_up ?? 0),
        viewedJob: Number(f?.viewed ?? 0),
        clickedSource: Number(f?.clicked ?? 0),
        madeCv: Number(f?.made_cv ?? 0),
        paid: Number(f?.paid ?? 0),
      },
      series,
      payments: await this.payments(from),
      weeklyEngaged: await this.weeklyEngaged(now, firstEvent?.createdAt ?? null),
      topJobs: top.map((t) => ({
        id: t.jobId,
        title: jobById.get(t.jobId)?.title ?? "Removed job",
        company: jobById.get(t.jobId)?.company ?? null,
        views: Number(t.views),
        clicks: Number(t.clicks),
      })),
    };
  }

  /**
   * Weekly engaged people: rolling 7-day windows ending now, newest last, only those that end after tracking began.
   * Engaged = opened a job page (job_view); alerts read only in the chat leave no trace, so this is a floor.
   */
  private async weeklyEngaged(now: Date, trackingSince: Date | null): Promise<WeeklyEngaged[]> {
    if (!trackingSince) return [];
    const rows = await this.prisma.$queryRaw<{ ws: Date; we: Date; engaged: bigint; reachable: bigint; returning: bigint; from_alerts: bigint }[]>(Prisma.sql`
      WITH w AS (
        SELECT ${now}::timestamptz - (g + 1) * interval '7 days' AS ws, ${now}::timestamptz - g * interval '7 days' AS we
        FROM generate_series(0, 7) g
      ),
      v AS (SELECT DISTINCT "userId", "jobId", "createdAt" FROM "UserEvent" WHERE kind = 'job_view')
      SELECT w.ws, w.we,
        (SELECT COUNT(DISTINCT v."userId") FROM v WHERE v."createdAt" >= w.ws AND v."createdAt" < w.we) AS engaged,
        (SELECT COUNT(*) FROM "User" u WHERE u."onboardedAt" < w.we AND (u."botBlockedAt" IS NULL OR u."botBlockedAt" >= w.we)) AS reachable,
        (SELECT COUNT(DISTINCT v."userId") FROM v WHERE v."createdAt" >= w.ws AND v."createdAt" < w.we
           AND EXISTS (SELECT 1 FROM v p WHERE p."userId" = v."userId" AND p."createdAt" >= w.ws - interval '7 days' AND p."createdAt" < w.ws)) AS returning,
        (SELECT COUNT(DISTINCT v."userId") FROM v WHERE v."createdAt" >= w.ws AND v."createdAt" < w.we
           AND EXISTS (SELECT 1 FROM "Delivery" d WHERE d."userId" = v."userId" AND d."jobId" = v."jobId" AND d.status = 'sent'
                       AND d."sentAt" <= v."createdAt" AND d."sentAt" > v."createdAt" - interval '24 hours')) AS from_alerts
      FROM w WHERE w.we > ${trackingSince} ORDER BY w.ws`);
    return rows.map((r) => ({
      from: r.ws.toISOString(),
      to: r.we.toISOString(),
      engaged: Number(r.engaged),
      reachable: Number(r.reachable),
      returning: Number(r.returning),
      fromAlerts: Number(r.from_alerts),
    }));
  }

  /** New jobs (first seen since `from`, not hidden) by the job page's main button (`applyRoute`). */
  private async applyRoutes(from: Date): Promise<AdminAnalyticsDto["applyRoutes"]> {
    const jobs = await this.prisma.job.findMany({
      where: { firstSeenAt: { gte: from }, status: { in: ["active", "expired"] } },
      select: { applyMethod: true, applyUrl: true, applyEmail: true, applyTelegram: true, applyPhone: true, sourceUrl: true },
    });
    const out = { link: 0, email: 0, phone: 0, source: 0 };
    for (const j of jobs) out[applyRoute(j).kind]++;
    return out;
  }

  /** Payments block: real checkouts started since `from` (admin grants never count). Read-only raw SQL. */
  private async payments(from: Date): Promise<AnalyticsPayments> {
    type Num = bigint | number | Prisma.Decimal | null;
    const num = (v: Num) => Number(v ?? 0);
    const p = this.prisma;
    const real = Prisma.sql`provider <> 'admin' AND "createdAt" >= ${from}`;

    const [statuses, sources, gaps, median, products, methods, failures, promos] = await Promise.all([
      p.$queryRaw<{ status: string; n: Num }[]>(Prisma.sql`SELECT status, COUNT(*) AS n FROM "Payment" WHERE ${real} GROUP BY 1`),
      p.$queryRaw<{ source: string; views: Num; viewers: Num; checkouts: Num; paid: Num; payers: Num; revenue: Num }[]>(Prisma.sql`
        WITH v AS (
          SELECT 'paywall:' || ref AS source, COUNT(*) AS views, COUNT(DISTINCT "userId") AS viewers
          FROM "UserEvent" WHERE kind = 'paywall_view' AND ref IS NOT NULL AND "createdAt" >= ${from} GROUP BY 1
        ), c AS (
          SELECT COALESCE(source, 'untracked') AS source, COUNT(*) AS checkouts,
                 COUNT(*) FILTER (WHERE status = 'paid') AS paid,
                 COUNT(DISTINCT "userId") FILTER (WHERE status = 'paid') AS payers,
                 COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0) AS revenue
          FROM "Payment" WHERE ${real} GROUP BY 1
        )
        SELECT COALESCE(v.source, c.source) AS source, COALESCE(v.views, 0) AS views, COALESCE(v.viewers, 0) AS viewers,
               COALESCE(c.checkouts, 0) AS checkouts, COALESCE(c.paid, 0) AS paid, COALESCE(c.payers, 0) AS payers, COALESCE(c.revenue, 0) AS revenue
        FROM v FULL JOIN c ON c.source = v.source
        ORDER BY revenue DESC, paid DESC, checkouts DESC, views DESC`),
      p.$queryRaw<{ bucket: string; n: Num }[]>(Prisma.sql`
        WITH f AS (
          SELECT "userId", MIN("paidAt") AS t FROM "Payment" WHERE status = 'paid' AND provider <> 'admin' AND amount > 0 GROUP BY 1
        ), g AS (SELECT f.t - u."createdAt" AS gap FROM f JOIN "User" u ON u.id = f."userId" WHERE f.t >= ${from})
        SELECT CASE WHEN gap < interval '10 minutes' THEN 'lt10m' WHEN gap < interval '1 hour' THEN 'lt1h'
                    WHEN gap < interval '1 day' THEN 'lt1d' WHEN gap < interval '3 days' THEN 'lt3d'
                    WHEN gap < interval '7 days' THEN 'lt7d' WHEN gap < interval '30 days' THEN 'lt30d' ELSE 'gte30d' END AS bucket,
               COUNT(*) AS n
        FROM g GROUP BY 1`),
      p.$queryRaw<{ h: number | null }[]>(Prisma.sql`
        WITH f AS (
          SELECT "userId", MIN("paidAt") AS t FROM "Payment" WHERE status = 'paid' AND provider <> 'admin' AND amount > 0 GROUP BY 1
        )
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM f.t - u."createdAt")) / 3600 AS h
        FROM f JOIN "User" u ON u.id = f."userId" WHERE f.t >= ${from}`),
      p.$queryRaw<{ plan: string; period: string; checkouts: Num; paid: Num; revenue: Num }[]>(Prisma.sql`
        SELECT plan, period, COUNT(*) AS checkouts, COUNT(*) FILTER (WHERE status = 'paid') AS paid,
               COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0) AS revenue
        FROM "Payment" WHERE ${real} GROUP BY 1, 2 ORDER BY revenue DESC, checkouts DESC`),
      p.$queryRaw<{ method: string; checkouts: Num; paid: Num }[]>(Prisma.sql`
        SELECT COALESCE("paymentVia", 'unknown') AS method, COUNT(*) AS checkouts, COUNT(*) FILTER (WHERE status = 'paid') AS paid
        FROM "Payment" WHERE ${real} GROUP BY 1 ORDER BY 2 DESC`),
      p.$queryRaw<{ reason: string; n: Num }[]>(Prisma.sql`
        SELECT LEFT(COALESCE(error, status), 120) AS reason, COUNT(*) AS n
        FROM "Payment" WHERE ${real} AND status IN ('failed', 'cancelled') GROUP BY 1 ORDER BY 2 DESC LIMIT 6`),
      p.$queryRaw<{ kind: string; sent: Num; paid24h: Num }[]>(Prisma.sql`
        SELECT m.kind, COUNT(*) AS sent,
               COUNT(DISTINCT m."userId") FILTER (WHERE EXISTS (
                 SELECT 1 FROM "Payment" pm WHERE pm."userId" = m."userId" AND pm.status = 'paid' AND pm.provider <> 'admin'
                   AND pm."createdAt" >= m."sentAt" AND pm."createdAt" < m."sentAt" + interval '24 hours')) AS paid24h
        FROM "PromoLog" m WHERE m.kind <> 'none' AND m."sentAt" >= ${from} GROUP BY 1 ORDER BY 2 DESC`),
    ]);

    const byStatus = (s: string) => num(statuses.find((r) => r.status === s)?.n ?? 0);
    const buckets = Object.fromEntries(JOIN_TO_PAY_BUCKETS.map((b) => [b, num(gaps.find((g) => g.bucket === b)?.n ?? 0)])) as Record<JoinToPayBucket, number>;
    const h = median[0]?.h;
    return {
      checkouts: statuses.reduce((a, r) => a + num(r.n), 0),
      paid: byStatus("paid"),
      failed: byStatus("failed") + byStatus("cancelled"),
      pending: byStatus("pending"),
      bySource: sources.map((s) => ({
        source: s.source,
        views: num(s.views),
        viewers: num(s.viewers),
        checkouts: num(s.checkouts),
        paid: num(s.paid),
        payers: num(s.payers),
        revenue: num(s.revenue),
      })),
      joinToPay: { buckets, payers: Object.values(buckets).reduce((a, b) => a + b, 0), medianHours: h === null || h === undefined ? null : Math.round(Number(h) * 10) / 10 },
      products: products.map((r) => ({ plan: r.plan, period: r.period, checkouts: num(r.checkouts), paid: num(r.paid), revenue: num(r.revenue) })),
      methods: methods.map((r) => ({ method: r.method, checkouts: num(r.checkouts), paid: num(r.paid) })),
      failures: failures.map((r) => ({ reason: r.reason, count: num(r.n) })),
      promos: promos.map((r) => ({ kind: r.kind, sent: num(r.sent), paid24h: num(r.paid24h) })),
      failedPeople: await this.failedPeople(from),
    };
  }

  /** Who had a failed or cancelled checkout since `from`, and what became of them (see FailedPaymentPeople). */
  private async failedPeople(from: Date): Promise<FailedPaymentPeople> {
    type Num = bigint | number | Prisma.Decimal | null;
    const num = (v: Num) => Number(v ?? 0);
    const now = new Date();
    // One row per person: first and last failure in the range, failures, paid before / first paid after, blocked.
    const people = Prisma.sql`
      WITH f AS (
        SELECT "userId", MIN("createdAt") AS first_fail, MAX("createdAt") AS last_fail, COUNT(*) AS fails
        FROM "Payment" WHERE provider <> 'admin' AND status IN ('failed', 'cancelled') AND "createdAt" >= ${from} GROUP BY 1
      ), c AS (
        SELECT f.*, u."botBlockedAt" IS NOT NULL AS blocked,
          EXISTS (SELECT 1 FROM "Payment" p WHERE p."userId" = f."userId" AND p.status = 'paid' AND p.provider <> 'admin' AND p.amount > 0
                    AND p."paidAt" < f.first_fail) AS paid_before,
          (SELECT MIN(p."paidAt") FROM "Payment" p WHERE p."userId" = f."userId" AND p.status = 'paid' AND p.provider <> 'admin' AND p.amount > 0
                    AND p."paidAt" >= f.first_fail) AS paid_after
        FROM f JOIN "User" u ON u.id = f."userId"
      )`;
    const [summary, lostLast] = await Promise.all([
      this.prisma.$queryRaw<
        {
          people: Num; already: Num; recovered: Num; lost: Num;
          r10m: Num; r1h: Num; r1d: Num; rlater: Num; rmedian: number | null;
          l1d: Num; l7d: Num; lolder: Num; lblocked: Num; lattempts: Num;
        }[]
      >(Prisma.sql`${people}
        SELECT COUNT(*) AS people,
          COUNT(*) FILTER (WHERE paid_before) AS already,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NOT NULL) AS recovered,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NULL) AS lost,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after - first_fail < interval '10 minutes') AS r10m,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after - first_fail >= interval '10 minutes' AND paid_after - first_fail < interval '1 hour') AS r1h,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after - first_fail >= interval '1 hour' AND paid_after - first_fail < interval '1 day') AS r1d,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after - first_fail >= interval '1 day') AS rlater,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM paid_after - first_fail) / 60) FILTER (WHERE NOT paid_before AND paid_after IS NOT NULL) AS rmedian,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NULL AND last_fail >= ${new Date(now.getTime() - DAY)}) AS l1d,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NULL AND last_fail < ${new Date(now.getTime() - DAY)} AND last_fail >= ${new Date(now.getTime() - 7 * DAY)}) AS l7d,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NULL AND last_fail < ${new Date(now.getTime() - 7 * DAY)}) AS lolder,
          COUNT(*) FILTER (WHERE NOT paid_before AND paid_after IS NULL AND blocked) AS lblocked,
          SUM(fails) FILTER (WHERE NOT paid_before AND paid_after IS NULL) AS lattempts
        FROM c`),
      // Lost people's LAST failed checkout: why, and which wallet.
      this.prisma.$queryRaw<{ reason: string; via: string }[]>(Prisma.sql`${people}
        SELECT DISTINCT ON (p."userId") LEFT(COALESCE(p.error, p.status), 120) AS reason, COALESCE(p."paymentVia", 'unknown') AS via
        FROM "Payment" p JOIN c ON c."userId" = p."userId" AND NOT c.paid_before AND c.paid_after IS NULL
        WHERE p.provider <> 'admin' AND p.status IN ('failed', 'cancelled')
        ORDER BY p."userId", p."createdAt" DESC`),
    ]);
    const s = summary[0];
    const lost = num(s?.lost ?? 0);
    const tally = (xs: string[]) =>
      [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
    return {
      people: num(s?.people ?? 0),
      alreadyPayers: num(s?.already ?? 0),
      recovered: num(s?.recovered ?? 0),
      lost,
      recovery: { lt10m: num(s?.r10m ?? 0), lt1h: num(s?.r1h ?? 0), lt1d: num(s?.r1d ?? 0), later: num(s?.rlater ?? 0) },
      recoveryMedianMinutes: s?.rmedian === null || s?.rmedian === undefined ? null : Math.round(Number(s.rmedian)),
      lostRecency: { d1: num(s?.l1d ?? 0), d7: num(s?.l7d ?? 0), older: num(s?.lolder ?? 0) },
      lostBlocked: num(s?.lblocked ?? 0),
      lostAvgAttempts: lost ? Math.round((num(s?.lattempts ?? 0) / lost) * 10) / 10 : null,
      lostReasons: tally(lostLast.map((r) => r.reason)).slice(0, 6).map(([reason, count]) => ({ reason, count })),
      lostWallets: tally(lostLast.map((r) => r.via)).map(([method, count]) => ({ method, count })),
    };
  }
}
