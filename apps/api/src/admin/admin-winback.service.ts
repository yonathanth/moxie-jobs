import { Inject, Injectable, Logger } from "@nestjs/common";
import { findWinbackCandidates, type User, type WinbackCandidate } from "@ethio/db";
import {
  payFailReason,
  resolvePrices,
  retryPath,
  WINBACK_BUTTON,
  winbackImage,
  winbackText,
  type PayFailReason,
  type WinbackCatchUpDto,
} from "@ethio/shared";
import { ENV, type Env } from "../config/config.module";
import { BotService } from "../bot/bot.service";
import * as M from "../bot/bot.messages";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";

/** Catch-up looks back this far (the worker only handles failures from the last day). */
const CATCH_UP_DAYS = 30;
const GAP_MS = 70;

type Fail = { reason: PayFailReason; plan: string; period: string; method: string | null; amount: number };

/**
 * Admin → Analytics → People with a failed payment → "Message them now": the same failed-payment
 * message (picture + text + Try again) the worker sends automatically, to people whose last checkout
 * in the last 30 days failed and who haven't paid since (same rules: once a week, never blocked, plans
 * not during the beta). Also a test copy to the admin.
 */
@Injectable()
export class AdminWinbackService {
  private readonly logger = new Logger(AdminWinbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly bot: BotService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private async candidates(now = new Date()): Promise<(WinbackCandidate & { path: string })[]> {
    const s = await this.settings.get();
    const list = await findWinbackCandidates(this.prisma, {
      now,
      since: new Date(now.getTime() - CATCH_UP_DAYS * 24 * 3_600_000),
      settledBefore: now,
      betaAllPro: s.betaAllPro,
    });
    return list.flatMap((c) => {
      const path = retryPath(c.plan, c.period);
      return path ? [{ ...c, path }] : [];
    });
  }

  private failOf(c: WinbackCandidate): Fail {
    return { reason: payFailReason(c.error), plan: c.plan, period: c.period, method: c.paymentVia, amount: c.amount };
  }

  /** An example when nobody qualifies: a wrong telebirr PIN on Pro for a month. */
  private async sample(): Promise<Fail> {
    const prices = resolvePrices(await this.settings.get());
    return { reason: "pin", plan: "pro", period: "month", method: "telebirr", amount: prices.pro.month };
  }

  private reply(f: Fail, path: string): M.Reply {
    return { text: winbackText(f), reply_markup: M.keyboard([M.webAppButton(WINBACK_BUTTON, this.env.WEB_APP_URL, path)]) };
  }

  /** Who would get it, and one example of the message and its picture. */
  async preview(): Promise<WinbackCatchUpDto> {
    const list = await this.candidates();
    const f = list[0] ? this.failOf(list[0]) : await this.sample();
    return { eligible: list.length, example: winbackText(f), exampleImage: winbackImage(f) };
  }

  /** The example, to the admin's own chat (nothing logged). */
  async test(admin: User): Promise<{ sent: boolean }> {
    const list = await this.candidates();
    const f = list[0] ? this.failOf(list[0]) : await this.sample();
    const path = retryPath(f.plan, f.period) ?? "/app/plans";
    return { sent: await this.bot.sendPhoto(admin.telegramId, winbackImage(f), this.reply(f, path)) };
  }

  /** Sends in the background; returns how many it will try. */
  async send(): Promise<WinbackCatchUpDto> {
    const now = new Date();
    const list = await this.candidates(now);
    void this.sendAll(list, now);
    return { eligible: list.length, example: null, exampleImage: null };
  }

  private async sendAll(list: (WinbackCandidate & { path: string })[], now: Date): Promise<void> {
    let sent = 0;
    for (const c of list) {
      try {
        // Claimed first, like the worker: one message per failed payment, whoever sends it.
        await this.prisma.promoLog.create({ data: { userId: c.userId, kind: "winback", slot: `winback ${c.paymentId}`, ref: c.paymentId, sentAt: now } });
      } catch {
        continue;
      }
      try {
        const f = this.failOf(c);
        // With its picture (the bot falls back to the text alone if the picture can't be made).
        if (await this.bot.sendPhoto(c.telegramId, winbackImage(f), this.reply(f, c.path))) sent++;
      } catch (err) {
        this.logger.warn(`win-back to ${c.userId} failed: ${String(err)}`);
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    this.logger.log(`win-back catch-up: ${sent} of ${list.length} sent`);
  }
}
