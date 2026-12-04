import { Injectable } from "@nestjs/common";
import { Prisma } from "@ethio/db";
import type { AdminAnalyticsDto, AnalyticsDay, AnalyticsRange } from "@ethio/shared";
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
      engagement: { jobViews, jobViewers, sourceClicks, sourceClickers, alerts, alertsToday, savedJobs },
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
      topJobs: top.map((t) => ({
        id: t.jobId,
        title: jobById.get(t.jobId)?.title ?? "Removed job",
        company: jobById.get(t.jobId)?.company ?? null,
        views: Number(t.views),
        clicks: Number(t.clicks),
      })),
    };
  }
}
