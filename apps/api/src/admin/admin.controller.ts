import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import {
  ADMIN_USER_PLAN_FILTERS,
  ANALYTICS_RANGES,
  DAILY_PICK_GROUPS,
  type DailyPickGroup,
  type DailyPicksSendRequest,
  type AdminSlidePhoto,
  type SlidePhotoPatch,
  type AdminAnalyticsDto,
  type AnalyticsRange,
  BROADCAST_AUDIENCES,
  BROADCAST_KINDS,
  type BroadcastResult,
  type WinbackCatchUpDto,
  ADMIN_USER_STATUS_FILTERS,
  PLANS,
  type AdminOverviewDto,
  type AdminSettingsDto,
  type AdminSourceDto,
  type AdminUserDetail,
  type AdminUsersPage,
  type ReviewPage,
} from "@ethio/shared";
import type { User } from "@ethio/db";
import { AuthGuard, CurrentUser } from "../auth/auth.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AdminGuard } from "./admin.guard";
import { approveSchema, dailyPicksSendSchema, settingsUpdateSchema, slidePhotoPatchSchema, sourceCreateSchema, sourcePatchSchema } from "./admin.rules";
import { AdminAnalyticsService } from "./admin-analytics.service";
import { AdminBroadcastService } from "./admin-broadcast.service";
import { AdminWinbackService } from "./admin-winback.service";
import { AdminUsersService } from "./admin-users.service";
import { AdminService } from "./admin.service";

const usersQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  plan: z.enum(ADMIN_USER_PLAN_FILTERS).default("all"),
  status: z.enum(ADMIN_USER_STATUS_FILTERS).default("all"),
  joined: z.enum(["7d", "30d"]).optional(),
  cursor: z.string().max(200).optional(),
});
const broadcastSchema = z
  .object({ kind: z.enum(BROADCAST_KINDS), audience: z.enum(BROADCAST_AUDIENCES), jobId: z.uuid().optional(), test: z.boolean().optional() })
  .strict();
const analyticsSchema = z.object({
  days: z.coerce
    .number()
    .refine((n): n is AnalyticsRange => (ANALYTICS_RANGES as readonly number[]).includes(n), "days must be 7, 30 or 90")
    .default(30),
});
const audienceSchema = z.object({ audience: z.enum(BROADCAST_AUDIENCES) });
const grantSchema = z.object({ plan: z.enum(PLANS), days: z.number().int().min(1).max(366).optional() }).strict();

/** Admin tools (Mini App → Admin). Only Telegram IDs in ADMIN_TELEGRAM_IDS. */
@Controller("admin")
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly users: AdminUsersService,
    private readonly broadcast: AdminBroadcastService,
    private readonly analyticsService: AdminAnalyticsService,
    private readonly winback: AdminWinbackService,
  ) {}

  /** Activity, CVs, revenue and the sign-up funnel over 7 / 30 / 90 days. */
  @Get("analytics")
  analytics(@Query(new ZodValidationPipe(analyticsSchema)) q: z.infer<typeof analyticsSchema>): Promise<AdminAnalyticsDto> {
    return this.analyticsService.analytics(q.days as AnalyticsRange);
  }

  /** Failed-payment message for people already lost: who would get it, and an example. */
  @Get("winback")
  winbackPreview(): Promise<WinbackCatchUpDto> {
    return this.winback.preview();
  }

  /** The example message, to the admin's own chat. */
  @Post("winback/test")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  testWinback(@CurrentUser() admin: User): Promise<{ sent: boolean }> {
    return this.winback.test(admin);
  }

  /** Sends that message to them now (in the background). */
  @Post("winback")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  sendWinback(): Promise<WinbackCatchUpDto> {
    return this.winback.send();
  }

  /** How many people a broadcast would reach. */
  @Get("broadcast/audience")
  async broadcastAudience(@Query(new ZodValidationPipe(audienceSchema)) q: z.infer<typeof audienceSchema>): Promise<BroadcastResult> {
    return { count: await this.broadcast.count(q.audience) };
  }

  /** Sends a marketing picture to a group (in the background), or a test to the admin. */
  @Post("broadcast")
  @HttpCode(200)
  sendBroadcast(@CurrentUser() admin: User, @Body(new ZodValidationPipe(broadcastSchema)) body: z.infer<typeof broadcastSchema>): Promise<BroadcastResult> {
    return this.broadcast.send(admin, body);
  }

  @Get("users")
  listUsers(@Query(new ZodValidationPipe(usersQuerySchema)) q: z.infer<typeof usersQuerySchema>): Promise<AdminUsersPage> {
    return this.users.list(q);
  }

  @Get("users/:id")
  user(@Param("id", new ParseUUIDPipe()) id: string): Promise<AdminUserDetail> {
    return this.users.detail(id);
  }

  @Post("users/:id/plan")
  grant(
    @CurrentUser() admin: User,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(grantSchema)) body: z.infer<typeof grantSchema>,
  ): Promise<AdminUserDetail> {
    return this.users.grant(id, body, admin);
  }

  @Get("overview")
  overview(): Promise<AdminOverviewDto> {
    return this.admin.overview();
  }

  @Get("review")
  review(@Query("cursor") cursor?: string): Promise<ReviewPage> {
    return this.admin.reviewQueue(cursor?.slice(0, 200));
  }

  @Post("review/:id/approve")
  @HttpCode(204)
  approve(@Param("id", new ParseUUIDPipe()) id: string, @Body(new ZodValidationPipe(approveSchema)) body: z.infer<typeof approveSchema>) {
    return this.admin.approve(id, body);
  }

  @Post("review/:id/reject")
  @HttpCode(204)
  reject(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.admin.reject(id);
  }

  @Get("settings")
  settings(): Promise<AdminSettingsDto> {
    return this.admin.getSettings();
  }

  @Put("settings")
  updateSettings(@Body(new ZodValidationPipe(settingsUpdateSchema)) body: z.infer<typeof settingsUpdateSchema>): Promise<AdminSettingsDto> {
    return this.admin.updateSettings(body);
  }

  /** Daily TikTok slides: make one post for this admin now (the worker sends it within a minute). */
  @Post("daily-picks/send")
  @HttpCode(204)
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  sendDailyPicks(@CurrentUser() admin: User, @Body(new ZodValidationPipe(dailyPicksSendSchema)) body: DailyPicksSendRequest): Promise<void> {
    return this.admin.requestDailyPicks(admin, body);
  }

  /** The photo bank for the opening and closing slides. */
  @Get("slide-photos")
  slidePhotos(): Promise<AdminSlidePhoto[]> {
    return this.admin.slidePhotos();
  }

  /** Adds a photo (raw JPEG body, 1080×1920, resized in the browser). */
  @Post("slide-photos")
  @Throttle({ default: { ttl: 60_000, limit: 40 } })
  addSlidePhoto(@Req() req: Request): Promise<AdminSlidePhoto[]> {
    return this.admin.addSlidePhoto(req.body);
  }

  @Patch("slide-photos/:id")
  updateSlidePhoto(@Param("id") id: string, @Body(new ZodValidationPipe(slidePhotoPatchSchema)) body: SlidePhotoPatch): Promise<AdminSlidePhoto[]> {
    return this.admin.updateSlidePhoto(id.slice(0, 80), body);
  }

  @Delete("slide-photos/:id")
  deleteSlidePhoto(@Param("id") id: string): Promise<AdminSlidePhoto[]> {
    return this.admin.deleteSlidePhoto(id.slice(0, 80));
  }

  /** Daily TikTok slides: a set's background photo (raw JPEG body, 1080×1920, resized in the browser). */
  @Post("daily-picks/background/:group")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  setSlideBackground(@Param("group", new ZodValidationPipe(z.enum(DAILY_PICK_GROUPS))) group: DailyPickGroup, @Req() req: Request): Promise<{ at: string }> {
    return this.admin.setSlideBackground(group, req.body);
  }

  @Get("sources")
  sources(): Promise<AdminSourceDto[]> {
    return this.admin.sources();
  }

  @Patch("sources/:id")
  @HttpCode(204)
  updateSource(@Param("id") id: string, @Body(new ZodValidationPipe(sourcePatchSchema)) body: z.infer<typeof sourcePatchSchema>) {
    return this.admin.updateSource(id.slice(0, 80), body);
  }

  @Post("sources")
  @HttpCode(204)
  addSource(@Body(new ZodValidationPipe(sourceCreateSchema)) body: z.infer<typeof sourceCreateSchema>) {
    return this.admin.addSource(body);
  }
}
