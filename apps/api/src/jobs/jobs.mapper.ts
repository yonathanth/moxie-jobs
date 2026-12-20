import type { Job, Prisma } from "@ethio/db";
import {
  applyHowText,
  applyRoute,
  applyTarget,
  educationText,
  employerLabel,
  experienceText,
  genderText,
  isPremiumJob,
  jobTypeText,
  locationText,
  notStated,
  salaryText,
  type EmployerFilter,
  type JobCardDto,
  type PublicJobDto,
  hirerName,
  hasContact,
  redactContacts,
} from "@ethio/shared";

/** Pure feed helpers: DTO mapping (redacting locked jobs: kinds the plan lacks, or over today's limit), cursors, filter mapping. Unit-tested. */

export interface CardContext {
  /** The user's plan includes premium jobs. */
  premiumJobs: boolean;
  match: JobCardDto["match"];
  /** Matched over today's free alert limit (any day, while on a plan with a limit): readable, apply locked. */
  heldToday?: boolean;
  /** The user bookmarked it. */
  saved?: boolean;
  fieldNames: ReadonlyMap<string, string>;
  sourceTitles: ReadonlyMap<string, string>;
}

export function toCard(job: Job, ctx: CardContext): JobCardDto {
  const premium = isPremiumJob(job);
  const lockReason: JobCardDto["lockReason"] = premium && !ctx.premiumJobs ? "premium" : ctx.heldToday ? "daily_limit" : null;
  const locked = lockReason !== null;
  const base = {
    id: job.id,
    title: job.title,
    locked,
    lockReason,
    premium,
    match: ctx.match,
    saved: ctx.saved ?? false,
    functionId: job.functionId,
    employerType: job.employerType,
    employerLabel: employerLabel(job.employerType) ?? (job.isOverseas ? "Abroad" : null),
    hirer: hirerName(job),
    location: locationText(job),
    deadline: job.deadline?.toISOString() ?? null,
    firstSeenAt: job.firstSeenAt.toISOString(),
  };
  if (lockReason === "daily_limit") {
    // Over today's free alert limit: the whole job, except how to reach the employer (apply, source, and any
    // email / phone / link inside the text). The job page's button says what subscribing reveals (`lockedApply`).
    const fields = job.fieldOfStudyIds.filter((id) => id !== "any_field").map((id) => ctx.fieldNames.get(id) ?? "").filter(Boolean);
    return {
      ...base,
      company: job.company,
      experience: experienceText(job.experienceMin, job.experienceMax),
      education: educationText(job.educationLevel, fields),
      jobType: jobTypeText(job.employmentType, job.positions),
      salary: salaryText(job.salaryRaw, job.qualityFlags.includes("unpaid")),
      gender: genderText(job.genderReq),
      summary: redactContacts(job.summary),
      skills: job.skills,
      // A requirement that only says how to apply ("Send your CV to …") goes; others keep their text.
      requirements: job.requirements.filter((r) => !hasContact(r)),
      notStated: notStated(job),
      apply: null,
      lockedApply: applyRoute(job).kind,
      sourceTitle: null,
      sourceUrl: null,
    };
  }
  if (locked) {
    // Teaser only: who is hiring and what, not enough to apply without upgrading.
    return {
      ...base,
      company: job.company,
      experience: null,
      education: null,
      jobType: null,
      salary: null,
      gender: null,
      summary: null,
      skills: [],
      requirements: [],
      notStated: [],
      apply: null,
      sourceTitle: null,
      sourceUrl: null,
    };
  }
  const fields = job.fieldOfStudyIds.filter((id) => id !== "any_field").map((id) => ctx.fieldNames.get(id) ?? "").filter(Boolean);
  const target = applyTarget(job);
  return {
    ...base,
    company: job.company,
    experience: experienceText(job.experienceMin, job.experienceMax),
    education: educationText(job.educationLevel, fields),
    jobType: jobTypeText(job.employmentType, job.positions),
    salary: salaryText(job.salaryRaw, job.qualityFlags.includes("unpaid")),
    gender: genderText(job.genderReq),
    summary: job.summary,
    skills: job.skills,
    requirements: job.requirements,
    notStated: notStated(job),
    apply: {
      url: /^https?:\/\//i.test(target.url) ? target.url : null,
      label: target.label,
      how: applyHowText(job),
      route: applyRoute(job),
    },
    sourceTitle: ctx.sourceTitles.get(job.primarySourceId) ?? null,
    sourceUrl: /^https?:\/\//i.test(job.sourceUrl) ? job.sourceUrl : null,
  };
}

/** First sentences of a summary, at most ~max chars, cut at a sentence or word boundary. */
export function teaserOf(summary: string, max = 220): string {
  const text = summary.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = cut.lastIndexOf(". ");
  if (sentence > max * 0.4) return cut.slice(0, sentence + 1);
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "") + "…";
}

/** A shared job link (public). Premium jobs show only what a locked card shows (the employer included). Never includes how to apply. */
export function toPublic(job: Job, now = new Date()): PublicJobDto {
  const premium = isPremiumJob(job);
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    employerLabel: employerLabel(job.employerType) ?? (job.isOverseas ? "Abroad" : null),
    hirer: hirerName(job),
    location: locationText(job),
    jobType: jobTypeText(job.employmentType, job.positions),
    experience: premium ? null : experienceText(job.experienceMin, job.experienceMax),
    salary: premium ? null : salaryText(job.salaryRaw, job.qualityFlags.includes("unpaid")),
    deadline: job.deadline?.toISOString() ?? null,
    firstSeenAt: job.firstSeenAt.toISOString(),
    teaser: premium ? null : teaserOf(job.summary),
    skills: premium ? [] : job.skills.slice(0, 6),
    closed: job.status === "expired" || (job.deadline !== null && job.deadline <= now),
  };
}

/**
 * The first page's top 5: NGO/embassy/international jobs only in 2nd and 4th place. Up to 2 of them (as many as
 * were in the natural top 5), and at least one when there is one: from further down the page, else from `extras`
 * (fetched for this). 1st, 3rd and 5th are the other jobs, in their order; everything else follows in its order.
 */
export function balanceTop<T>(items: T[], extras: T[], isPremium: (t: T) => boolean, key: (t: T) => string, n = 5, slots = [1, 3]): T[] {
  if (items.length === 0) return [];
  const premium = items.filter(isPremium);
  const others = items.filter((i) => !isPremium(i));
  const inTop = Math.min(slots.length, items.slice(0, n).filter(isPremium).length);
  let chosen = premium.slice(0, inTop);
  if (chosen.length === 0) {
    const seen = new Set(items.map(key));
    const pick = premium[0] ?? extras.find((e) => isPremium(e) && !seen.has(key(e)));
    if (pick) chosen = [pick];
  }
  const used = new Set<string>();
  const top: T[] = [];
  const queue = [...others];
  const spare = premium.filter((p) => !chosen.includes(p));
  for (let i = 0; i < n; i++) {
    const slot = slots.indexOf(i);
    const next = slot >= 0 && chosen[slot] ? chosen[slot] : (queue.shift() ?? spare.shift());
    if (!next) break;
    top.push(next);
    used.add(key(next));
  }
  return [...top, ...items.filter((i) => !used.has(key(i)))];
}

/** Keyset cursor: (sort time, id), newest first. Opaque base64url to the client. */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const at = new Date(iso ?? "");
    if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

/** Employer filter chips → stored employer types. */
export function employerTypes(filters: EmployerFilter[]): string[] {
  const map: Record<EmployerFilter, string[]> = {
    private: ["local_private"],
    government: ["government"],
    ngo: ["ngo"],
    international: ["international_org", "embassy"],
    foreign: ["foreign_company"],
  };
  return [...new Set(filters.flatMap((f) => map[f]))];
}

/** Pay periods we can turn into a month (same factors as `monthlySalaryEtb`). Null period = per month. */
const MONTHLY_FACTOR: Record<string, number> = { month: 1, year: 1 / 12, day: 26, hour: 208 };

/**
 * Salary range filter (monthly birr; either end optional) as a Prisma where. A job is kept when it states pay in
 * ETB (or no currency) per month/year/day/hour and its stated range overlaps the wanted one: its top reaches
 * "from" and its bottom isn't above "to". A single stated figure is both its top and bottom. Null = no filter.
 */
export function salaryRangeWhere(from: number | undefined, to: number | undefined): Prisma.JobWhereInput | null {
  if (from === undefined && to === undefined) return null;
  const perPeriod = Object.entries(MONTHLY_FACTOR).map(([period, f]): Prisma.JobWhereInput => {
    const and: Prisma.JobWhereInput[] = [period === "month" ? { OR: [{ salaryPeriod: null }, { salaryPeriod: "month" }] } : { salaryPeriod: period }];
    if (from !== undefined) {
      const atLeast = Math.max(1, Math.ceil(from / f)); // stored amount whose month value reaches "from"
      and.push({ OR: [{ salaryMax: { gte: atLeast } }, { salaryMax: null, salaryMin: { gte: atLeast } }] });
    }
    if (to !== undefined) {
      const atMost = Math.floor(to / f);
      and.push({ OR: [{ salaryMin: { gt: 0, lte: atMost } }, { salaryMin: null, salaryMax: { gt: 0, lte: atMost } }] });
    }
    return { AND: and };
  });
  return { AND: [{ OR: [{ salaryCurrency: null }, { salaryCurrency: "ETB" }] }, { OR: perPeriod }] };
}

/** Search words (max 5, 2+ chars). Every word must appear in the title, company, summary or skills. */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  return q
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}+#.-]/gu, ""))
    .filter((w) => w.length >= 2)
    .slice(0, 5);
}
