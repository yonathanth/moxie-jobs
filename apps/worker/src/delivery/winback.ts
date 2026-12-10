import { findWinbackCandidates } from "@ethio/db";
import { payFailReason, retryPath, WINBACK_BUTTON, winbackImage, winbackText } from "@ethio/shared";
import { prisma } from "../db";
import { env } from "../env";
import { log } from "../log";
import { BotBlockedError, sendPhoto } from "./bot-api";
import { loadSettings } from "./matcher";
import { sendTimeAfterQuiet } from "./schedule";

/**
 * Failed-payment win-back: `settings.winback.delayMinutes` (default 10) after someone's latest checkout
 * failed or was cancelled, and they haven't paid or started another since, the bot sends one message
 * that says why (from the saved reason) with a Try again button reopening the same purchase
 * (checkout source "winback"). At most once a person per week (PromoLog kind "winback"); only failures
 * from the last day (older ones: Admin → Analytics catch-up); never during quiet hours or to people
 * who blocked the bot. Admin → Settings switches it off.
 */

const CHECK_MS = 2 * 60_000;
const MAX_AGE_MS = 24 * 60 * 60_000;

export class WinBack {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  start() {
    void this.run();
    this.timer = setInterval(() => void this.run(), CHECK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const settings = await loadSettings();
      if (!settings.winback.enabled) return 0;
      if (sendTimeAfterQuiet(now, settings.delivery.quietFromEat, settings.delivery.quietToEat) > now) return 0;

      const candidates = await findWinbackCandidates(prisma, {
        now,
        since: new Date(now.getTime() - MAX_AGE_MS),
        settledBefore: new Date(now.getTime() - settings.winback.delayMinutes * 60_000),
        betaAllPro: settings.betaAllPro,
      });
      const base = env().WEB_APP_URL;

      let sent = 0;
      for (const c of candidates) {
        const path = retryPath(c.plan, c.period);
        if (!path) continue;
        // Claim first (unique per user + slot): a crash after sending must never cause a second message.
        try {
          await prisma.promoLog.create({ data: { userId: c.userId, kind: "winback", slot: `winback ${c.paymentId}`, ref: c.paymentId, sentAt: now } });
        } catch {
          continue;
        }
        const fail = { reason: payFailReason(c.error), plan: c.plan, period: c.period, method: c.paymentVia };
        const text = winbackText(fail);
        const buttons = base.startsWith("https://") ? [[{ text: WINBACK_BUTTON, web_app: { url: new URL(path, base).toString() } }]] : undefined;
        try {
          // With its picture (falls back to the text alone if the picture can't be made).
          await sendPhoto(c.telegramId, winbackImage({ ...fail, amount: c.amount }), text, { buttons });
          sent++;
        } catch (err) {
          if (err instanceof BotBlockedError) await prisma.user.update({ where: { id: c.userId }, data: { botBlockedAt: new Date() } });
          else log.warn({ user: c.userId, error: String(err) }, "win-back message failed");
        }
      }
      if (sent) log.info({ users: sent }, "failed-payment win-back messages sent");
      return sent;
    } catch (err) {
      log.error({ error: String(err) }, "win-back run failed");
      return 0;
    } finally {
      this.busy = false;
    }
  }
}
