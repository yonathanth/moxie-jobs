import type { DailyPickGroup, PickableJob } from "./daily-picks";
import { CITIES } from "./locations";
import { locationText, monthlySalaryEtb } from "./jobs";

/**
 * The opening and closing slides of the daily TikTok posts, and the title and caption to paste (Admin → TikTok slides,
 * worker `content/daily-picks.ts`, pictures `/og/slide/cover` and `/og/slide/closing`).
 *
 *   photos  a bank of Addis photos: the starter ones ship with the web app (`public/slides/<id>.jpg`), uploads are
 *           Setting rows `slidePhoto:<id>`; Setting `slidePhotos` keeps what admins changed. Least recently used first.
 *   cover   states the day's highest salary when it is over `coverMinSalary` (50,000 Br by default), else a plain title.
 *   texts   every line is editable; intros and the closing question can have several wordings, used in turn.
 */

const DAY = 24 * 3_600_000;
const EAT = 3 * 3_600_000;

/* ---------- Photo bank ---------- */

export const PHOTO_TIMES = ["day", "sunset", "night"] as const;
export type PhotoTime = (typeof PHOTO_TIMES)[number];
export const PHOTO_USES = ["cover", "closing"] as const;
export type PhotoUse = (typeof PHOTO_USES)[number];

export interface SlidePhoto {
  id: string;
  /** Ships with the web app; false = uploaded in the admin. */
  builtin: boolean;
  time: PhotoTime;
  goodFor: PhotoUse[];
  /** Strength of the black layer over the photo (0–1), so the text reads. */
  darkness: number;
  active: boolean;
}
/** Setting `slidePhotos`: uploads, plus starter photos an admin changed or deleted. */
export type SavedSlidePhoto = SlidePhoto & { deleted?: boolean };

const starter = (id: string, time: PhotoTime, goodFor: PhotoUse[], darkness: number): SlidePhoto => ({ id, builtin: true, time, goodFor, darkness, active: true });
export const STARTER_PHOTOS: readonly SlidePhoto[] = [
  starter("addis-sunset-bus-bridge", "sunset", ["cover", "closing"], 0.75),
  starter("pink-sky-tower", "sunset", ["cover"], 0.72),
  starter("night-light-pole-skyline", "night", ["cover", "closing"], 0.65),
  starter("campus-path", "day", ["cover"], 0.8),
  starter("forest-city-view", "day", ["closing"], 0.82),
  starter("concrete-building-blue-sky", "day", ["cover"], 0.75),
  starter("tree-lined-street", "day", ["cover", "closing"], 0.78),
  starter("red-building-bus-night", "night", ["cover", "closing"], 0.72),
  starter("birds-sky", "day", ["closing"], 0.68),
  starter("sunset-road-overpass", "sunset", ["cover"], 0.68),
  starter("night-pillars", "night", ["closing"], 0.76),
  starter("sunset-building-sun", "sunset", ["cover"], 0.72),
  starter("night-skyline-balcony", "night", ["cover", "closing"], 0.74),
];

/** The whole bank: uploads first (newest first), then the starter photos, with the admin's changes applied. */
export function slidePhotoBank(saved: readonly SavedSlidePhoto[] | null | undefined): SlidePhoto[] {
  const byId = new Map((saved ?? []).map((p) => [p.id, p]));
  const strip = ({ deleted: _deleted, ...p }: SavedSlidePhoto): SlidePhoto => p;
  return [
    ...(saved ?? []).filter((p) => !p.builtin && !p.deleted).map(strip).reverse(),
    ...STARTER_PHOTOS.flatMap((p) => {
      const s = byId.get(p.id);
      return s?.deleted ? [] : [s ? { ...strip(s), builtin: true } : p];
    }),
  ];
}

const PHOTO_REST_DAYS = 5;

/**
 * A cover and a different closing photo for one post: rested for 5 days when possible, never one already used today
 * unless nothing else is left, least recently used first (`random` breaks ties), and preferably another time of day
 * for the closing. `short` = the bank is too small to keep to the 5 days.
 */
export function pickSlidePhotos(
  bank: readonly SlidePhoto[],
  lastUsed: Record<string, string>,
  now: Date,
  random: () => number = Math.random,
): { cover: SlidePhoto | null; closing: SlidePhoto | null; short: boolean } {
  const used = (p: SlidePhoto) => (lastUsed[p.id] ? Date.parse(lastUsed[p.id]!) : 0);
  const day = (t: number) => Math.floor((t + EAT) / DAY);
  let short = false;
  const pick = (use: PhotoUse, not?: SlidePhoto): SlidePhoto | null => {
    const fits = bank.filter((p) => p.active && p.goodFor.includes(use) && p.id !== not?.id);
    const rested = fits.filter((p) => now.getTime() - used(p) >= PHOTO_REST_DAYS * DAY);
    if (!rested.length) short = true;
    const notToday = fits.filter((p) => day(used(p)) !== day(now.getTime()));
    const pool = rested.length ? rested : notToday.length ? notToday : fits;
    const mixed = not ? pool.filter((p) => p.time !== not.time) : pool;
    return (
      (mixed.length ? mixed : pool)
        .map((p) => ({ p, at: used(p), r: random() }))
        .sort((a, b) => a.at - b.at || a.r - b.r)[0]?.p ?? null
    );
  };
  const cover = pick("cover");
  const closing = pick("closing", cover ?? undefined) ?? cover;
  return { cover, closing, short };
}

/* ---------- Ethiopian date ---------- */

const ETH_MONTHS = ["መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"];

/** "ታኅሣሥ 16, 2019": the Ethiopian calendar day it is in Addis Ababa. */
export function ethiopianDate(d: Date): string {
  const jdn = Math.floor((d.getTime() + EAT) / DAY) + 2_440_588;
  const r = (jdn - 1_723_856) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - 1_723_856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return `${ETH_MONTHS[Math.floor(n / 30)]} ${(n % 30) + 1}, ${year}`;
}

/* ---------- Texts ---------- */

/**
 * Every line an admin can change. In titles and captions: {salary} = the highest pay, {orgs} = the employers,
 * {n} = "ሶስቱን" (how many jobs). `TEXTS_WITH_WORDINGS` can hold several wordings, separated by an empty line.
 */
export const DEFAULT_SLIDE_TEXTS = {
  coverSalary: "የዛሬው ከፍተኛ ደመወዝ",
  coverPlain: "የዛሬ ክፍት የስራ\nማስታወቂያዎች",
  coverIntl: "የዛሬ የ NGO እና\nInternational ስራዎች",
  closing: "በጉርሻ እነዚህንና ሌሎች በሚፈልጓቸው\nዘርፎች የተመረጡ ስራዎችን በየቀኑ ያግኙ",
  button: "ቴሌግራም ላይ @gurshajobsbot ብለው ያግኙት",
  titleSalary: "የዛሬው ከፍተኛ ደመወዝ፦ {salary} ብር በወር | Gursha Jobs",
  titlePlain: "የዛሬ ክፍት የስራ ማስታወቂያዎች በ Gursha Jobs",
  titleIntl: "የዛሬ የNGO እና International ስራዎች | {orgs}",
  introSalary: [
    "ዛሬ ከወጡ የስራ ማስታወቂያዎች መካከል ከፍተኛ ደመወዝ ያላቸውን {n} መርጠን አቅርበንልዎታል።",
    "ከፍተኛ ደመወዝ ያለው ስራ እየፈለጉ ነው? ዛሬ ከወጡ ማስታወቂያዎች መካከል {n} መርጠን አቅርበንልዎታል።",
  ].join("\n\n"),
  introPlain: ["ዛሬ ከወጡ የስራ ማስታወቂያዎች መካከል {n} መርጠን አቅርበንልዎታል።", "ስራ እየፈለጉ ነው? ዛሬ ከወጡ ማስታወቂያዎች መካከል {n} መርጠን አቅርበንልዎታል።"].join("\n\n"),
  introIntl: [
    "በዓለም አቀፍ ድርጅቶችና በNGOዎች ውስጥ የመስራት ፍላጎት አለዎት? ዛሬ ከወጡ ማስታወቂያዎች መካከል {n} መርጠን አቅርበንልዎታል።",
    "ዛሬ ከወጡ የNGO እና የዓለም አቀፍ ድርጅቶች የስራ ማስታወቂያዎች መካከል {n} መርጠን አቅርበንልዎታል።",
  ].join("\n\n"),
  howTo:
    "ሙሉ ዝርዝሩን፣ መስፈርቶቹንና የማመልከቻ መንገዱን ለማየት ቴሌግራም ላይ @gurshajobsbot ብለው ይፈልጉ። የሚፈልጉትን የስራ ዘርፍና ዝቅተኛ ደመወዝ አንዴ ከመረጡ፣ እንደነዚህ ያሉ ስራዎች እንደወጡ በቀጥታ ይደርሱዎታል።",
  ask: ["ስራ ለሚፈልግ ጓደኛዎ ያጋሩ። ከነዚህ ውስጥ የትኛው ይመጥንዎታል? ኮሜንት ላይ ይንገሩን።", "ስራ ለሚፈልግ ጓደኛዎ ያጋሩ። በየትኛው የስራ ዘርፍ ስራ እየፈለጉ ነው? ኮሜንት ላይ ይንገሩን።"].join("\n\n"),
  tagsPay: "#ስራ #ስራፍለጋ #AddisAbabaJobs #EthiopiaJobs #GurshaJobs",
  tagsIntl: "#NGOjobs #ስራ #ስራፍለጋ #EthiopiaJobs #GurshaJobs",
};
export type SlideTextKey = keyof typeof DEFAULT_SLIDE_TEXTS;
export type SlideTexts = Record<SlideTextKey, string>;
export const SLIDE_TEXT_KEYS = Object.keys(DEFAULT_SLIDE_TEXTS) as [SlideTextKey, ...SlideTextKey[]];
export const TEXTS_WITH_WORDINGS: readonly SlideTextKey[] = ["introSalary", "introPlain", "introIntl", "ask"];
export const SLIDE_TEXT_MAX = 1500;
export const MAX_HASHTAGS = 5;

/** The saved texts over the defaults; an emptied field goes back to its default. */
export function slideTexts(saved: Partial<Record<SlideTextKey, string>> | null | undefined): SlideTexts {
  return Object.fromEntries(SLIDE_TEXT_KEYS.map((k) => [k, saved?.[k]?.trim() || DEFAULT_SLIDE_TEXTS[k]])) as SlideTexts;
}
/** The wording for the `turn`-th post. */
function wording(text: string, turn: number): string {
  const all = text.replace(/\r/g, "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
  return all[turn % all.length] ?? "";
}

/* ---------- Cover ---------- */

export const DEFAULT_COVER_MIN_SALARY = 50_000;
/** auto = the salary when it is over the minimum; salary / plain = what the admin asked for this time. */
export const COVER_STYLES = ["auto", "salary", "plain"] as const;
export type CoverStyle = (typeof COVER_STYLES)[number];

/** The salary the cover states (the highest of the post's jobs), or null for the plain title. */
export function coverSalary(g: DailyPickGroup, jobs: readonly PickableJob[], style: CoverStyle, minSalary: number): number | null {
  const top = Math.max(0, ...jobs.map((j) => monthlySalaryEtb(j) ?? 0));
  if (!top || style === "plain") return null;
  if (style === "salary") return top;
  return g === "pay" && top > minSalary ? top : null;
}

/** What `/og/slide/cover` and `/og/slide/closing` print, carried (signed) in the link. */
export type EndSlide =
  | { k: "cover"; photo: string | null; dark: number; salary: number | null; text: string; date: string }
  | { k: "closing"; photo: string | null; dark: number; text: string; button: string };

export function coverSlide(g: DailyPickGroup, salary: number | null, photo: SlidePhoto | null, texts: SlideTexts, now: Date): EndSlide {
  return {
    k: "cover",
    photo: photo?.id ?? null,
    dark: photo?.darkness ?? 0,
    salary,
    text: salary ? texts.coverSalary : g === "pay" ? texts.coverPlain : texts.coverIntl,
    date: ethiopianDate(now),
  };
}
export function closingSlide(photo: SlidePhoto | null, texts: SlideTexts): EndSlide {
  return { k: "closing", photo: photo?.id ?? null, dark: photo?.darkness ?? 0, text: texts.closing, button: texts.button };
}

/* ---------- Title and caption ---------- */

const COUNT = ["", "አንዱን", "ሁለቱን", "ሶስቱን"];
const num = (n: number) => n.toLocaleString("en-US");
const clean = (t: string) => t.replace(/\s+/g, " ").trim();
const UNNAMED = /not stated|not specified|private client|confidential|undisclosed|anonymous/i;
const employer = (j: PickableJob): string | null => {
  const c = j.company ? clean(j.company) : "";
  return c && !UNNAMED.test(c) ? c : null;
};

/** "100,000 ብር በወር", "40,000 - 60,000 ብር በወር"; null when no monthly figure is known. */
function salaryAm(j: PickableJob): string | null {
  const max = monthlySalaryEtb(j);
  if (!max) return null;
  const min = j.salaryMin !== null && j.salaryMax !== null && j.salaryMin < j.salaryMax ? monthlySalaryEtb({ ...j, salaryMax: j.salaryMin }) : null;
  return `${min ? `${num(min)} - ` : ""}${num(max)} ብር በወር`;
}

const cityAm = new Map(CITIES.flatMap((c) => {
  const am = c.aliases?.find((a) => /[\u1200-\u137f]/.test(a));
  return am ? [[c.id, am] as const] : [];
}));
function placeAm(j: PickableJob): string | null {
  if (j.isOverseas) return j.country ? `ውጭ አገር (${j.country})` : "ውጭ አገር";
  if (j.workMode === "remote") return "Remote";
  if (!j.locationIds.length) return locationText(j);
  const names = new Map(CITIES.map((c) => [c.id, c.name]));
  return j.locationIds.slice(0, 3).map((id) => cityAm.get(id) ?? names.get(id) ?? clean(id.replace(/_/g, " "))).join("፣ ");
}

function deadlineAm(j: PickableJob, now: Date): string | null {
  if (!j.deadline) return null;
  const days = Math.ceil((j.deadline.getTime() - now.getTime()) / DAY);
  if (days <= 0) return null;
  return `የማመልከቻ ጊዜው በ${days} ${days === 1 ? "ቀን" : "ቀናት"} ውስጥ ይጠናቀቃል${days <= 4 ? "፤ ቶሎ ያመልክቱ" : ""}`;
}

/**
 * The TikTok title and caption, built from the jobs' own fields (never written by AI, so pay and deadlines are exact).
 * Jobs are numbered as on the slides; an unnamed employer is left out. `fields` = category id → name.
 */
export function slidePost(
  g: DailyPickGroup,
  jobs: readonly PickableJob[],
  opts: { salary: number | null; texts: SlideTexts; turn: number; now: Date; fields?: Map<string, string> },
): { title: string; caption: string } {
  const { salary, texts, turn, now } = opts;
  const orgs = [...new Set(jobs.map(employer).filter((c): c is string => !!c))];
  const orgList = orgs.length > 1 ? `${orgs.slice(0, -1).join("፣ ")} እና ${orgs[orgs.length - 1]}` : (orgs[0] ?? "Gursha Jobs");
  const fill = (t: string) =>
    t
      .replaceAll("{salary}", () => (salary ? num(salary) : ""))
      .replaceAll("{orgs}", () => orgList)
      .replaceAll("{n}", () => COUNT[jobs.length] ?? String(jobs.length));

  const items = jobs.map((j, i) => {
    const who = employer(j);
    const field = j.functionId ? opts.fields?.get(j.functionId) : null;
    const pay = salaryAm(j);
    const place = placeAm(j);
    return [
      `${i + 1}. ${clean(j.title)}${who ? ` – ${who}` : ""}`,
      g === "intl" ? field && `ዘርፍ፦ ${field}` : pay && `ደመወዝ፦ ${pay}`,
      place && `ቦታ፦ ${place}`,
      deadlineAm(j, now),
    ].filter(Boolean).join("\n");
  });
  const tags = (g === "pay" ? texts.tagsPay : texts.tagsIntl).split(/\s+/).filter((t) => t.startsWith("#")).slice(0, MAX_HASHTAGS).join(" ");
  const intro = salary ? texts.introSalary : g === "pay" ? texts.introPlain : texts.introIntl;
  return {
    title: clean(fill(salary ? texts.titleSalary : g === "pay" ? texts.titlePlain : texts.titleIntl)),
    caption: [fill(wording(intro, turn)), ...items, fill(texts.howTo), fill(wording(texts.ask, turn)), tags].filter(Boolean).join("\n\n"),
  };
}

/* ---------- Job checks ---------- */

/** No employer is named, so there's nobody to check the post against. */
export const isUnnamedEmployer = (j: PickableJob): boolean => employer(j) === null;

/** Above this a monthly salary is odd for what the job asks (used only when the employer isn't named). */
function plausiblePay(j: PickableJob): number {
  const degree = j.educationLevel === "bachelor" || j.educationLevel === "master" || j.educationLevel === "phd";
  const years = j.experienceMin ?? 0;
  if (years >= 5) return degree ? 300_000 : 120_000;
  if (years >= 3) return degree ? 150_000 : 80_000;
  return degree ? 80_000 : 50_000;
}

/** Why a job must not go on a slide without a person checking it; null = fine. */
export function slideJobProblem(j: PickableJob, now: Date): "odd_pay" | "closing_soon" | null {
  if (j.deadline && j.deadline.getTime() - now.getTime() < 2 * DAY) return "closing_soon";
  if (isUnnamedEmployer(j) && (monthlySalaryEtb(j) ?? 0) > plausiblePay(j)) return "odd_pay";
  return null;
}
