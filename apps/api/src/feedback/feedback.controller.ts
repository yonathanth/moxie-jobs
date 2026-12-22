import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import type { User } from "@ethio/db";
import { FEEDBACK_AUDIENCES, FEEDBACK_KINDS, FEEDBACK_OPTION_CHARS, FEEDBACK_OPTIONS_MAX, FEEDBACK_OPTIONS_MIN, type AdminFeedbackDetail, type AdminFeedbackRound, type FeedbackPromptDto } from "@ethio/shared";
import { AuthGuard, CurrentUser } from "../auth/auth.guard";
import { AdminGuard } from "../admin/admin.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { FeedbackService } from "./feedback.service";

const comment = z.string().trim().max(1000).optional();
const answerSchema = z.union([
  z.object({ stars: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]), comment }).strict(),
  z.object({ choice: z.string().min(1).max(40), comment }).strict(),
]);
const base = { question: z.string().trim().min(5).max(140), audience: z.enum(FEEDBACK_AUDIENCES), allowClose: z.boolean() };
const optionLabel = z.string().trim().min(1).max(FEEDBACK_OPTION_CHARS);
const createSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("stars"), ...base }).strict(),
  z.object({ kind: z.literal("choice"), ...base, options: z.array(optionLabel).min(FEEDBACK_OPTIONS_MIN).max(FEEDBACK_OPTIONS_MAX), allowOther: z.boolean() }).strict(),
]);
const patchSchema = z.object({ allowClose: z.boolean().optional(), addOption: optionLabel.optional() }).strict();
const audienceSchema = z.object({ kind: z.enum(FEEDBACK_KINDS), audience: z.enum(FEEDBACK_AUDIENCES) });

/** The feedback pop-up in the Mini App. */
@Controller("me/feedback")
@UseGuards(AuthGuard)
export class MyFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  async prompt(@CurrentUser() user: User): Promise<{ prompt: FeedbackPromptDto | null }> {
    return { prompt: await this.feedback.promptFor(user) };
  }

  @Post(":id/shown")
  @HttpCode(204)
  shown(@CurrentUser() user: User, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.feedback.shown(user, id);
  }

  @Post(":id/skip")
  @HttpCode(204)
  skip(@CurrentUser() user: User, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.feedback.skip(user, id);
  }

  @Post(":id")
  @HttpCode(204)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  answer(
    @CurrentUser() user: User,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(answerSchema)) body: z.infer<typeof answerSchema>,
  ): Promise<void> {
    return this.feedback.answer(user, id, body);
  }
}

/** Admin → Feedback: start / change / stop rounds and read the answers. */
@Controller("admin/feedback")
@UseGuards(AuthGuard, AdminGuard)
export class AdminFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  rounds(): Promise<AdminFeedbackRound[]> {
    return this.feedback.rounds();
  }

  @Get("audience")
  async audience(@Query(new ZodValidationPipe(audienceSchema)) q: z.infer<typeof audienceSchema>): Promise<{ count: number }> {
    return { count: await this.feedback.audienceCount(q.kind, q.audience) };
  }

  @Get(":id")
  detail(@Param("id", ParseUUIDPipe) id: string): Promise<AdminFeedbackDetail> {
    return this.feedback.detail(id);
  }

  @Post()
  @HttpCode(200)
  create(@CurrentUser() admin: User, @Body(new ZodValidationPipe(createSchema)) body: z.infer<typeof createSchema>): Promise<AdminFeedbackRound> {
    return this.feedback.create(admin, body);
  }

  @Patch(":id")
  @HttpCode(204)
  update(@Param("id", ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(patchSchema)) body: z.infer<typeof patchSchema>): Promise<void> {
    return this.feedback.update(id, body);
  }

  @Post(":id/stop")
  @HttpCode(204)
  stop(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.feedback.stop(id);
  }
}
