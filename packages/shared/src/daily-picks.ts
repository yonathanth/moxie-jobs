import { isPremiumJob } from "./enums";
import { monthlySalaryEtb } from "./jobs";

/**
 * Daily TikTok slideshow (worker `content/daily-picks.ts`, Admin → Settings → Daily TikTok slides): the best jobs
 * of the last 24 hours, picked here, drawn by the web app at /og/slide/<kind> (vertical 1080×1920) and sent to
 * every admin as a Telegram album at `settings.dailyPicks.hourEat` (default 16:00 Addis), plus a caption.
 *
 *   cover · NGO & international (4) · open to many: little experience / common degrees / remote (4) ·
 *   highest stated pay (4) · closing call to action
 *
 * Copy is in Amharic; job titles stay as posted (usually English). NGO/international jobs never name the
 * employer (the public job data hides it) and no slide shows how to apply: that's in the bot.
 */

export const DAILY_PICK_GROUPS = ["intl", "open", "pay"] as const;
export type DailyPickGroup = (typeof DAILY_PICK_GROUPS)[number];
export const JOBS_PER_SLIDE = 4;

/** What the picker needs from a job (a Prisma Job row has all of it). */
export interface PickableJob {
  id: string;
  title: string;
  professionId: string | null;
  functionId: string | null;
  fieldOfStudyIds: string[];
  educationLevel: string | null;
  experienceMin: number | null;
  workMode: string | null;
  employerType: string | null;
  isOverseas: boolean;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  deadline: Date | null;
  summary: string | null;
  qualityFlags: string[];
  firstSeenAt: Date;
}

const DAY = 24 * 3_600_000;
/** Above this a stated monthly salary is almost certainly a misread (annual, a budget…): not shown as "high pay". */
const MAX_SANE_MONTHLY_ETB = 1_000_000;
const MIN_HIGH_PAY_ETB = 8_000;

/** Shared quality: complete, not closing tomorrow, readable title, interest in the app. */
function base(j: PickableJob, views: number, now: Date): number {
  let s = 0;
  if (j.summary && j.summary.length > 60) s += 1;
  if (j.deadline) {
    const left = j.deadline.getTime() - now.getTime();
    if (left < 2 * DAY) s -= 3; // people need time to apply after seeing it
    else s += 1;
  }
  if (j.title.length > 70) s -= 1;
  if (j.qualityFlags.includes("partial")) s -= 2;
  return s + Math.min(3, views * 0.3);
}

const lowEducation = (e: string | null) => e === null || ["none", "certificate", "tvet", "diploma", "bachelor"].includes(e);
const anyField = (ids: string[]) => ids.length === 0 || ids.includes("any_field");

/** Open to many people: little or no experience, a common degree (or any field), or remote. */
export function isOpenToMany(j: PickableJob): boolean {
  const remote = j.workMode === "remote" || j.workMode === "hybrid";
  const easy = (j.experienceMin === null || j.experienceMin <= 1) && lowEducation(j.educationLevel) && anyField(j.fieldOfStudyIds);
  return remote || easy;
}

/** Highest-first variety: at most `perFunction` jobs from one category, never the same role twice. */
function choose(scored: { j: PickableJob; s: number }[], n: number, perFunction = 2): PickableJob[] {
  const out: PickableJob[] = [];
  const fn = new Map<string, number>();
  const roles = new Set<string>();
  for (const { j } of scored.sort((a, b) => b.s - a.s)) {
    if (out.length >= n) break;
    const f = j.functionId ?? "?";
    if ((fn.get(f) ?? 0) >= perFunction) continue;
    if (j.professionId && roles.has(j.professionId)) continue;
    out.push(j);
    fn.set(f, (fn.get(f) ?? 0) + 1);
    if (j.professionId) roles.add(j.professionId);
  }
  return out;
}

/**
 * Picks up to 4 jobs per group, each job in one group only. `exclude` = jobs featured in the last days;
 * `views` = job views in the app (tiebreaker). Jobs must still be open.
 */
export function pickDailyJobs(
  jobs: PickableJob[],
  opts: { now: Date; exclude?: Set<string>; views?: Map<string, number>; perSlide?: number },
): Record<DailyPickGroup, string[]> {
  const n = opts.perSlide ?? JOBS_PER_SLIDE;
  const open = jobs.filter(
    (j) => !opts.exclude?.has(j.id) && !j.qualityFlags.includes("unpaid") && (!j.deadline || j.deadline.getTime() > opts.now.getTime()),
  );
  const v = (j: PickableJob) => opts.views?.get(j.id) ?? 0;
  const used = new Set<string>();

  const intl = choose(
    open
      .filter((j) => isPremiumJob(j))
      .map((j) => ({ j, s: base(j, v(j), opts.now) + (j.employerType === "international_org" || j.employerType === "embassy" ? 1 : 0) })),
    n,
  );
  intl.forEach((j) => used.add(j.id));

  const pay = choose(
    open
      .filter((j) => !used.has(j.id) && !isPremiumJob(j))
      .flatMap((j) => {
        const m = monthlySalaryEtb(j);
        return m !== null && m >= MIN_HIGH_PAY_ETB && m <= MAX_SANE_MONTHLY_ETB ? [{ j, s: m / 1000 + base(j, v(j), opts.now) }] : [];
      }),
    n,
  );
  pay.forEach((j) => used.add(j.id));

  const openToMany = choose(
    open
      .filter((j) => !used.has(j.id) && !isPremiumJob(j) && isOpenToMany(j))
      .map((j) => ({
        j,
        s: base(j, v(j), opts.now) + (j.experienceMin === 0 ? 2 : j.experienceMin === null ? 0.5 : 1) + (j.workMode === "remote" ? 1.5 : 0),
      })),
    n,
  );

  return { intl: intl.map((j) => j.id), open: openToMany.map((j) => j.id), pay: pay.map((j) => j.id) };
}

/* ---------- Slides and caption ---------- */

/** Ethiopic text on the slides (reviewed by a native speaker before relying on it). */
export const DAILY_PICKS_COPY = {
  coverTitle: "የዛሬ ምርጥ ስራዎች",
  coverSub: "ባለፉት 24 ሰዓታት የወጡ ምርጥ የስራ ማስታወቂያዎች",
  groups: {
    intl: { title: "NGO እና ዓለም አቀፍ ድርጅቶች", sub: "ቀጣሪው በGursha Jobs ላይ ይታያል" },
    open: { title: "ብዙ ልምድ የማይጠይቁ ስራዎች", sub: "ለአዲስ ምሩቃን፣ የተለመዱ የትምህርት ዘርፎች እና በርቀት የሚሰሩ" },
    pay: { title: "ከፍተኛ ደሞዝ ያላቸው ስራዎች", sub: "ደሞዙ በማስታወቂያው ላይ የተገለጸ" },
  } satisfies Record<DailyPickGroup, { title: string; sub: string }>,
  deadline: "የመጨረሻ ቀን",
  salary: "ደሞዝ",
  ctaTitle: "እነዚህን ስራዎች ልክ እንደወጡ በቴሌግራም ያግኙ",
  ctaSub: "ለእርስዎ የሚስማሙ ስራዎች፣ ሙሉ መረጃ እና እንዴት እንደሚያመለክቱ",
  ctaButton: "በነፃ ይጀምሩ",
} as const;

/** Slide picture paths (web), in order. Groups with no jobs are left out. */
export function dailyPickSlides(groups: Record<DailyPickGroup, string[]>, date: Date): string[] {
  const total = DAILY_PICK_GROUPS.reduce((a, g) => a + groups[g].length, 0);
  const day = date.toISOString().slice(0, 10);
  return [
    `/og/slide/cover?n=${total}&d=${day}`,
    ...DAILY_PICK_GROUPS.filter((g) => groups[g].length > 0).map((g) => `/og/slide/${g}?ids=${groups[g].join(",")}`),
    "/og/slide/cta",
  ];
}

/** The TikTok caption: Amharic line, the bot, hashtags. */
export function dailyPicksCaption(total: number, botUsername: string | null): string {
  return [
    `የዛሬ ${total} ምርጥ ስራዎች በኢትዮጵያ`,
    "ሙሉ መረጃ እና እንዴት እንደሚያመለክቱ: ቴሌግራም ላይ Gursha Jobs" + (botUsername ? ` (@${botUsername})` : ""),
    "",
    "#ስራ #ክፍትየስራቦታ #jobsinethiopia #ethiopia #vacancy #addisababa #ngojobs #GurshaJobs",
  ].join("\n");
}
