import { prisma } from "../db";
import { env } from "../env";
import { log } from "../log";
import type { Job } from "@ethio/db";
import { BotBlockedError, ChatNotFoundError, sendMessage, sendPhoto } from "./bot-api";
import { buildCard } from "./card";
import { loadSettings } from "./matcher";
import { loadTaxonomy } from "../pipeline/taxonomy";
import { createHmac } from "node:crypto";
import { DAILY_ALERT_MAX, effectivePlan, hiringCardPath, kindMatchPreview, limitReachedPromo, previewJobOf, resolveLimits, type PreviewLinks } from "@ethio/shared";
import { toButtons } from "./promo";
import { startOfDayEat } from "./schedule";

const TICK_MS = 5_000;
const CLAIM_LIMIT = 100;
const PER_CHAT_GAP_MS = 400;

/** Where previews link: Mini App buttons need https; links in the text need the bot's username. */
export function previewLinks(): PreviewLinks {
  const e = env();
  return {
    app: e.WEB_APP_URL.startsWith("https://") ? e.WEB_APP_URL : null,
    bot: e.TELEGRAM_BOT_USERNAME ? `https://t.me/${e.TELEGRAM_BOT_USERNAME}` : null,
  };
}


interface Claimed {
  id: string;
  userId: string;
  jobId: string;
  mode: string;
}

/**
 * Sends due Deliveries, one card each, right away. Plans with a daily cap (free), per Addis Ababa day:
 *   the first N matches: the full card;
 *   the next ones: the same card with the apply button locked ("Subscribe to apply"), status skipped/daily_cap
 *   with the message id (the job stays locked for them in the app: readable, apply locked);
 *   locked kinds of jobs (NGO, international…): a picture preview (teased);
 * all of these together at most DAILY_ALERT_MAX messages a day. Past that, nothing is sent: rows stay
 * skipped/daily_cap (or locked) with no message, and the evening roundup (digest.ts) lists them.
 * Rows are claimed with SKIP LOCKED so a restart never double-sends.
 */
export class Sender {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private stopped = false;

  start() {
    this.stopped = false;
    this.kick();
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    while (this.busy) await new Promise((r) => setTimeout(r, 200));
  }

  kick() {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.tick();
  }

  private async tick() {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      await prisma.$executeRaw`
        UPDATE "Delivery" SET status = 'pending'
        WHERE status = 'sending' AND "scheduledFor" < now() - interval '10 minutes'`;
      const claimed = await prisma.$queryRaw<Claimed[]>`
        UPDATE "Delivery" SET status = 'sending'
        WHERE id IN (
          SELECT id FROM "Delivery"
          WHERE status = 'pending' AND "scheduledFor" <= now()
          ORDER BY "scheduledFor" ASC
          LIMIT ${CLAIM_LIMIT}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, "userId", "jobId", mode`;
      if (claimed.length) await this.sendAll(claimed);
    } catch (err) {
      log.error({ err: String(err) }, "sender tick failed");
    } finally {
      this.busy = false;
      if (!this.stopped && !this.timer) this.timer = setTimeout(() => this.kick(), TICK_MS);
    }
  }

  private async sendAll(claimed: Claimed[]) {
    const settings = await loadSettings();
    const byUser = new Map<string, Claimed[]>();
    for (const d of claimed) byUser.set(d.userId, [...(byUser.get(d.userId) ?? []), d]);

    const [users, jobs] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: [...byUser.keys()] } } }),
      prisma.job.findMany({ where: { id: { in: [...new Set(claimed.map((d) => d.jobId))] } } }),
    ]);
    const sources = new Map(
      (await prisma.source.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.primarySourceId))] } }, select: { id: true, title: true } })).map(
        (s) => [s.id, s.title],
      ),
    );
    const usersById = new Map(users.map((u) => [u.id, u]));
    const jobsById = new Map(jobs.map((j) => [j.id, j]));
    const now = new Date();
    const { prompt: taxonomy } = await loadTaxonomy();
    const fieldNames = new Map(taxonomy.fields.map((f) => [f.id, f.name]));

    for (const [userId, deliveries] of byUser) {
      const user = usersById.get(userId);
      if (!user || user.botBlockedAt || user.alertsPaused) {
        await this.finish(deliveries.map((d) => d.id), "skipped", user ? "paused_or_blocked" : "no_user");
        continue;
      }

      // Drop jobs that closed or were hidden while queued.
      const live = deliveries.filter((d) => {
        const job = jobsById.get(d.jobId);
        return job && job.status === "active" && (!job.deadline || job.deadline > now);
      });
      const dead = deliveries.filter((d) => !live.includes(d));
      if (dead.length) await this.finish(dead.map((d) => d.id), "skipped", "job_closed");

      // Daily cap (free plan): new-job alerts sent today in Addis Ababa time. The catch-up after
      // setting preferences (mode "backfill", already a short list) doesn't use it up and isn't capped:
      // someone who signs up at night still gets their new alerts the next day.
      const limits = resolveLimits(effectivePlan(user, settings, now), settings);
      let budget = Infinity;
      // Messages still allowed today (full alerts, locked alerts and NGO/international previews together).
      let messages = Infinity;
      if (limits.dailyJobCap !== null) {
        const dayStart = startOfDayEat(now);
        const [sentToday, otherToday] = await Promise.all([
          prisma.delivery.count({ where: { userId, status: "sent", mode: { not: "backfill" }, sentAt: { gte: dayStart } } }),
          prisma.delivery.count({
            where: { userId, sentAt: { gte: dayStart }, OR: [{ status: "teased" }, { status: "skipped", error: "daily_cap" }] },
          }),
        ]);
        budget = Math.max(0, limits.dailyJobCap - sentToday);
        messages = Math.max(0, Math.max(DAILY_ALERT_MAX, limits.dailyJobCap) - sentToday - otherToday);
      }
      // Most urgent first, then newest, so a capped day keeps the best ones.
      const ordered = [...live].sort((a, b) => {
        const ja = jobsById.get(a.jobId)!;
        const jb = jobsById.get(b.jobId)!;
        const da = ja.deadline?.getTime() ?? Infinity;
        const db = jb.deadline?.getTime() ?? Infinity;
        return da - db || jb.firstSeenAt.getTime() - ja.firstSeenAt.getTime();
      });
      // Kinds of jobs the plan doesn't include (NGO, UN/AU/embassy, international company, abroad): a picture
      // preview. If they upgraded since it was queued, it goes out as a normal card instead.
      const previews = ordered.filter((d) => d.mode === "locked" && !limits.premiumJobs);
      const rest = ordered.filter((d) => !previews.includes(d));
      const catchUp = rest.filter((d) => d.mode === "backfill");
      const alerts = rest.filter((d) => d.mode !== "backfill");
      const allowed = alerts.slice(0, Number.isFinite(budget) ? budget : alerts.length);
      const cards = [...catchUp, ...allowed];
      // Over the daily limit: the card with the apply button locked, while today's messages last; the rest wait
      // for the evening roundup. NGO/international previews share the same allowance (sent before these).
      let left = messages - allowed.length;
      const sentPreviews = Number.isFinite(left) ? previews.slice(0, Math.max(0, left)) : previews;
      left -= sentPreviews.length;
      const over = alerts.slice(allowed.length);
      const sentOver = Number.isFinite(left) ? over.slice(0, Math.max(0, left)) : over;
      const quietOver = over.slice(sentOver.length);
      const quietPreviews = previews.slice(sentPreviews.length);
      // This batch uses up the last of today's free alerts: say so once, with a picture and Subscribe.
      const reachesLimit = limits.dailyJobCap !== null && budget > 0 && alerts.length >= budget;

      try {
        for (const d of cards) await this.sendCard(user.telegramId, d, jobsById.get(d.jobId)!, sources, fieldNames);
        if (reachesLimit) await this.sendLimitReached(user.telegramId, limits.dailyJobCap ?? 5);
        for (const d of sentPreviews) await this.sendKindPreview(user.telegramId, d, jobsById.get(d.jobId)!);
        for (const d of sentOver) await this.sendCard(user.telegramId, d, jobsById.get(d.jobId)!, sources, fieldNames, limits.dailyJobCap ?? 5);
        // Past today's messages: no message; listed in the evening roundup and kept in the feed.
        await this.finish(quietOver.map((d) => d.id), "skipped", "daily_cap");
        if (quietPreviews.length) await prisma.delivery.updateMany({ where: { id: { in: quietPreviews.map((d) => d.id) } }, data: { status: "locked" } });
      } catch (err) {
        if (err instanceof BotBlockedError) {
          await prisma.user.update({ where: { id: userId }, data: { botBlockedAt: new Date() } });
          await prisma.delivery.updateMany({ where: { userId, status: { in: ["sending", "pending"] } }, data: { status: "skipped", error: "bot_blocked" } });
          log.info({ user: userId }, "user blocked the bot; deliveries skipped");
        } else if (err instanceof ChatNotFoundError) {
          // Can't message them until they allow it in the Mini App (or press Start); kept as matches, and re-sent
          // by the backfill once they do (the API touches their preferences then).
          await prisma.delivery.updateMany({ where: { userId, status: { in: ["sending", "pending"] } }, data: { status: "failed", error: "chat_not_found" } });
          log.info({ user: userId }, "bot can't message this user yet (chat not found); deliveries held");
        } else {
          const ids = deliveries.map((d) => d.id);
          await prisma.delivery.updateMany({ where: { id: { in: ids }, status: "sending" }, data: { status: "failed", error: String(err).slice(0, 500) } });
          log.error({ user: userId, err: String(err) }, "delivery failed");
        }
      }
    }
  }

  private async sendCard(
    chatId: bigint,
    delivery: Claimed,
    job: NonNullable<Awaited<ReturnType<typeof prisma.job.findUnique>>>,
    sources: Map<string, string>,
    fieldNames: Map<string, string>,
    /** Over today's free limit: send it with the apply button locked (recorded skipped/daily_cap). */
    lockedCap?: number,
  ) {
    const locked = lockedCap !== undefined;
    const card = buildCard(job, {
      sourceTitle: sources.get(job.primarySourceId) ?? "Telegram",
      deliveryId: delivery.id,
      fieldNames: job.fieldOfStudyIds.filter((id) => id !== "any_field").map((id) => fieldNames.get(id) ?? "").filter(Boolean),
      webAppUrl: env().WEB_APP_URL,
      publicApiUrl: env().PUBLIC_API_URL,
      // Under a picture the text is a caption (Telegram allows 1024 characters).
      maxChars: hiringImage(job) ? 1000 : undefined,
      locked: locked ? { dailyCap: lockedCap } : undefined,
    });
    const image = hiringImage(job);
    const messageId = image
      ? await sendPhoto(chatId, image, card.text, { buttons: card.buttons })
      : await sendMessage(chatId, card.text, { buttons: card.buttons });
    await prisma.delivery.update({
      where: { id: delivery.id },
      data: locked
        ? { status: "skipped", error: "daily_cap", sentAt: new Date(), tgMessageId: BigInt(messageId) }
        : { status: "sent", sentAt: new Date(), tgMessageId: BigInt(messageId) },
    });
    await new Promise((r) => setTimeout(r, PER_CHAT_GAP_MS));
  }

  /** A locked kind of job: picture preview with Subscribe to see details. Stays locked in the feed ("teased"). */
  private async sendKindPreview(chatId: bigint, delivery: Claimed, job: Job) {
    const msg = kindMatchPreview({ ...previewJobOf(job), employerType: job.employerType, isOverseas: job.isOverseas }, previewLinks());
    const messageId = await sendPhoto(chatId, msg.image, msg.caption, { buttons: msg.buttons });
    await prisma.delivery.update({ where: { id: delivery.id }, data: { status: "teased", sentAt: new Date(), tgMessageId: BigInt(messageId) } });
    await new Promise((r) => setTimeout(r, PER_CHAT_GAP_MS));
  }

  /** "You've had today's 5 free alerts": the next matches come with the apply button locked; Subscribe. */
  private async sendLimitReached(chatId: bigint, dailyCap: number) {
    const m = limitReachedPromo(dailyCap);
    const base = env().WEB_APP_URL.startsWith("https://") ? env().WEB_APP_URL : null;
    await sendPhoto(chatId, m.image, m.caption, { buttons: base ? toButtons(m, base) : undefined });
    await new Promise((r) => setTimeout(r, PER_CHAT_GAP_MS));
  }

  private async finish(ids: string[], status: "skipped" | "failed", error: string) {
    if (ids.length) await prisma.delivery.updateMany({ where: { id: { in: ids } }, data: { status, error } });
  }
}

/** The paid-plan picture for NGO, UN/AU, embassy, international company and abroad jobs; null = plain text (other jobs, or no CARD_SIGNING_SECRET). */
function hiringImage(job: Job): string | null {
  const secret = env().CARD_SIGNING_SECRET;
  return secret ? hiringCardPath(job, (v) => createHmac("sha256", secret).update(v).digest("hex").slice(0, 32)) : null;
}
