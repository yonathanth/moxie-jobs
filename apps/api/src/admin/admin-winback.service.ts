import { Inject, Injectable, Logger } from "@nestjs/common";
import { findWinbackCandidates, type WinbackCandidate } from "@ethio/db";
import { payFailReason, retryPath, WINBACK_BUTTON, winbackText, type WinbackCatchUpDto } from "@ethio/shared";
import { ENV, type Env } from "../config/config.module";
import { BotService } from "../bot/bot.service";
import * as M from "../bot/bot.messages";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";

/** Catch-up looks back this far (the worker only handles failures from the last day). */
const CATCH_UP_DAYS = 30;
const GAP_MS = 70;

/**
 * Admin → Analytics → People with a failed payment → "Send the message": the same failed-payment
 * message the worker sends automatically, to people whose last checkout in the last 30 days failed
 * and who haven't paid since (same rules: once a week, never blocked, plans not during the beta).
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

  /** Who would get it, and one example of the message (the most common reason). */
  async preview(): Promise<WinbackCatchUpDto> {
    const list = await this.candidates();
    const first = list[0];
    return {
      eligible: list.length,
      example: first ? winbackText({ reason: payFailReason(first.error), plan: first.plan, period: first.period, method: first.paymentVia }) : null,
    };
  }

  /** Sends in the background; returns how many it will try. */
  async send(): Promise<WinbackCatchUpDto> {
    const now = new Date();
    const list = await this.candidates(now);
    void this.sendAll(list, now);
    return { eligible: list.length, example: null };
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
        const text = winbackText({ reason: payFailReason(c.error), plan: c.plan, period: c.period, method: c.paymentVia });
        const ok = await this.bot.send(c, { text, reply_markup: M.keyboard([M.webAppButton(WINBACK_BUTTON, this.env.WEB_APP_URL, c.path)]) });
        if (ok) sent++;
      } catch (err) {
        this.logger.warn(`win-back to ${c.userId} failed: ${String(err)}`);
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    this.logger.log(`win-back catch-up: ${sent} of ${list.length} sent`);
  }
}
