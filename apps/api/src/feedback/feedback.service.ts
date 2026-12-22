import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, User } from "@ethio/db";
import {
  FEEDBACK_OPTIONS_MAX,
  type AdminFeedbackCreate,
  type AdminFeedbackDetail,
  type AdminFeedbackPatch,
  type AdminFeedbackRound,
  type FeedbackAnswer,
  type FeedbackPromptDto,
  type Plan,
} from "@ethio/shared";
import { PrismaService } from "../prisma/prisma.service";
import { addOption, offeredOptions, optionsOf, pickRound, toOptions } from "./feedback.rules";

const DAY = 24 * 3_600_000;
/** A rating waits a day after joining (they haven't used it yet); a question is asked right after setup. */
const MIN_AGE_MS = DAY;

/**
 * Feedback (Admin → Feedback): an admin starts a round for a group, and people in it see a pop-up when they
 * next open the Mini App (GET /me/feedback): 1–5 stars with a comment box, or a question with the admin's own
 * choices. One round of each kind is active at a time; starting one stops the previous of that kind. Who sees
 * which, and when, is in `feedback.rules.ts`.
 */
@Injectable()
export class FeedbackService {
  constructor(private readonly prisma: PrismaService) {}

  /** The group, as a user filter (everyone here has finished setup). */
  private audienceWhere(kind: string, audience: string, now = new Date()): Prisma.UserWhereInput {
    const paid: Prisma.UserWhereInput = { plan: { in: ["pro", "career"] }, OR: [{ planExpiresAt: null }, { planExpiresAt: { gt: now } }] };
    const base: Prisma.UserWhereInput = { onboardedAt: { not: null }, ...(kind === "stars" ? { createdAt: { lte: new Date(now.getTime() - MIN_AGE_MS) } } : {}) };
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
    const active = await this.prisma.feedbackRequest.findMany({ where: { status: "active" }, orderBy: { createdAt: "desc" } });
    if (!active.length) return null;
    const [inGroup, mine] = await Promise.all([
      Promise.all(active.map((r) => this.prisma.user.count({ where: { id: user.id, ...this.audienceWhere(r.kind, r.audience, now) } }))),
      this.prisma.feedbackResponse.findMany({ where: { userId: user.id } }),
    ]);
    const round = pickRound(active.filter((_, i) => inGroup[i]! > 0), mine, now);
    if (!round) return null;
    return { id: round.id, kind: round.kind === "choice" ? "choice" : "stars", question: round.question, options: offeredOptions(round), allowClose: round.allowClose };
  }

  private async activeRound(id: string) {
    const round = await this.prisma.feedbackRequest.findUnique({ where: { id } });
    if (!round || round.status !== "active") throw new NotFoundException("This question has ended");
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
    const round = await this.activeRound(id);
    if (round.kind === "choice" ? !("choice" in a) || !offeredOptions(round).some((o) => o.id === a.choice) : !("stars" in a)) {
      throw new BadRequestException("That answer doesn't fit this question");
    }
    const now = new Date();
    const comment = a.comment?.trim() || null;
    const given = "stars" in a ? { stars: a.stars } : { choice: a.choice };
    await this.prisma.feedbackResponse.upsert({
      where: { requestId_userId: { requestId: id, userId: user.id } },
      create: { requestId: id, userId: user.id, ...given, comment, answeredAt: now },
      update: { ...given, comment, answeredAt: now },
    });
  }

  /* ---------- Admin ---------- */

  /** How many people a round for this group would reach (set up; for a rating, joined over a day ago). */
  audienceCount(kind: string, audience: string): Promise<number> {
    return this.prisma.user.count({ where: this.audienceWhere(kind, audience) });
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
        kind: r.kind === "choice" ? ("choice" as const) : ("stars" as const),
        options: optionsOf(r.options),
        allowOther: r.allowOther,
        allowClose: r.allowClose,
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
    if (!round) throw new NotFoundException("Round not found");
    const [answers, picked] = await Promise.all([
      this.prisma.feedbackResponse.findMany({
        where: { requestId: id, answeredAt: { not: null } },
        orderBy: { answeredAt: "desc" },
        take: 500,
        include: { user: { select: { id: true, firstName: true, lastName: true, username: true, plan: true, planExpiresAt: true, createdAt: true } } },
      }),
      this.prisma.feedbackResponse.groupBy({ by: ["choice"], where: { requestId: id, answeredAt: { not: null }, choice: { not: null } }, _count: { _all: true } }),
    ]);
    const countOf = new Map(picked.map((p) => [p.choice, p._count._all]));
    const stars: AdminFeedbackDetail["stars"] = [0, 0, 0, 0, 0];
    for (const a of answers) if (a.stars && a.stars >= 1 && a.stars <= 5) stars[a.stars - 1]++;
    const now = new Date();
    return {
      ...round,
      stars,
      choices: offeredOptions(round).map((o) => ({ ...o, count: countOf.get(o.id) ?? 0 })),
      responses: answers.map((a) => {
        const u = a.user;
        const paid = (u.plan === "pro" || u.plan === "career") && (!u.planExpiresAt || u.planExpiresAt > now);
        return {
          id: a.id,
          stars: a.stars,
          choice: a.choice,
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

  /** Starts a round (stopping the active one of the same kind). */
  async create(admin: User, req: AdminFeedbackCreate): Promise<AdminFeedbackRound> {
    const now = new Date();
    const options = req.kind === "choice" ? toOptions(req.options ?? []) : null;
    if (req.kind === "choice" && !options) throw new BadRequestException("Two choices are the same");
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.feedbackRequest.updateMany({ where: { status: "active", kind: req.kind }, data: { status: "stopped", stoppedAt: now } });
      return tx.feedbackRequest.create({
        data: {
          kind: req.kind,
          question: req.question.trim(),
          audience: req.audience,
          allowClose: req.allowClose,
          ...(options ? { options: options as unknown as Prisma.InputJsonValue, allowOther: req.allowOther ?? false } : {}),
          createdBy: admin.telegramId.toString(),
        },
      });
    });
    return (await this.rounds()).find((r) => r.id === created.id)!;
  }

  /** Changes a live round: the close button, or one more choice. */
  async update(id: string, patch: AdminFeedbackPatch): Promise<void> {
    const round = await this.activeRound(id);
    const data: Prisma.FeedbackRequestUpdateInput = {};
    if (patch.allowClose !== undefined) data.allowClose = patch.allowClose;
    if (patch.addOption !== undefined) {
      if (round.kind !== "choice") throw new BadRequestException("A star rating has no choices");
      const current = optionsOf(round.options);
      if (current.length >= FEEDBACK_OPTIONS_MAX) throw new BadRequestException(`At most ${FEEDBACK_OPTIONS_MAX} choices`);
      const next = addOption(current, patch.addOption);
      if (!next) throw new BadRequestException("That choice is already there");
      data.options = next as unknown as Prisma.InputJsonValue;
    }
    await this.prisma.feedbackRequest.update({ where: { id }, data });
  }

  async stop(id: string): Promise<void> {
    const r = await this.prisma.feedbackRequest.updateMany({ where: { id, status: "active" }, data: { status: "stopped", stoppedAt: new Date() } });
    if (!r.count) throw new NotFoundException("No active round with that id");
  }
}
