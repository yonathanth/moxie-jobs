import { Prisma } from "@ethio/db";
import { createHmac } from "node:crypto";
import {
  DAILY_PICK_GROUPS,
  DAILY_PICK_SET_NAME,
  dailyPicksCaption,
  dailySlide,
  dailySlidePath,
  pickDailyJobs,
  startOfDayEat,
} from "@ethio/shared";
import { prisma } from "../db";
import { env } from "../env";
import { log } from "../log";
import { sendAlbum, sendMessage } from "../delivery/bot-api";
import { loadSettings } from "../delivery/matcher";

/**
 * Daily TikTok slides (Admin → Settings → Daily TikTok slides): at `settings.dailyPicks.hourEat` (default 16:00
 * Addis) every admin (ADMIN_TELEGRAM_IDS) gets two albums, top paying jobs and top NGO / international jobs, one job
 * per slide (see @ethio/shared daily-picks.ts), each followed by its caption to paste and the jobs used.
 * "Send me today's slides now" (Admin → Settings) leaves a request (Setting `dailyPicksRequest`) that this picks up
 * within a minute and sends to that admin only. State (last day sent, jobs featured lately) is the Setting row
 * `dailyPicksState`, so a restart never sends twice and a job isn't featured two days running.
 */

const CHECK_MS = 60_000;
const LOOKBACK_MS = 24 * 3_600_000;
/** Jobs featured in the last this-many days aren't featured again. */
const NO_REPEAT_DAYS = 2;
const STATE_KEY = "dailyPicksState";
const REQUEST_KEY = "dailyPicksRequest";

interface State {
  /** Addis Ababa day (YYYY-MM-DD) the scheduled set last went out. */
  lastDay?: string;
  /** The last send-now request handled (its `at`). */
  lastRequestAt?: string;
  featured?: { day: string; ids: string[] }[];
}
interface Request {
  at: string;
  chatId: string;
}

const eatDay = (d: Date) => new Date(startOfDayEat(d).getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function readSetting<T>(key: string): Promise<T | null> {
  const row = await prisma.setting.findUnique({ where: { key } });
  return (row?.value as T | undefined) ?? null;
}
async function writeState(state: State): Promise<void> {
  const value = state as unknown as Prisma.InputJsonValue;
  await prisma.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value }, update: { value } });
}

export class DailyPicks {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  start() {
    void this.run();
    this.timer = setInterval(() => void this.run(), CHECK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const state = (await readSetting<State>(STATE_KEY)) ?? {};

      // "Send me today's slides now": that admin only, any time, doesn't count as the day's set.
      const req = await readSetting<Request>(REQUEST_KEY);
      if (req?.at && req.at !== state.lastRequestAt && /^\d+$/.test(req.chatId)) {
        await writeState({ ...state, lastRequestAt: req.at });
        await this.sendTo([BigInt(req.chatId)], now, state, false);
        state.lastRequestAt = req.at;
      }

      const settings = await loadSettings();
      if (!settings.dailyPicks.enabled) return;
      const today = eatDay(now);
      const hourEat = new Date(now.getTime() + 3 * 3_600_000).getUTCHours();
      if (hourEat < settings.dailyPicks.hourEat || state.lastDay === today) return;
      const admins = env().ADMIN_TELEGRAM_IDS.map((id) => BigInt(id));
      // Claimed first: a crash mid-send never sends the day's set twice.
      await writeState({ ...state, lastDay: today });
      if (!admins.length) {
        log.warn("daily picks: no ADMIN_TELEGRAM_IDS to send to");
        return;
      }
      await this.sendTo(admins, now, { ...state, lastDay: today }, true);
    } catch (err) {
      log.error({ error: String(err) }, "daily picks run failed");
    } finally {
      this.busy = false;
    }
  }

  /** Picks today's jobs and sends the album, caption and job list. `record` = remember them as featured (the day's set). */
  private async sendTo(chats: bigint[], now: Date, state: State, record: boolean): Promise<void> {
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const recentDays = new Set(Array.from({ length: NO_REPEAT_DAYS }, (_, i) => eatDay(new Date(now.getTime() - (i + 1) * 24 * 3_600_000))));
    const exclude = new Set((state.featured ?? []).filter((f) => recentDays.has(f.day)).flatMap((f) => f.ids));

    const [jobs, views] = await Promise.all([
      prisma.job.findMany({ where: { status: "active", firstSeenAt: { gte: since } } }),
      prisma.userEvent.groupBy({ by: ["jobId"], where: { kind: "job_view", createdAt: { gte: since }, jobId: { not: null } }, _count: true }),
    ]);
    const groups = pickDailyJobs(jobs, { now, exclude, views: new Map(views.map((v) => [v.jobId!, v._count])) });
    const total = DAILY_PICK_GROUPS.reduce((a, g) => a + groups[g].length, 0);

    const secret = env().CARD_SIGNING_SECRET;
    if (total === 0 || !secret) {
      const why = !secret ? "CARD_SIGNING_SECRET isn't set on the worker." : "No jobs to feature from the last 24 hours.";
      for (const chat of chats) await sendMessage(chat, `<b>Daily TikTok slides</b>\n\n${why}`).catch(() => undefined);
      return;
    }
    const sign = (v: string) => createHmac("sha256", secret).update(v).digest("hex").slice(0, 32);
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const base = env().WEB_APP_URL.replace(/\/$/, "");

    for (const g of DAILY_PICK_GROUPS) {
      const picked = groups[g].map((id) => byId.get(id)!);
      if (!picked.length) {
        for (const chat of chats) await sendMessage(chat, `<b>${esc(DAILY_PICK_SET_NAME[g])}</b>\n\nNo jobs for this set today.`).catch(() => undefined);
        continue;
      }
      const slides = picked.map((j) => dailySlidePath(dailySlide(j, g), sign));
      const list = picked.map((j) => `• <a href="${base}/app/jobs/${j.id}">${esc(j.title)}</a>${j.company ? ` · ${esc(j.company)}` : ""}`).join("\n");
      const caption = dailyPicksCaption(g, env().TELEGRAM_BOT_USERNAME ?? null);
      for (const chat of chats) {
        try {
          await sendAlbum(chat, slides, { asFiles: true }); // files: full quality for TikTok
          await sendMessage(chat, `<b>${esc(DAILY_PICK_SET_NAME[g])}: caption to paste</b>\n\n${esc(caption)}`);
          await sendMessage(chat, `<b>Jobs on these slides</b>\n\n${list}`);
        } catch (err) {
          log.warn({ chat: chat.toString(), set: g, error: String(err) }, "daily picks send failed");
          await sendMessage(chat, `${esc(DAILY_PICK_SET_NAME[g])} couldn't be made: ${esc(String(err)).slice(0, 300)}`).catch(() => undefined);
        }
      }
    }
    log.info({ chats: chats.length, jobs: total }, "daily picks sent");

    if (record) {
      const day = eatDay(now);
      const ids = DAILY_PICK_GROUPS.flatMap((g) => groups[g]);
      const featured = [...(state.featured ?? []).filter((f) => f.day !== day).slice(-6), { day, ids }];
      await writeState({ ...state, featured });
    }
  }
}
