import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma, type Payment, type User } from "@ethio/db";
import {
  creatorCut,
  creatorLink,
  earnsCommission,
  type AdminCreatorDetail,
  type AdminCreatorRow,
  type CreatorCreate,
  type CreatorDayStat,
  type CreatorPatch,
  type CreatorPayoutRequest,
  type CreatorStatus,
  type CreatorTotals,
  type MyCreatorDto,
} from "@ethio/shared";
import { ENV, type Env } from "../config/config.module";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { addisDay, lastDays } from "./creators.rules";

/** Days shown in the charts. */
const CHART_DAYS = 30;

const EMPTY_TOTALS: CreatorTotals = { joined: 0, setUp: 0, paying: 0, payingNow: 0, revenueEtb: 0, earnedEtb: 0, paidOutEtb: 0, owedEtb: 0 };

/**
 * Creator links: who joined through them, who pays, what the creator earned and what we owe.
 * Attribution itself happens when the account is created (UsersService.upsertFromTelegram);
 * earnings are written by BillingService in the same transaction that marks a payment paid.
 */
@Injectable()
export class CreatorsService {
  private readonly logger = new Logger(CreatorsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /* ---------- Earnings (called by billing inside its transaction) ---------- */

  /**
   * Records the creator's cut of a just-paid payment, if the payer joined through a creator link
   * and is still within the earning window. Idempotent (one row per payment).
   */
  async recordEarning(tx: Prisma.TransactionClient, payment: Payment, paidAt: Date): Promise<void> {
    if (payment.amount <= 0 || payment.provider === "admin") return;
    const payer = await tx.user.findUnique({
      where: { id: payment.userId },
      select: { createdAt: true, creator: { select: { id: true, shareBps: true, userId: true } } },
    });
    const creator = payer?.creator;
    if (!payer || !creator || creator.userId === payment.userId) return;
    const { earnMonths } = (await this.settings.get()).creators;
    if (!earnsCommission(payer.createdAt, paidAt, earnMonths)) return;
    await tx.creatorEarning.upsert({
      where: { paymentId: payment.id },
      create: {
        creatorId: creator.id,
        paymentId: payment.id,
        userId: payment.userId,
        grossEtb: payment.amount,
        shareBps: creator.shareBps,
        amountEtb: creatorCut(payment.amount, creator.shareBps),
        createdAt: paidAt,
      },
      update: {},
    });
    this.logger.log(`payment ${payment.id}: creator ${creator.id} earns ${creatorCut(payment.amount, creator.shareBps)} ETB`);
  }

  /* ---------- Creator's own view (Profile) ---------- */


  async mine(user: User): Promise<MyCreatorDto> {
    const c = await this.prisma.creator.findUnique({ where: { userId: user.id } });
    if (!c) throw new NotFoundException("You don't have a creator link");
    const [totals, days, payouts, settings] = await Promise.all([
      this.totals([c.id]).then((m) => m.get(c.id) ?? EMPTY_TOTALS),
      this.days(c.id),
      this.prisma.creatorPayout.findMany({ where: { creatorId: c.id }, orderBy: { paidAt: "desc" }, take: 50 }),
      this.settings.get(),
    ]);
    return {
      name: c.name,
      code: c.code,
      link: this.link(c.code),
      shareBps: c.shareBps,
      status: c.status as CreatorStatus,
      earnMonths: settings.creators.earnMonths,
      totals,
      days,
      payouts: payouts.map((p) => ({ id: p.id, amountEtb: p.amountEtb, method: p.method, reference: p.reference, note: p.note, paidAt: p.paidAt.toISOString() })),
    };
  }

  /* ---------- Admin ---------- */

  async list(): Promise<AdminCreatorRow[]> {
    const creators = await this.prisma.creator.findMany({ orderBy: { createdAt: "desc" }, include: { user: true } });
    const totals = await this.totals(creators.map((c) => c.id));
    return creators.map((c) => this.toRow(c, totals.get(c.id) ?? EMPTY_TOTALS));
  }

  async detail(id: string): Promise<AdminCreatorDetail> {
    const c = await this.prisma.creator.findUnique({ where: { id }, include: { user: true } });
    if (!c) throw new NotFoundException("Creator not found");
    const [totals, days, payouts, settings] = await Promise.all([
      this.totals([c.id]).then((m) => m.get(c.id) ?? EMPTY_TOTALS),
      this.days(c.id),
      this.prisma.creatorPayout.findMany({ where: { creatorId: c.id }, orderBy: { paidAt: "desc" }, take: 100 }),
      this.settings.get(),
    ]);
    const admins = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(payouts.map((p) => p.paidById))] } },
      select: { id: true, firstName: true, username: true },
    });
    const adminName = new Map(admins.map((a) => [a.id, a.firstName ?? (a.username ? `@${a.username}` : null)]));
    return {
      ...this.toRow(c, totals),
      note: c.note,
      earnMonths: settings.creators.earnMonths,
      days,
      payouts: payouts.map((p) => ({
        id: p.id,
        amountEtb: p.amountEtb,
        method: p.method,
        reference: p.reference,
        note: p.note,
        paidAt: p.paidAt.toISOString(),
        paidBy: adminName.get(p.paidById) ?? null,
      })),
    };
  }

  async create(body: CreatorCreate, admin: User): Promise<AdminCreatorDetail> {
    const userId = body.account ? await this.findAccount(body.account) : null;
    try {
      const c = await this.prisma.creator.create({
        data: { name: body.name, code: body.code, shareBps: body.shareBps, userId, note: body.note || null },
      });
      this.logger.log(`creator ${c.id} (${c.code}, ${c.shareBps} bps) created by admin ${admin.id}`);
      return this.detail(c.id);
    } catch (err) {
      throw this.conflict(err);
    }
  }

  async update(id: string, body: CreatorPatch, admin: User): Promise<AdminCreatorDetail> {
    const existing = await this.prisma.creator.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Creator not found");
    const data: Prisma.CreatorUncheckedUpdateInput = {};
    if (body.name !== undefined) data.name = body.name;
    if (body.shareBps !== undefined) data.shareBps = body.shareBps;
    if (body.status !== undefined) data.status = body.status;
    if (body.note !== undefined) data.note = body.note || null;
    if (body.account !== undefined) data.userId = body.account ? await this.findAccount(body.account) : null;
    try {
      await this.prisma.creator.update({ where: { id }, data });
    } catch (err) {
      throw this.conflict(err);
    }
    // Who changed what, for the record (the share especially: it decides what we owe).
    this.logger.log(`creator ${id} updated by admin ${admin.id}: ${JSON.stringify(body)} (was ${existing.shareBps} bps, ${existing.status})`);
    return this.detail(id);
  }

  /** Records money sent to a creator. Refused if it's more than we owe (typo guard). */
  async addPayout(id: string, body: CreatorPayoutRequest, admin: User): Promise<AdminCreatorDetail> {
    await this.prisma.$transaction(
      async (tx) => {
        const c = await tx.creator.findUnique({ where: { id }, select: { id: true } });
        if (!c) throw new NotFoundException("Creator not found");
        const [earned, paid] = await Promise.all([
          tx.creatorEarning.aggregate({ where: { creatorId: id }, _sum: { amountEtb: true } }),
          tx.creatorPayout.aggregate({ where: { creatorId: id }, _sum: { amountEtb: true } }),
        ]);
        const owed = (earned._sum.amountEtb ?? 0) - (paid._sum.amountEtb ?? 0);
        if (body.amountEtb > owed) throw new BadRequestException(`That's more than we owe (${owed} Br)`);
        await tx.creatorPayout.create({
          data: { creatorId: id, amountEtb: body.amountEtb, method: body.method || null, reference: body.reference || null, note: body.note || null, paidById: admin.id },
        });
      },
      // Two admins recording at once can't both pay out the same balance.
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    this.logger.log(`creator ${id}: payout ${body.amountEtb} ETB recorded by admin ${admin.id}`);
    return this.detail(id);
  }

  /* ---------- Stats ---------- */

  /** All-time totals per creator, in a fixed number of grouped queries. */
  async totals(ids: string[]): Promise<Map<string, CreatorTotals>> {
    const out = new Map<string, CreatorTotals>(ids.map((id) => [id, { ...EMPTY_TOTALS }]));
    if (!ids.length) return out;
    const now = new Date();
    const referred = { creatorId: { in: ids } };
    const paid = { status: "paid", amount: { gt: 0 } };
    const [joined, setUp, paying, payingNow, earned, paidOut] = await Promise.all([
      this.prisma.user.groupBy({ by: ["creatorId"], where: referred, _count: { _all: true } }),
      this.prisma.user.groupBy({ by: ["creatorId"], where: { ...referred, onboardedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.user.groupBy({ by: ["creatorId"], where: { ...referred, payments: { some: paid } }, _count: { _all: true } }),
      this.prisma.user.groupBy({ by: ["creatorId"], where: { ...referred, payments: { some: { ...paid, periodEnd: { gt: now } } } }, _count: { _all: true } }),
      this.prisma.creatorEarning.groupBy({ by: ["creatorId"], where: { creatorId: { in: ids } }, _sum: { grossEtb: true, amountEtb: true } }),
      this.prisma.creatorPayout.groupBy({ by: ["creatorId"], where: { creatorId: { in: ids } }, _sum: { amountEtb: true } }),
    ]);
    const set = (id: string | null, patch: Partial<CreatorTotals>) => {
      const t = id ? out.get(id) : undefined;
      if (t) Object.assign(t, patch);
    };
    for (const r of joined) set(r.creatorId, { joined: r._count._all });
    for (const r of setUp) set(r.creatorId, { setUp: r._count._all });
    for (const r of paying) set(r.creatorId, { paying: r._count._all });
    for (const r of payingNow) set(r.creatorId, { payingNow: r._count._all });
    for (const r of earned) set(r.creatorId, { revenueEtb: r._sum.grossEtb ?? 0, earnedEtb: r._sum.amountEtb ?? 0 });
    for (const r of paidOut) set(r.creatorId, { paidOutEtb: r._sum.amountEtb ?? 0 });
    for (const t of out.values()) t.owedEtb = t.earnedEtb - t.paidOutEtb;
    return out;
  }

  /** Joins, payments and earnings per Addis Ababa day over the last CHART_DAYS days. */
  private async days(creatorId: string): Promise<CreatorDayStat[]> {
    const now = new Date();
    const days = lastDays(now, CHART_DAYS);
    const since = new Date(`${days[0]}T00:00:00+03:00`);
    const [users, earnings] = await Promise.all([
      this.prisma.user.findMany({ where: { creatorId, createdAt: { gte: since } }, select: { createdAt: true } }),
      this.prisma.creatorEarning.findMany({ where: { creatorId, createdAt: { gte: since } }, select: { createdAt: true, amountEtb: true } }),
    ]);
    const byDay = new Map(days.map((date) => [date, { date, joined: 0, payments: 0, earnedEtb: 0 }]));
    for (const u of users) {
      const d = byDay.get(addisDay(u.createdAt));
      if (d) d.joined++;
    }
    for (const e of earnings) {
      const d = byDay.get(addisDay(e.createdAt));
      if (d) {
        d.payments++;
        d.earnedEtb += e.amountEtb;
      }
    }
    return [...byDay.values()];
  }

  /* ---------- Helpers ---------- */

  private link(code: string) {
    return creatorLink(this.env.TELEGRAM_BOT_USERNAME, code);
  }

  private toRow(
    c: { id: string; name: string; code: string; shareBps: number; status: string; createdAt: Date; user: Pick<User, "id" | "firstName" | "lastName" | "username"> | null },
    totals: CreatorTotals,
  ): AdminCreatorRow {
    return {
      id: c.id,
      name: c.name,
      code: c.code,
      link: this.link(c.code),
      shareBps: c.shareBps,
      status: c.status as CreatorStatus,
      account: c.user
        ? { id: c.user.id, name: [c.user.firstName, c.user.lastName].filter(Boolean).join(" ") || "No name", username: c.user.username }
        : null,
      createdAt: c.createdAt.toISOString(),
      totals,
    };
  }

  /** A Gursha Jobs user by @username or Telegram id. They must have opened the bot. */
  private async findAccount(account: string): Promise<string> {
    const value = account.trim().replace(/^@/, "");
    const user = /^\d{4,15}$/.test(value)
      ? await this.prisma.user.findUnique({ where: { telegramId: BigInt(value) }, select: { id: true } })
      : await this.prisma.user.findFirst({ where: { username: { equals: value, mode: "insensitive" } }, select: { id: true } });
    if (!user) throw new BadRequestException("No Gursha Jobs user with that username or id. They need to open the bot first.");
    return user.id;
  }

  private conflict(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = String(err.meta?.target ?? "");
      return new ConflictException(target.includes("userId") ? "That account already has a creator link" : "That code is taken");
    }
    return err;
  }
}
