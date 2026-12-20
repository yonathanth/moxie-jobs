import type { InlineButton } from "./alert-card";
import { EMPLOYMENT_TYPES, premiumBucket } from "./enums";
import { isUnpaidJob, locationText, salaryText, type JobFacts } from "./jobs";

/**
 * Previews for matches the free plan doesn't send in full. Pure, so the copy is unit-tested.
 *   NGO, international organization, embassy, international company, abroad → under a picture: "An NGO is hiring:
 *                            <title>", a sentence ("An NGO is hiring a Finance Officer to …"), place · deadline · salary,
 *                            ending "NGO jobs are for subscribers." (the specific kind), one link and one button
 *   every evening          → today's matches past the day's alert maximum (at most 10, title and employer) + See jobs / Subscribe
 * (Matches over the daily limit go out as the normal alert card with the apply button locked: `buildCard` `locked`.)
 * The employer is named (decided 2026-12-20); never requirements, experience, education or how to apply. Never says "premium" to people.
 * The link in the text is a t.me deep link that opens the Mini App, so it works even where buttons don't show.
 */

/** Start of today in Addis Ababa (UTC+3, no DST). */
export function startOfDayEat(now: Date): Date {
  const eat = new Date(now.getTime() + 3 * 3_600_000);
  return new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), eat.getUTCDate()) - 3 * 3_600_000);
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Addis_Ababa" });
const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);
const employmentLabel = new Map<string, string>(EMPLOYMENT_TYPES.map((e) => [e.id, e.label]));

/** Where previews link: the Mini App base (https, for buttons) and the bot's t.me link (for links in the text). */
export interface PreviewLinks {
  /** Mini App base URL when it is https, else null (buttons fall back to none). */
  app: string | null;
  /** https://t.me/<bot>, or null when unknown (then the text carries no links). */
  bot: string | null;
}

type Kind = "ngo" | "international_org" | "embassy" | "foreign_company" | "overseas";

/** The kinds the free plan doesn't include, one by one (not grouped: we never say "UN" or "AU" when we only know it's an international organization). */
function kindOf(job: { employerType: string | null; isOverseas: boolean }): Kind | null {
  if (!premiumBucket(job)) return null;
  if (job.isOverseas) return "overseas";
  return job.employerType as Kind;
}

const KIND_JOB: Record<Kind, string> = {
  ngo: "NGO job",
  international_org: "international organization job",
  embassy: "embassy job",
  foreign_company: "international company job",
  overseas: "job abroad",
};

/** Who these jobs are for: "NGO jobs are for subscribers." */
const KIND_JOBS: Record<Kind, string> = {
  ngo: "NGO jobs",
  international_org: "International organization jobs",
  embassy: "Embassy jobs",
  foreign_company: "International company jobs",
  overseas: "Jobs abroad",
};

/** The kind of job, for people: "NGO job", "embassy job", "job abroad"…; null for kinds every plan gets. */
export function jobKindLabel(job: { employerType: string | null; isOverseas: boolean }): string | null {
  const kind = kindOf(job);
  return kind ? KIND_JOB[kind] : null;
}

/** Who is hiring, without naming them: "An NGO", "A company", "An employer in Qatar". */
export function hirerPhrase(job: { employerType: string | null; isOverseas: boolean; country?: string | null }): string {
  if (job.isOverseas) return job.country ? `An employer in ${job.country}` : "An employer abroad";
  switch (job.employerType) {
    case "ngo":
      return "An NGO";
    case "international_org":
      return "An international organization";
    case "embassy":
      return "An embassy";
    case "foreign_company":
      return "An international company";
    case "government":
      return "A government office";
    case "local_private":
      return "A company";
    default:
      return "An employer";
  }
}

/** Who is hiring, by name when the post gives one ("UNICEF"), else by kind ("An NGO"). Shown on every plan. */
export function hirerName(job: { company?: string | null; employerType: string | null; isOverseas: boolean; country?: string | null }): string {
  return job.company?.trim() || hirerPhrase(job);
}

const startApp = (l: PreviewLinks, param: string) => (l.bot ? `${l.bot}?startapp=${param}` : null);
const link = (href: string | null, text: string) => (href ? `<a href="${href}">${text}</a>` : text);
const appButton = (l: PreviewLinks, text: string, path: string): InlineButton[] => (l.app ? [{ text, web_app: { url: `${l.app.replace(/\/$/, "")}${path}` } }] : []);

/** What a preview may show: the employer, never requirements or how to apply. */
export interface PreviewJob {
  id: string;
  title: string;
  /** The employer's name, or "An NGO", "A company" when the post doesn't name one (`hirerName`). */
  hirer: string;
  /** "part-time", "contract"… (full-time too) when stated. */
  jobType?: string | null;
  /** "remote" or "hybrid". */
  workMode?: string | null;
  /** What the person will do (`Job.roleBrief`), a verb phrase. */
  brief?: string | null;
  location: string | null;
  deadline: Date | null;
  /** Only when the post states a figure. */
  salary?: string | null;
}

/** Builds a PreviewJob from a stored job. */
export function previewJobOf(job: JobFacts & { id: string; roleBrief?: string | null }): PreviewJob {
  return {
    id: job.id,
    title: job.title,
    hirer: hirerName(job),
    jobType: job.employmentType ? employmentLabel.get(job.employmentType)?.toLowerCase() ?? null : null,
    workMode: job.workMode === "remote" || job.workMode === "hybrid" ? job.workMode : null,
    brief: job.roleBrief ?? null,
    location: locationText(job),
    deadline: job.deadline,
    salary: salaryText(job.salaryRaw, isUnpaidJob(job)),
  };
}

/**
 * "A company is hiring a part-time remote Junior Software Engineer to design and maintain web apps."
 * Without a brief: "An NGO is looking for a Finance Officer."
 */
export function previewSentence(job: PreviewJob): string {
  const role = [job.jobType, job.workMode, job.title].filter(Boolean).join(" ");
  const article = /^[aeiou]/i.test(role) ? "an" : "a";
  return job.brief ? `${job.hirer} is hiring ${article} ${role} to ${job.brief}.` : `${job.hirer} is looking for ${article} ${role}.`;
}

/** Place · deadline · salary, one line; null when none is known. */
function factLine(job: PreviewJob): string | null {
  const parts = [job.location, job.deadline ? `apply by ${day(job.deadline)}` : null, job.salary ? `Salary: ${cut(job.salary, 60)}` : null].filter(Boolean);
  return parts.length ? esc(parts.join(" · ")) : null;
}

/**
 * The headline, blank, the sentence, blank, place · deadline · salary, blank, then the ending.
 * Headline: "<b>New match: <title></b>", or for the kinds only subscribers get, "<b>An NGO</b> is hiring: <title>".
 */
function body(job: PreviewJob, ending: string[], byHirer = false): string {
  const fact = factLine(job);
  const head = byHirer ? `<b>${esc(job.hirer)}</b> is hiring: ${esc(job.title)}` : `<b>New match: ${esc(job.title)}</b>`;
  return [head, "", esc(cut(previewSentence(job), 400)), ...(fact ? ["", fact] : []), "", ...ending].join("\n");
}

/**
 * Subscribe opens THAT job with the paywall already open (reason premium_job / daily_cap), and after paying they land
 * on it unlocked: /app/jobs/<id>?subscribe=1, or the startapp link pay_<id> (routed by `startRoute`).
 */
const proLine = (l: PreviewLinks, jobId: string) => `<b>${link(startApp(l, `pay_${jobId}`), "Subscribe")}</b> to see the full job and apply.`;
const proButton = (l: PreviewLinks, jobId: string): InlineButton[][] => {
  const row = appButton(l, "Subscribe to see details", `/app/jobs/${jobId}?subscribe=1`);
  return row.length ? [row] : [];
};

/** An NGO, international organization, embassy, international company or abroad job the free plan doesn't include: a picture preview. */
export function kindMatchPreview(
  job: PreviewJob & { employerType: string | null; isOverseas: boolean },
  l: PreviewLinks,
): { image: string; caption: string; buttons: InlineButton[][] } {
  const kind = kindOf(job);
  const caption = body(job, [`${kind ? KIND_JOBS[kind] : "These jobs"} are for subscribers.`, proLine(l, job.id)], true);
  return { image: `/og/msg/premium?job=${job.id}`, caption, buttons: proButton(l, job.id) };
}

/**
 * Plans that include NGO, UN/AU, embassy, international company and abroad jobs get them under a picture
 * "<Employer> is hiring: <title>" (`/og/msg/hiring`). The employer name is signed (`sign` = HMAC-SHA256 hex of
 * `<id>|<name>` with CARD_SIGNING_SECRET, cut to 32 characters) so the web route prints only names we send.
 * Null for other jobs: they go out as plain text.
 */
export function hiringCardPath(
  job: { id: string; company: string | null; employerType: string | null; isOverseas: boolean; country?: string | null },
  sign: (value: string) => string,
): string | null {
  if (!premiumBucket(job)) return null;
  const by = (job.company?.trim() || hirerPhrase(job)).slice(0, 120);
  return `/og/msg/hiring?job=${job.id}&by=${encodeURIComponent(by)}&sig=${sign(`${job.id}|${by}`)}`;
}

export interface MissedJob {
  title: string;
  /** Company name, or the kind of employer when the post names no one. */
  who: string | null;
}

/** Telegram's caption limit is 1024 characters of visible text; stay under it. */
const CAPTION_MAX = 1000;
export const MISSED_DIGEST_MAX = 10;

/**
 * The evening roundup: today's matches that got no alert because the day's alert maximum (`DAILY_ALERT_MAX`) was
 * reached. At most 10, title and employer. Null when there's nothing.
 */
export function missedDigest(jobs: MissedJob[], total: number, dailyCap: number | null, l: PreviewLinks): { image: string; caption: string; buttons: InlineButton[][] } | null {
  if (!jobs.length || total <= 0) return null;
  const visible = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt);/g, "x").length;
  const head = [`<b>${total} more matching ${total === 1 ? "job" : "jobs"} today</b>`, ""];
  const foot = (more: number) => [
    ...(more > 0 ? [`…and ${more} more.`] : []),
    "",
    `${link(startApp(l, "jobs"), "See them in the app")}, or ${link(startApp(l, "plans"), "subscribe")} to get every match the moment it's posted and apply to all of them${dailyCap ? `, not just ${dailyCap} a day` : ""}.`,
  ];
  let shown = jobs.slice(0, MISSED_DIGEST_MAX);
  const build = () => {
    const lines = shown.map((j, i) => `${i + 1}. <b>${esc(cut(j.title, 70))}</b>${j.who ? ` · ${esc(cut(j.who, 40))}` : ""}`);
    return [...head, ...lines, ...foot(total - shown.length)].join("\n");
  };
  let caption = build();
  while (visible(caption) > CAPTION_MAX && shown.length > 1) {
    shown = shown.slice(0, -1);
    caption = build();
  }
  const row = [...appButton(l, "See jobs", "/app/jobs?scope=for_you"), ...appButton(l, "Subscribe", "/app/plans")];
  return { image: `/og/msg/missed?n=${Math.min(total, 999)}`, caption, buttons: row.length ? [row] : [] };
}
