import { Prisma } from "@ethio/db";
import { createHmac } from "node:crypto";
import {
  DAILY_PICK_GROUPS,
  DAILY_PICK_SET_NAME,
  dailyPicksCaption,
  dailySlide,
  dailySlidePath,
  dailyPickTimes,
  minutesOfDay,
  pickDailyJobs,
  type DailyPickGroup,
  startOfDayEat,
} from "@ethio/shared";
import { prisma } from "../db";
import { env } from "../env";
import { log } from "../log";
import { sendAlbum, sendMessage } from "../delivery/bot-api";
import { loadSettings } from "../delivery/matcher";

/**
 * Daily TikTok slides (Admin → Settings → Daily TikTok slides): every admin (ADMIN_TELEGRAM_IDS) gets two albums of
 * files, top paying jobs and top NGO / international jobs, each at its own time (`dailyPickTimes`, Addis Ababa), one
 * job per slide (see @ethio/shared daily-picks.ts), each followed by its caption to paste and the jobs used.
 * "Send me today's slides now" (Admin → Settings) leaves a request (Setting `dailyPicksRequest`) that this picks up
 * within a minute and sends both sets to that admin only (they don't count as featured). State (the day each set last
 * went out, the jobs scheduled sets used) is the Setting row `dailyPicksState`, so a restart never sends twice and
 * a job is never in two scheduled sets.
 */

const CHECK_MS = 60_000;
/** Jobs first seen this long ago at most. */
const LOOKBACK_MS = 48 * 3_600_000;
/** Featured jobs are remembered this many days: longer than the look-back, so none is ever featured twice. */
const KEEP_FEATURED_DAYS = 5;
const STATE_KEY = "dailyPicksState";
const REQUEST_KEY = "dailyPicksRequest";

interface State {
  /** Old single schedule: the Addis Ababa day (YYYY-MM-DD) both sets last went out. */
  lastDay?: string;
  /** The Addis Ababa day each set last went out on its schedule. */
  sent?: Partial<Record<DailyPickGroup, string>>;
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
      const eat = new Date(now.getTime() + 3 * 3_600_000);
      const minutes = eat.getUTCHours() * 60 + eat.getUTCMinutes();
      const times = dailyPickTimes(settings.dailyPicks);
      const due = DAILY_PICK_GROUPS.filter((g) => state.sent?.[g] !== today && state.lastDay !== today && minutes >= minutesOfDay(times[g]));
      if (!due.length) return;
      const admins = env().ADMIN_TELEGRAM_IDS.map((id) => BigInt(id));
      // Claimed first: a crash mid-send never sends a set twice in a day.
      const claimed: State = { ...state, sent: { ...state.sent, ...Object.fromEntries(due.map((g) => [g, today])) } };
      await writeState(claimed);
      if (!admins.length) {
        log.warn("daily picks: no ADMIN_TELEGRAM_IDS to send to");
        return;
      }
      await this.sendTo(admins, now, claimed, true, due);
    } catch (err) {
      log.error({ error: String(err) }, "daily picks run failed");
    } finally {
      this.busy = false;
    }
  }

  /** Picks the jobs and sends each set's album, caption and job list. `record` = remember them as featured (a scheduled send). */
  private async sendTo(chats: bigint[], now: Date, state: State, record: boolean, sets: readonly DailyPickGroup[] = DAILY_PICK_GROUPS): Promise<void> {
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const exclude = new Set((state.featured ?? []).flatMap((f) => f.ids));

    const [jobs, views] = await Promise.all([
      prisma.job.findMany({ where: { status: "active", firstSeenAt: { gte: since } } }),
      prisma.userEvent.groupBy({ by: ["jobId"], where: { kind: "job_view", createdAt: { gte: since }, jobId: { not: null } }, _count: true }),
    ]);
    const groups = pickDailyJobs(jobs, { now, exclude, views: new Map(views.map((v) => [v.jobId!, v._count])) });
    const total = sets.reduce((a, g) => a + groups[g].length, 0);

    const secret = env().CARD_SIGNING_SECRET;
    if (total === 0 || !secret) {
      const why = !secret ? "CARD_SIGNING_SECRET isn't set on the worker." : "No jobs to feature from the last 48 hours that weren't featured before.";
      for (const chat of chats) await sendMessage(chat, `<b>Daily TikTok slides</b>\n\n${why}`).catch(() => undefined);
      return;
    }
    const sign = (v: string) => createHmac("sha256", secret).update(v).digest("hex").slice(0, 32);
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const base = env().WEB_APP_URL.replace(/\/$/, "");

    for (const g of sets) {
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
      const ids = sets.flatMap((g) => groups[g]);
      const oldest = eatDay(new Date(now.getTime() - KEEP_FEATURED_DAYS * 24 * 3_600_000));
      const featured = [...(state.featured ?? []).filter((f) => f.day >= oldest), { day, ids }];
      await writeState({ ...state, featured });
    }
  }
}
