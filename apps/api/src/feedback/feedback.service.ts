import { Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, User } from "@ethio/db";
import type { AdminFeedbackCreate, AdminFeedbackDetail, AdminFeedbackRound, FeedbackAnswer, FeedbackPromptDto, Plan } from "@ethio/shared";
import { PrismaService } from "../prisma/prisma.service";

const DAY = 24 * 3_600_000;
/** "Not now" asks once more, at least a day later; after the second "Not now" it stops. */
const MAX_SKIPS = 2;
const ASK_AGAIN_AFTER_MS = DAY;
/** People who joined less than a day ago aren't asked yet (they haven't used it). */
const MIN_AGE_MS = DAY;

/**
 * Star ratings (Admin → Feedback): an admin starts a round for a group; people in it see a 1–5 star
 * pop-up with a comment box when they next open the Mini App (GET /me/feedback). One round is active at
 * a time; starting one stops the previous.
 */
@Injectable()
export class FeedbackService {
  constructor(private readonly prisma: PrismaService) {}

  /** The group, as a user filter (everyone here has finished setup: the pop-up shows on the main tabs). */
  private audienceWhere(audience: string, now = new Date()): Prisma.UserWhereInput {
    const paid: Prisma.UserWhereInput = { plan: { in: ["pro", "career"] }, OR: [{ planExpiresAt: null }, { planExpiresAt: { gt: now } }] };
    const base: Prisma.UserWhereInput = { onboardedAt: { not: null }, createdAt: { lte: new Date(now.getTime() - MIN_AGE_MS) } };
    switch (audience) {
      case "paid":
        return { ...base, ...paid };
      case "free":
        return { ...base, NOT: paid };
      case "no_cv":
        return { ...base, cvs: { none: {} } };
      default:
        return base;
    }
  }

  /* ---------- Mini App ---------- */

  /** The pop-up this person should see now, if any. */
  async promptFor(user: User): Promise<FeedbackPromptDto | null> {
    const now = new Date();
    const round = await this.prisma.feedbackRequest.findFirst({ where: { status: "active" }, orderBy: { createdAt: "desc" } });
    if (!round) return null;
    const [inGroup, mine] = await Promise.all([
      this.prisma.user.count({ where: { id: user.id, ...this.audienceWhere(round.audience, now) } }),
      this.prisma.feedbackResponse.findUnique({ where: { requestId_userId: { requestId: round.id, userId: user.id } } }),
    ]);
    if (!inGroup) return null;
    if (mine?.answeredAt) return null;
    if (mine && (mine.skips >= MAX_SKIPS || (mine.skippedAt && now.getTime() - mine.skippedAt.getTime() < ASK_AGAIN_AFTER_MS))) return null;
    return { id: round.id, question: round.question };
  }

  private async activeRound(id: string) {
    const round = await this.prisma.feedbackRequest.findUnique({ where: { id } });
    if (!round || round.status !== "active") throw new NotFoundException("This rating has ended");
    return round;
  }

  async shown(user: User, id: string): Promise<void> {
    await this.activeRound(id);
    await this.prisma.feedbackResponse.upsert({
      where: { requestId_userId: { requestId: id, userId: user.id } },
      create: { requestId: id, userId: user.id },
      update: {},
    });
  }

  async skip(user: User, id: string): Promise<void> {
    await this.activeRound(id);
    const now = new Date();
    await this.prisma.feedbackResponse.upsert({
      where: { requestId_userId: { requestId: id, userId: user.id } },
      create: { requestId: id, userId: user.id, skips: 1, skippedAt: now },
      update: { skips: { increment: 1 }, skippedAt: now },
    });
  }

  async answer(user: User, id: string, a: FeedbackAnswer): Promise<void> {
    await this.activeRound(id);
    const now = new Date();
    const comment = a.comment?.trim() || null;
    await this.prisma.feedbackResponse.upsert({
      where: { requestId_userId: { requestId: id, userId: user.id } },
      create: { requestId: id, userId: user.id, stars: a.stars, comment, answeredAt: now },
      update: { stars: a.stars, comment, answeredAt: now },
    });
  }

  /* ---------- Admin ---------- */

  /** How many people a round for this group would reach (set up, joined over a day ago). */
  audienceCount(audience: string): Promise<number> {
    return this.prisma.user.count({ where: this.audienceWhere(audience) });
  }

  async rounds(): Promise<AdminFeedbackRound[]> {
    const list = await this.prisma.feedbackRequest.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
    if (!list.length) return [];
    const ids = list.map((r) => r.id);
    const stats = await this.prisma.$queryRaw<{ id: string; shown: bigint; answered: bigint; skipped: bigint; avg: number | null }[]>`
      SELECT "requestId" AS id, COUNT(*) AS shown,
             COUNT(*) FILTER (WHERE "answeredAt" IS NOT NULL) AS answered,
             COUNT(*) FILTER (WHERE "answeredAt" IS NULL AND skips > 0) AS skipped,
             AVG(stars) FILTER (WHERE "answeredAt" IS NOT NULL)::float AS avg
      FROM "FeedbackResponse" WHERE "requestId" = ANY(${ids}) GROUP BY 1`;
    const by = new Map(stats.map((s) => [s.id, s]));
    return list.map((r) => {
      const s = by.get(r.id);
      return {
        id: r.id,
        question: r.question,
        audience: r.audience as AdminFeedbackRound["audience"],
        status: r.status as AdminFeedbackRound["status"],
        createdAt: r.createdAt.toISOString(),
        stoppedAt: r.stoppedAt?.toISOString() ?? null,
        shown: Number(s?.shown ?? 0),
        answered: Number(s?.answered ?? 0),
        skipped: Number(s?.skipped ?? 0),
        average: s?.avg === null || s?.avg === undefined ? null : Math.round(Number(s.avg) * 10) / 10,
      };
    });
  }

  async detail(id: string): Promise<AdminFeedbackDetail> {
    const round = (await this.rounds()).find((r) => r.id === id);
    if (!round) throw new NotFoundException("Rating round not found");
    const answers = await this.prisma.feedbackResponse.findMany({
      where: { requestId: id, answeredAt: { not: null } },
      orderBy: { answeredAt: "desc" },
      take: 500,
      include: { user: { select: { id: true, firstName: true, lastName: true, username: true, plan: true, planExpiresAt: true, createdAt: true } } },
    });
    const stars: AdminFeedbackDetail["stars"] = [0, 0, 0, 0, 0];
    for (const a of answers) if (a.stars && a.stars >= 1 && a.stars <= 5) stars[a.stars - 1]++;
    const now = new Date();
    return {
      ...round,
      stars,
      responses: answers.map((a) => {
        const u = a.user;
        const paid = (u.plan === "pro" || u.plan === "career") && (!u.planExpiresAt || u.planExpiresAt > now);
        return {
          id: a.id,
          stars: a.stars ?? 0,
          comment: a.comment,
          answeredAt: a.answeredAt!.toISOString(),
          user: {
            id: u.id,
            name: [u.firstName, u.lastName].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : "Someone"),
            username: u.username,
            plan: (paid ? u.plan : "free") as Plan,
            joinedAt: u.createdAt.toISOString(),
          },
        };
      }),
    };
  }

  /** Starts a round (stopping any active one). */
  async create(admin: User, req: AdminFeedbackCreate): Promise<AdminFeedbackRound> {
    const now = new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.feedbackRequest.updateMany({ where: { status: "active" }, data: { status: "stopped", stoppedAt: now } });
      return tx.feedbackRequest.create({ data: { question: req.question.trim(), audience: req.audience, createdBy: admin.telegramId.toString() } });
    });
    return (await this.rounds()).find((r) => r.id === created.id)!;
  }

  async stop(id: string): Promise<void> {
    const r = await this.prisma.feedbackRequest.updateMany({ where: { id, status: "active" }, data: { status: "stopped", stoppedAt: new Date() } });
    if (!r.count) throw new NotFoundException("No active rating round with that id");
  }
}
