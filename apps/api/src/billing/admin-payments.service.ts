import { Injectable } from "@nestjs/common";
import { type Payment, Prisma } from "@ethio/db";
import {
  CV_PACK_CONTENTS,
  CV_PACKS,
  payFailReason,
  purchaseLabel,
  walletName,
  type AdminPaymentRange,
  type AdminPaymentRow,
  type AdminPaymentsPage,
  type AdminPaymentStatusFilter,
  type CvPackId,
} from "@ethio/shared";
import { decodeCursor, encodeCursor } from "../jobs/jobs.mapper";
import { PrismaService } from "../prisma/prisma.service";

const DAY = 24 * 3_600_000;
const EAT = 3 * 3_600_000;
const PAGE = 30;
const FAILED = ["failed", "cancelled"];

/** Start of the range; "today" = since midnight in Addis Ababa. */
export function rangeStart(range: AdminPaymentRange, now: Date): Date | null {
  if (range === "all") return null;
  if (range === "today") return new Date(Math.floor((now.getTime() + EAT) / DAY) * DAY - EAT);
  return new Date(now.getTime() - (range === "7d" ? 7 : 30) * DAY);
}

/** Real checkouts only (no admin grants). Paid ones count on the day the money came, the rest on the day they started. */
export function paymentsWhere(status: AdminPaymentStatusFilter, from: Date | null): Prisma.PaymentWhereInput {
  const paid: Prisma.PaymentWhereInput = { status: "paid", ...(from ? { paidAt: { gte: from } } : {}) };
  const other = (s: string[]): Prisma.PaymentWhereInput => ({ status: { in: s }, ...(from ? { createdAt: { gte: from } } : {}) });
  const real: Prisma.PaymentWhereInput = { provider: { not: "admin" }, amount: { gt: 0 } };
  if (status === "paid") return { ...real, ...paid };
  if (status === "failed") return { ...real, ...other(FAILED) };
  if (status === "pending") return { ...real, ...other(["pending"]) };
  return { ...real, OR: [paid, other([...FAILED, "pending"])] };
}

/** What they were buying, in a few words. */
export function itemLabel(plan: string, period: string): string {
  if ((CV_PACKS as readonly string[]).includes(plan)) return `${CV_PACK_CONTENTS[plan as CvPackId].name} CV pack`;
  if (plan === "cv_new") return "1 new CV";
  if (plan === "cv_tailor") return "1 tailored CV";
  return purchaseLabel(plan, period);
}

const REASONS = {
  cancelled: "Cancelled on the phone",
  pin: "Wrong PIN",
  expired: "Not approved in time",
  money: "Not enough money",
  phone: "Wrong phone number",
} as const;

export function failLabel(status: string, error: string | null): string {
  if (error === "abandoned") return "Left without paying";
  if (error === "amount_mismatch") return "Wrong amount paid";
  const reason = payFailReason(error);
  if (reason !== "other") return REASONS[reason];
  return status === "cancelled" ? REASONS.cancelled : (error?.slice(0, 120) ?? "Unknown reason");
}

export function methodLabel(via: string | null): string | null {
  if (!via) return null;
  const name = walletName(via);
  return name === "your wallet" ? (via.startsWith("hosted") ? "Chapa's page" : via) : name;
}

type Row = Payment & { user: { firstName: string | null; lastName: string | null; username: string | null } };

export function paymentRow(p: Row, lastPaidAt: Date | null): AdminPaymentRow {
  const failed = FAILED.includes(p.status);
  return {
    id: p.id,
    userId: p.userId,
    name: [p.user.firstName, p.user.lastName].filter(Boolean).join(" ") || "No name",
    username: p.user.username,
    status: failed ? "failed" : p.status === "paid" ? "paid" : "pending",
    amount: p.amount,
    item: itemLabel(p.plan, p.period),
    method: methodLabel(p.paymentVia),
    reason: failed ? failLabel(p.status, p.error) : null,
    paidLater: failed && lastPaidAt !== null && lastPaidAt > p.createdAt,
    at: (p.paidAt ?? p.createdAt).toISOString(),
  };
}

/** Admin → Payments: who paid, whose payment failed and why. */
@Injectable()
export class AdminPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: { status: AdminPaymentStatusFilter; range: AdminPaymentRange; cursor?: string }): Promise<AdminPaymentsPage> {
    const from = rangeStart(q.range, new Date());
    const c = decodeCursor(q.cursor);
    const [rows, paid, failed, failedPeople, pending] = await Promise.all([
      this.prisma.payment.findMany({
        where: { AND: [paymentsWhere(q.status, from), ...(c ? [{ OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] }] : [])] },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: PAGE + 1,
        include: { user: { select: { firstName: true, lastName: true, username: true } } },
      }),
      this.prisma.payment.aggregate({ where: paymentsWhere("paid", from), _count: true, _sum: { amount: true } }),
      this.prisma.payment.count({ where: paymentsWhere("failed", from) }),
      this.prisma.payment.findMany({ where: paymentsWhere("failed", from), distinct: ["userId"], select: { userId: true } }),
      this.prisma.payment.count({ where: paymentsWhere("pending", from) }),
    ]);
    const page = rows.slice(0, PAGE);
    const lastPaid = await this.prisma.payment.groupBy({
      by: ["userId"],
      where: { ...paymentsWhere("paid", null), userId: { in: [...new Set(page.map((p) => p.userId))] } },
      _max: { paidAt: true },
    });
    const lastPaidAt = new Map(lastPaid.map((x) => [x.userId, x._max.paidAt]));
    const last = page.at(-1);
    return {
      items: page.map((p) => paymentRow(p, lastPaidAt.get(p.userId) ?? null)),
      nextCursor: rows.length > PAGE && last ? encodeCursor(last.createdAt, last.id) : null,
      totals: { paid: paid._count, paidAmount: paid._sum.amount ?? 0, failed, failedPeople: failedPeople.length, pending },
    };
  }
}
