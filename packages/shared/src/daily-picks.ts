import { isPremiumJob } from "./enums";
import { employerLabel, locationText, monthlySalaryEtb, salaryText } from "./jobs";
import { slideJobProblem, type EndSlide } from "./slide-kit";

/**
 * Daily TikTok slideshows (worker `content/daily-picks.ts`, Admin → TikTok slides): two sets a day, each sent to every
 * admin as a Telegram album of files at its own time (`dailyPickTimes`), plus a title and caption. Jobs first seen in the
 * last 48 hours that no earlier scheduled set used:
 *
 *   pay   the highest stated pay of the last 24 hours (3 jobs)
 *   intl  NGO, international organization, embassy and international company jobs (3 jobs, employer named)
 *
 * One job per slide (vertical 1080×1920, `/og/slide/job`): the title and one point (the pay, or the employer) over
 * the set's background photo (uploaded in the admin), then the job as its card looks in the app.
 * The opening and closing slides, title and caption are in slide-kit.ts; no slide shows how to apply (that's in the bot).
 * The "open to many" set (little experience, common degrees, remote) is on hold.
 */

export const DAILY_PICK_GROUPS = ["pay", "intl"] as const;
export type DailyPickGroup = (typeof DAILY_PICK_GROUPS)[number];
export const JOBS_PER_SET = 3;

/** What the picker and the slide need from a job (a Prisma Job row has all of it). */
export interface PickableJob {
  id: string;
  title: string;
  company: string | null;
  professionId: string | null;
  functionId: string | null;
  fieldOfStudyIds: string[];
  educationLevel: string | null;
  experienceMin: number | null;
  workMode: string | null;
  employerType: string | null;
  isOverseas: boolean;
  country: string | null;
  locationIds: string[];
  locationRaw: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  salaryRaw: string | null;
  deadline: Date | null;
  summary: string | null;
  qualityFlags: string[];
  firstSeenAt: Date;
}

const DAY = 24 * 3_600_000;
/** Above this a stated monthly salary is almost certainly a misread (annual, a budget…): not shown as "high pay". */
const MAX_SANE_MONTHLY_ETB = 1_000_000;
const MIN_HIGH_PAY_ETB = 8_000;
/** Pay text that isn't a regular salary, even when extraction called it monthly. */
const NOT_A_SALARY = /one[\s-]?time|one[\s-]?off|per\s+(project|task|session|hour|day)|hourly|daily|lump\s*sum/i;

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

/** Highest-first variety: at most `perFunction` jobs from one category, never the same role or employer twice. */
function choose(scored: { j: PickableJob; s: number }[], n: number, perFunction = 2): PickableJob[] {
  const out: PickableJob[] = [];
  const fn = new Map<string, number>();
  const roles = new Set<string>();
  const employers = new Set<string>();
  for (const { j } of scored.sort((a, b) => b.s - a.s)) {
    if (out.length >= n) break;
    const f = j.functionId ?? "?";
    if ((fn.get(f) ?? 0) >= perFunction) continue;
    if (j.professionId && roles.has(j.professionId)) continue;
    const employer = j.company?.trim().toLowerCase();
    if (employer && employers.has(employer)) continue;
    out.push(j);
    if (employer) employers.add(employer);
    fn.set(f, (fn.get(f) ?? 0) + 1);
    if (j.professionId) roles.add(j.professionId);
  }
  return out;
}

/**
 * Picks up to 3 jobs per set, each job in one set only. `exclude` = jobs featured in the last days;
 * `views` = job views in the app (tiebreaker). Jobs must still be open; one job per employer. NGO and
 * international jobs need a named employer (the slide shows it); NGOs, international organizations and embassies
 * come before international companies. Pay is a monthly or yearly salary, highest first. Jobs that close within 2 days
 * or whose pay looks wrong (`slideJobProblem`) are left out; `skipped` lists those that would have been picked.
 */
export function pickDailyJobs(
  jobs: PickableJob[],
  opts: { now: Date; exclude?: Set<string>; views?: Map<string, number>; perSet?: number },
): Record<DailyPickGroup, string[]> & { skipped: Record<DailyPickGroup, string[]> } {
  const n = opts.perSet ?? JOBS_PER_SET;
  const wanted = jobs.filter(
    (j) => !opts.exclude?.has(j.id) && !j.qualityFlags.includes("unpaid") && (!j.deadline || j.deadline.getTime() > opts.now.getTime()),
  );
  const v = (j: PickableJob) => opts.views?.get(j.id) ?? 0;
  const pick = (open: PickableJob[]) => {
    const intl = choose(
      open
        .filter((j) => isPremiumJob(j) && !!j.company?.trim())
        .map((j) => ({ j, s: base(j, v(j), opts.now) + (j.employerType === "ngo" || j.employerType === "international_org" || j.employerType === "embassy" ? 3 : 0) })),
      n,
    );
    const used = new Set(intl.map((j) => j.id));

    const pay = choose(
      open
        // A salary: monthly or yearly only (hourly, daily and one-off amounts aren't "pay" people compare).
        .filter(
          (j) =>
            !used.has(j.id) &&
            !isPremiumJob(j) &&
            (j.salaryPeriod === null || j.salaryPeriod === "month" || j.salaryPeriod === "year") &&
            !NOT_A_SALARY.test(j.salaryRaw ?? ""),
        )
        .flatMap((j) => {
          const m = monthlySalaryEtb(j);
          return m !== null && m >= MIN_HIGH_PAY_ETB && m <= MAX_SANE_MONTHLY_ETB ? [{ j, s: m / 1000 + base(j, v(j), opts.now) }] : [];
        }),
      n,
    );

    pay.sort((a, b) => monthlySalaryEtb(b)! - monthlySalaryEtb(a)!);
    return { pay: pay.map((j) => j.id), intl: intl.map((j) => j.id) };
  };

  const fine = new Set(wanted.filter((j) => !slideJobProblem(j, opts.now)).map((j) => j.id));
  const all = pick(wanted);
  const left = (ids: string[]) => ids.filter((id) => !fine.has(id));
  return { ...pick(wanted.filter((j) => fine.has(j.id))), skipped: { pay: left(all.pay), intl: left(all.intl) } };
}

/* ---------- One slide per job ---------- */

/** Everything the slide prints, carried (signed) in its link, so the slide can name the employer of an NGO job. */
export interface DailySlide {
  g: DailyPickGroup;
  title: string;
  /** The one point under the title: the pay, or who is hiring. */
  point: string | null;
  company: string | null;
  employer: string | null;
  summary: string | null;
  location: string | null;
  deadline: string | null;
  posted: string;
  fn: string | null;
}

const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);
// Both Node and browsers have these; this package's lib settings don't declare them.
declare const btoa: (data: string) => string;
declare const atob: (data: string) => string;
/** base64url of UTF-8 text, without Buffer (this package also runs in the browser). */
const b64 = (text: string) => btoa(unescape(encodeURIComponent(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (p: string) => decodeURIComponent(escape(atob(p.replace(/-/g, "+").replace(/_/g, "/"))));

/** The slide's point: the pay as posted ("45,000 ETB per month"), or "<n> Br a month" when only the figure is known. */
function payPoint(j: PickableJob): string | null {
  let raw = salaryText(j.salaryRaw)?.trim();
  if (raw) {
    if (!/etb|birr|\bbr\b|ብር/i.test(raw)) raw = `${raw} ETB`;
    if (!/month|year|annual|ወር|ዓመት/i.test(raw)) raw = `${raw} ${j.salaryPeriod === "year" ? "a year" : "a month"}`;
    return clip(raw, 44);
  }
  const m = monthlySalaryEtb(j);
  return m ? `${m.toLocaleString("en-US")} Br a month` : null;
}

export function dailySlide(j: PickableJob, g: DailyPickGroup): DailySlide {
  return {
    g,
    title: clip(j.title.replace(/\s+/g, " ").trim(), 90),
    point: g === "pay" ? payPoint(j) : clip(j.company?.replace(/\s+/g, " ").trim() || employerLabel(j.employerType) || "", 60) || null,
    company: j.company ? clip(j.company.replace(/\s+/g, " ").trim(), 70) : null,
    employer: employerLabel(j.employerType),
    summary: j.summary ? clip(j.summary.replace(/\s+/g, " ").trim(), 180) : null,
    location: locationText(j),
    deadline: j.deadline?.toISOString() ?? null,
    posted: j.firstSeenAt.toISOString(),
    fn: j.functionId,
  };
}

/** `/og/slide/job?p=<data>&sig=<hmac>`; `sign` = HMAC-SHA256 hex of `p` with CARD_SIGNING_SECRET, cut to 32. */
export function dailySlidePath(slide: DailySlide, sign: (value: string) => string): string {
  const p = b64(JSON.stringify(slide));
  return `/og/slide/job?p=${p}&sig=${sign(p)}`;
}

/** Reads a slide's data back (after the signature was checked); null when it isn't one. */
export function parseDailySlide(p: string): DailySlide | null {
  try {
    const s = JSON.parse(unb64(p)) as DailySlide;
    return s && typeof s.title === "string" && (DAILY_PICK_GROUPS as readonly string[]).includes(s.g) ? s : null;
  } catch {
    return null;
  }
}

/** The opening and closing slides' links, signed like `dailySlidePath`. */
export function endSlidePath(slide: EndSlide, sign: (value: string) => string): string {
  const p = b64(JSON.stringify(slide));
  return `/og/slide/${slide.k}?p=${p}&sig=${sign(p)}`;
}
export function parseEndSlide(p: string): EndSlide | null {
  try {
    const s = JSON.parse(unb64(p)) as EndSlide;
    return s && (s.k === "cover" || s.k === "closing") && typeof s.text === "string" ? s : null;
  } catch {
    return null;
  }
}

/** When each set goes out ("HH:MM" Addis Ababa): the saved times, else both at the old single hour. */
export function dailyPickTimes(s: { hourEat: number; times?: Record<DailyPickGroup, string> }): Record<DailyPickGroup, string> {
  const fallback = `${String(s.hourEat).padStart(2, "0")}:00`;
  return { pay: s.times?.pay ?? fallback, intl: s.times?.intl ?? fallback };
}

/** Minutes after midnight for "HH:MM". */
export const minutesOfDay = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Names of the two sets, for the admin's messages. */
export const DAILY_PICK_SET_NAME: Record<DailyPickGroup, string> = {
  pay: "Top paying jobs of the day",
  intl: "Top NGO and international jobs",
};
