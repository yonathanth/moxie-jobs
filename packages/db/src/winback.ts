import type { PrismaClient } from "@prisma/client";

/** Someone whose LATEST checkout failed, so a win-back message may help (see findWinbackCandidates). */
export interface WinbackCandidate {
  paymentId: string;
  userId: string;
  telegramId: bigint;
  plan: string;
  period: string;
  error: string | null;
  paymentVia: string | null;
  amount: number;
}

/** A person gets at most one win-back message in this window. */
export const WINBACK_EVERY_MS = 7 * 24 * 60 * 60_000;

/**
 * People to send the failed-payment message to: their latest real checkout since `since` failed or was
 * cancelled, and it settled before `settledBefore` (the wait, so people still retrying aren't messaged).
 * Never: blocked the bot, messaged in the last 7 days, a plan checkout while they already have an
 * active paid plan or during the beta. Shared by the worker (automatic) and the admin catch-up.
 */
export async function findWinbackCandidates(
  prisma: PrismaClient,
  opts: { now: Date; since: Date; settledBefore: Date; betaAllPro: boolean },
): Promise<WinbackCandidate[]> {
  const latest = await prisma.payment.findMany({
    where: { provider: { not: "admin" }, createdAt: { gte: opts.since } },
    distinct: ["userId"],
    orderBy: [{ userId: "asc" }, { createdAt: "desc" }],
    select: { id: true, userId: true, plan: true, period: true, amount: true, status: true, error: true, paymentVia: true, updatedAt: true },
  });
  const failed = latest.filter((p) => (p.status === "failed" || p.status === "cancelled") && p.updatedAt <= opts.settledBefore);
  if (!failed.length) return [];

  const ids = failed.map((p) => p.userId);
  const [users, recent] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, botBlockedAt: null }, select: { id: true, telegramId: true, plan: true, planExpiresAt: true } }),
    prisma.promoLog.findMany({
      where: { userId: { in: ids }, kind: "winback", sentAt: { gte: new Date(opts.now.getTime() - WINBACK_EVERY_MS) } },
      select: { userId: true },
    }),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const messaged = new Set(recent.map((r) => r.userId));

  const out: WinbackCandidate[] = [];
  for (const p of failed) {
    const u = byId.get(p.userId);
    if (!u || messaged.has(p.userId)) continue;
    const isPlan = p.plan === "pro" || p.plan === "career";
    const hasPlan = (u.plan === "pro" || u.plan === "career") && (u.planExpiresAt === null || u.planExpiresAt > opts.now);
    if (isPlan && (opts.betaAllPro || hasPlan)) continue;
    out.push({ paymentId: p.id, userId: p.userId, telegramId: u.telegramId, plan: p.plan, period: p.period, error: p.error, paymentVia: p.paymentVia, amount: p.amount });
  }
  return out;
}
