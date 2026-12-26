import { Prisma } from "@ethio/db";
import { createHmac } from "node:crypto";
import {
  closingSlide,
  COVER_STYLES,
  coverSalary,
  coverSlide,
  DAILY_PICK_GROUPS,
  DAILY_PICK_SET_NAME,
  DEFAULT_COVER_MIN_SALARY,
  endSlidePath,
  isUnnamedEmployer,
  pickSlidePhotos,
  slideJobProblem,
  slidePhotoBank,
  slidePost,
  slideTexts,
  type CoverStyle,
  type SavedSlidePhoto,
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
 * Daily TikTok slides (Admin → TikTok slides): every admin (ADMIN_TELEGRAM_IDS) gets two posts, top paying jobs and top
 * NGO / international jobs, each at its own time (`dailyPickTimes`, Addis Ababa): one album of files in posting order
 * (opening, one slide per job, closing), then the title and caption to paste, then notes for the admin (see
 * @ethio/shared daily-picks.ts and slide-kit.ts). Nothing is posted to TikTok.
 * The admin page can ask for one post now (Setting `dailyPicksRequest`, picked up within a minute, sent to that admin
 * only): the last post's jobs again with new photos and wording, or other jobs (those count as featured).
 * State is the Setting row `dailyPicksState` (the day each set went out, featured jobs, each set's last jobs, when each
 * photo was last used), so a restart never sends twice and a job is never in two scheduled sets.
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
  /** Each set's last post, for "same jobs, new photos and text". */
  last?: Partial<Record<DailyPickGroup, { day: string; ids: string[] }>>;
  /** Photo id → when it was last on a delivered post. */
  photos?: Record<string, string>;
  /** Posts made so far: picks the next wording. */
  turn?: number;
}
interface Request {
  at: string;
  chatId: string;
  group?: DailyPickGroup;
  style?: CoverStyle;
  jobs?: "same" | "new";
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

      // A post an admin asked for: that admin only, any time, doesn't count as the day's set.
      const req = await readSetting<Request>(REQUEST_KEY);
      if (req?.at && req.at !== state.lastRequestAt && /^\d+$/.test(req.chatId)) {
        state.lastRequestAt = req.at;
        await writeState(state);
        await this.sendTo([BigInt(req.chatId)], now, state, {
          sets: DAILY_PICK_GROUPS.filter((g) => !req.group || g === req.group),
          style: COVER_STYLES.find((s) => s === req.style) ?? "auto",
          jobs: req.jobs === "new" ? "new" : "same",
        });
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
      await this.sendTo(admins, now, claimed, { sets: due, style: "auto", jobs: "scheduled" });
    } catch (err) {
      log.error({ error: String(err) }, "daily picks run failed");
    } finally {
      this.busy = false;
    }
  }

  /**
   * Makes and sends each set's post, and saves what it used (jobs, photos, wording) in `state`.
   * jobs: scheduled = the day's post (featured from now on); same = today's last post again, or a first one that
   * doesn't count yet; new = other jobs than the last post's (featured from now on).
   */
  private async sendTo(
    chats: bigint[],
    now: Date,
    state: State,
    opts: { sets: readonly DailyPickGroup[]; style: CoverStyle; jobs: "scheduled" | "same" | "new" },
  ): Promise<void> {
    const tell = async (text: string) => {
      for (const chat of chats) await sendMessage(chat, text).catch(() => undefined);
    };
    const secret = env().CARD_SIGNING_SECRET;
    if (!secret) return tell("<b>Daily TikTok slides</b>\n\nCARD_SIGNING_SECRET isn't set on the worker.");
    const sign = (v: string) => createHmac("sha256", secret).update(v).digest("hex").slice(0, 32);

    const since = new Date(now.getTime() - LOOKBACK_MS);
    const today = eatDay(now);
    const [jobs, views, fields, saved, settings] = await Promise.all([
      prisma.job.findMany({ where: { status: "active", firstSeenAt: { gte: since } } }),
      prisma.userEvent.groupBy({ by: ["jobId"], where: { kind: "job_view", createdAt: { gte: since }, jobId: { not: null } }, _count: true }),
      prisma.jobFunction.findMany({ select: { id: true, name: true } }),
      readSetting<SavedSlidePhoto[]>("slidePhotos"),
      loadSettings(),
    ]);
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const viewCount = new Map(views.map((v) => [v.jobId!, v._count]));
    const bank = slidePhotoBank(saved);
    const texts = slideTexts(settings.dailyPicks.texts);
    const base = env().WEB_APP_URL.replace(/\/$/, "");

    for (const g of opts.sets) {
      const name = esc(DAILY_PICK_SET_NAME[g]);
      const last = state.last?.[g];
      const again = opts.jobs === "same" && last?.day === today ? last.ids.flatMap((id) => byId.get(id) ?? []) : [];
      const exclude = new Set([...(state.featured ?? []).flatMap((f) => f.ids), ...(opts.jobs === "new" ? (last?.ids ?? []) : [])]);
      const groups = pickDailyJobs(jobs, { now, exclude, views: viewCount });
      const picked = again.length ? again : groups[g].map((id) => byId.get(id)!);
      const skipped = again.length ? [] : groups.skipped[g].map((id) => byId.get(id)!);
      const line = (j: (typeof jobs)[number], note = "") => `• <a href="${base}/app/jobs/${j.id}">${esc(j.title)}</a>${j.company ? ` · ${esc(j.company)}` : ""}${note}`;
      const skippedText = skipped.length
        ? `<b>Skipped, check by hand</b>\n${skipped.map((j) => line(j, slideJobProblem(j, now) === "odd_pay" ? ": pay looks too high and no employer is named" : ": closes in under 2 days")).join("\n")}`
        : null;
      if (!picked.length) {
        await tell([`<b>${name}</b>`, "No jobs for this set from the last 48 hours that weren't used before.", skippedText].filter(Boolean).join("\n\n"));
        continue;
      }

      const salary = coverSalary(g, picked, opts.style, settings.dailyPicks.coverMinSalary ?? DEFAULT_COVER_MIN_SALARY);
      const photos = pickSlidePhotos(bank, state.photos ?? {}, now);
      const turn = state.turn ?? 0;
      const slides = [
        endSlidePath(coverSlide(g, salary, photos.cover, texts, now), sign),
        ...picked.map((j) => dailySlidePath(dailySlide(j, g), sign)),
        endSlidePath(closingSlide(photos.closing, texts), sign),
      ];
      const post = slidePost(g, picked, { salary, texts, turn, now, fields: new Map(fields.map((f) => [f.id, f.name])) });
      const unnamed = picked.filter(isUnnamedEmployer);
      const notes = [
        `<b>Jobs on these slides</b>\n${picked.map((j) => line(j)).join("\n")}`,
        unnamed.length ? `<b>No employer named, please check</b>\n${unnamed.map((j) => line(j)).join("\n")}` : null,
        skippedText,
        photos.short ? "Photos are repeating within 5 days. Add more in Admin → TikTok slides." : null,
        "TikTok ላይ ሲለጥፉ Disclose post content → Your brand ያብሩ።",
      ].filter(Boolean);

      let delivered = false;
      for (const chat of chats) {
        try {
          await sendAlbum(chat, slides, { asFiles: true }); // files, so Telegram doesn't compress them
          delivered = true;
          await sendMessage(chat, `<b>${name}</b>\n\nTitle\n<pre>${esc(post.title)}</pre>\n\nCaption\n<pre>${esc(post.caption)}</pre>`);
          await sendMessage(chat, notes.join("\n\n"));
        } catch (err) {
          log.warn({ chat: chat.toString(), set: g, error: String(err) }, "daily picks send failed");
          await sendMessage(chat, `${name} couldn't be made: ${esc(String(err)).slice(0, 300)}`).catch(() => undefined);
        }
      }
      if (!delivered) continue;

      const ids = picked.map((j) => j.id);
      state.last = { ...state.last, [g]: { day: today, ids } };
      state.turn = turn + 1;
      state.photos = { ...state.photos };
      for (const p of [photos.cover, photos.closing]) if (p) state.photos[p.id] = now.toISOString();
      if (opts.jobs !== "same") {
        const oldest = eatDay(new Date(now.getTime() - KEEP_FEATURED_DAYS * 24 * 3_600_000));
        state.featured = [...(state.featured ?? []).filter((f) => f.day >= oldest), { day: today, ids }];
      }
      await writeState(state);
      log.info({ chats: chats.length, set: g, jobs: ids.length, salary }, "daily picks sent");
    }
  }
}
