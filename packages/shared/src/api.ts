import type { CoverStyle, SlidePhoto, SlideTexts } from "./slide-kit";
import type { ApplyKind, ApplyRoute } from "./apply";
import type { BillingPeriod, PaidPlan, Plan } from "./enums";
import type { City } from "./locations";
import type { CvPackId, CvProduct, PlanLimits, PriceTable } from "./plans";
import type { Preferences } from "./preferences";

/** Response shapes shared by the API and the web app. */

export interface ProfessionDto {
  id: string;
  name: string;
  functionId: string;
  aliases: string[];
}

export interface JobFunctionDto {
  id: string;
  name: string;
  emoji: string | null;
  professions: ProfessionDto[];
}

export interface FieldOfStudyDto {
  id: string;
  name: string;
  aliases: string[];
}

export interface TaxonomyDto {
  functions: JobFunctionDto[];
  fieldsOfStudy: FieldOfStudyDto[];
  cities: readonly City[];
}

export interface MeDto {
  id: string;
  telegramId: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  /** Plan paid for (free when none or expired). */
  plan: Plan;
  /** When the paid plan ends (ISO), null when free. */
  planExpiresAt: string | null;
  /** Plan used for limits right now (e.g. everyone is pro during the beta). */
  effectivePlan: Plan;
  /** True while the beta gives everyone Pro. */
  beta: boolean;
  limits: PlanLimits;
  alertsPaused: boolean;
  onboarded: boolean;
  isAdmin: boolean;
  /** Has a creator link (Profile shows its stats). */
  isCreator: boolean;
  stats: MeStats;
  /** Personal details for CVs, asked once in the CV flow; null until then. */
  cvContact: CvContact | null;
  /** Admin → Settings: the one-time upgrade pop-up after onboarding (delay in ms after the feed opens). */
  welcomePaywall: { enabled: boolean; delayMs: number };
}

/** Printed at the top of every CV. Edited in Profile → CV details. */
export interface CvContact {
  name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
}

export interface MeStats {
  /** Job alerts sent today (Addis Ababa day). */
  sentToday: number;
  sentThisWeek: number;
  /** Premium jobs matched in the last 7 days that the plan doesn't include. */
  lockedThisWeek: number;
  /** Matches held back today by the daily alert limit (waiting in the feed). */
  waitingToday: number;
}

export interface PricingDto {
  currency: "ETB";
  prices: PriceTable;
  limits: Record<Plan, PlanLimits>;
  packs: CvPackDto[];
}

/** Chapa's own payment page (opened over the Mini App), for banks that can't be charged directly. */
export const HOSTED_METHOD = "hosted";

/** CBE Mobile Banking: Chapa only offers it on its page, opened with this bank already picked. */
export const CBE_BANK_METHOD = "cbebank";

/** Payment.paymentVia of a payment made on Chapa's page: "hosted", or "hosted:<bank>". */
export const isHostedVia = (via: string | null | undefined): boolean => via === HOSTED_METHOD || !!via?.startsWith(`${HOSTED_METHOD}:`);

/**
 * How the person pays: a wallet (`PayMethodDto.id`, Chapa direct charge inside the Mini App) and the phone
 * registered with it, so Chapa sends a prompt to that phone; or HOSTED_METHOD (phone optional).
 */
export interface PayWith {
  method: string;
  phone: string;
  /** Where the checkout was started, for stats: "paywall:<reason>", "plans_page", "cv_flow". */
  source?: string;
  /** Page methods only: the startapp value of the screen they pay from, so Chapa's page sends them back there. */
  back?: string;
}

/** Buy a CV pack; with cvId, one of its credits unlocks that CV straight away. */
export interface PackCheckoutRequest extends PayWith {
  pack: CvPackId;
  cvId?: string;
}

export interface CheckoutRequest extends PayWith {
  plan: PaidPlan;
  period: BillingPeriod;
}

export interface CheckoutResponse {
  paymentId: string;
  /** ussd: approve the prompt on your phone. otp: type the code you got (POST /billing/payments/:id/otp). redirect: open `url` (Chapa's page). */
  auth: "ussd" | "otp" | "redirect";
  /** Chapa's payment page (redirect only). */
  url?: string;
}

/** A wallet or bank people can pay with, from Chapa (`GET /billing/methods`). */
export interface PayMethodDto {
  /** Chapa's slug: telebirr, cbebirr, mpesa… */
  id: string;
  name: string;
  logo: string | null;
  /** Smallest amount it accepts, in Birr. */
  minAmount: number;
  /** Paid on Chapa's page (checkout answers auth "redirect" with its url) instead of a prompt on the phone. */
  page?: boolean;
}

export interface PaymentOtpRequest {
  otp: string;
}

export interface PaymentDto {
  id: string;
  /** A plan, a CV pack, or (old payments) a single CV. */
  plan: PaidPlan | CvPackId | CvProduct;
  period: BillingPeriod | "one_time";
  amount: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  /** When the plan bought by this payment ends (paid only). */
  periodEnd: string | null;
  /** Why it failed, in words people can act on (failed / cancelled only). */
  error: string | null;
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  me: MeDto;
}

export type PreferencesDto = Preferences & { updatedAt: string };

/** One job in the Mini App feed or detail view. Locked jobs carry only teaser fields. */
export interface JobCardDto {
  id: string;
  title: string;
  /** Premium job the user's plan doesn't include: details are withheld. */
  locked: boolean;
  /**
   * Why it's locked: a kind of job the plan doesn't include ("premium": teaser fields only), or a match over the
   * free daily alert limit ("daily_limit": every detail, but no apply / source and contacts hidden in the text;
   * stays locked until they subscribe).
   */
  lockReason: "premium" | "daily_limit" | null;
  /** NGO, UN/AU/embassy, foreign company or overseas: shares never name the employer. */
  premium: boolean;
  /** Why it's in "For you": sent as an alert, held by the daily limit, or locked (premium). */
  match: "sent" | "waiting" | "locked" | null;
  /** The user bookmarked it (Saved tab). */
  saved: boolean;
  /** Job category (taxonomy function id), for the category icon. */
  functionId: string | null;
  employerType: string | null;
  employerLabel: string | null;
  company: string | null;
  location: string | null;
  experience: string | null;
  education: string | null;
  jobType: string | null;
  salary: string | null;
  gender: string | null;
  deadline: string | null;
  firstSeenAt: string;
  summary: string | null;
  skills: string[];
  /** Key requirements from the post (newer jobs; empty for older ones). */
  requirements: string[];
  notStated: string[];
  apply: {
    /** Where the Apply button leads (employer link, their Telegram, or the original post). */
    url: string | null;
    label: string;
    /** Email / phone / in-person instructions, when the button can't do it alone. */
    how: string | null;
    /** The main button on the job page (`applyRoute`): employer link / Telegram, email, phone, or the original post. */
    route: ApplyRoute;
  } | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  /** lockReason "daily_limit": how the job is applied to, for the locked button ("Subscribe to apply" / "… see the email"…). */
  lockedApply?: ApplyKind;
}

/** for_you = matches, all = browse, saved = bookmarked (newest save first; closed jobs included). */
export const FEED_SCOPES = ["for_you", "all", "saved"] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];

export const POSTED_WITHIN = ["1d", "3d", "7d", "30d"] as const;
export type PostedWithin = (typeof POSTED_WITHIN)[number];

export const EMPLOYER_FILTERS = ["private", "government", "ngo", "international", "foreign"] as const;
export type EmployerFilter = (typeof EMPLOYER_FILTERS)[number];

export interface JobFeedQuery {
  scope: FeedScope;
  q?: string;
  cities?: string[];
  employmentTypes?: string[];
  employers?: EmployerFilter[];
  remote?: boolean;
  postedWithin?: PostedWithin;
  /** Deadline within 3 days. */
  closingSoon?: boolean;
  /** Only jobs that state a salary figure. */
  salaryStated?: boolean;
  /** Monthly pay range in birr (either end optional): only jobs whose stated pay overlaps it. */
  salaryFrom?: number;
  salaryTo?: number;
  /** Jobs like this one (same profession, else same category), excluding it. */
  similarTo?: string;
  cursor?: string;
  limit?: number;
}

/** GET /me/messaging: whether the bot can message them (null = unknown, e.g. the bot is off in local dev). */
export interface MessagingStatusDto {
  canMessage: boolean | null;
}

export interface JobFeedPage {
  items: JobCardDto[];
  /** Opaque; pass back as `cursor` for the next page. Null at the end. */
  nextCursor: string | null;
  /** First page only: how many locked (premium) matches the plan hides, for the upsell row. */
  lockedCount?: number;
  /** "For you", first page: the worker is still matching their latest preferences (just set up or edited). Poll until false. */
  matching?: boolean;
  /** "For you", first page, plans with a daily limit: how many of today's matches were over the limit (they're in the list, locked), for the one-line banner. */
  held?: { count: number };
}

/** A shared job link (public, no sign-in): enough to want it; applying happens in the bot. */
export interface PublicJobDto {
  id: string;
  title: string;
  company: string | null;
  employerLabel: string | null;
  /** Who is hiring: the employer's name, or "An NGO", "An international company" when unnamed (`hirerName`). */
  hirer: string;
  location: string | null;
  jobType: string | null;
  experience: string | null;
  salary: string | null;
  deadline: string | null;
  firstSeenAt: string;
  /** First sentences of the summary; null for premium jobs. */
  teaser: string | null;
  skills: string[];
  closed: boolean;
}

/** "Not listed" entry typed in a picker: mapped to the closest taxonomy entries. */
export interface ResolveTermRequest {
  kind: "field" | "profession";
  text: string;
}

export interface ResolveTermResponse {
  /** Closest matching ids (0–3); empty = nothing close. */
  ids: string[];
}

/* ---------- Admin (Telegram IDs in ADMIN_TELEGRAM_IDS) ---------- */

export interface AdminOverviewDto {
  users: { total: number; onboarded: number; paid: number; newThisWeek: number; activeToday: number; cvsToday: number };
  jobs: { active: number; review: number; newToday: number };
  alertsToday: number;
  sources: { active: number; joinPending: number };
  /** ETB from paid payments in the last 30 days. */
  revenue30d: number;
  beta: boolean;
}

export interface ReviewJobDto {
  id: string;
  title: string;
  company: string | null;
  employerLabel: string | null;
  /** Why it was held: "Asks applicants to pay", "Looks suspicious", "Couldn't classify". */
  reasons: string[];
  unclassified: boolean;
  firstSeenAt: string;
  summary: string;
  location: string | null;
  deadline: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  /** The original post (trimmed), to judge it. */
  postText: string | null;
}

export interface ReviewPage {
  items: ReviewJobDto[];
  nextCursor: string | null;
  total: number;
}

export interface AdminSourceDto {
  id: string;
  title: string;
  handle: string | null;
  kind: string;
  type: string;
  tier: number;
  isActive: boolean;
  joined: boolean;
  /** Added from the admin and waiting for the worker to join it. */
  joinPending: boolean;
  trust: number;
  linkPriority: number;
  posts7d: number;
  jobs7d: number;
  lastPostAt: string | null;
  notes: string | null;
}

export interface AdminSettingsDto {
  betaAllPro: boolean;
  unpaidJobs: "label" | "exclude";
  delivery: { maxJobAgeHours: number; roundupHourEat: number; quietFromEat: number; quietToEat: number };
  prices: PriceTable;
  planLimits: Record<Plan, PlanLimits>;
  cvPackPrices: Record<CvPackId, number>;
  unpaidCvCap: number;
  creators: { earnMonths: number };
  welcomePaywall: { enabled: boolean; delaySeconds: number };
  winback: { enabled: boolean; delayMinutes: number };
  /** Admin → TikTok slides. `times`: when each set goes out, "HH:MM" Addis Ababa. Everything is always filled in. */
  dailyPicks: { enabled: boolean; hourEat: number; times: Record<"pay" | "intl", string>; coverMinSalary: number; texts: SlideTexts };
  /** Background photo of each daily slide set: when it was uploaded (ISO), null = the plain default. */
  slideBackgrounds: Record<"pay" | "intl", string | null>;
}

/** A photo in the bank for the opening and closing slides (Admin → TikTok slides). */
export interface AdminSlidePhoto extends SlidePhoto {
  lastUsedAt: string | null;
}
export type SlidePhotoPatch = Partial<Pick<SlidePhoto, "time" | "goodFor" | "darkness" | "active">>;

/** Ask the worker for one post now: the same jobs as the last one with new photos and wording, or other jobs. */
export interface DailyPicksSendRequest {
  group: "pay" | "intl";
  style: CoverStyle;
  jobs: "same" | "new";
}

export const ADMIN_USER_PLAN_FILTERS = ["all", "free", "pro", "career", "expired"] as const;
export type AdminUserPlanFilter = (typeof ADMIN_USER_PLAN_FILTERS)[number];
export const ADMIN_USER_STATUS_FILTERS = ["all", "active_today", "active_7d", "set_up", "not_set_up", "paused", "blocked"] as const;
export type AdminUserStatusFilter = (typeof ADMIN_USER_STATUS_FILTERS)[number];

export interface AdminUserRow {
  id: string;
  telegramId: string;
  name: string;
  username: string | null;
  /** Active paid plan, else "free". */
  plan: Plan;
  planExpiresAt: string | null;
  /** Had a paid plan that has ended. */
  expired: boolean;
  onboarded: boolean;
  alertsPaused: boolean;
  blocked: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  alerts7d: number;
}

export interface AdminUsersPage {
  items: AdminUserRow[];
  nextCursor: string | null;
  total: number;
}

/* Admin → Payments: every checkout, newest first (admin grants are not payments). "failed" includes cancelled ones. */
export const ADMIN_PAYMENT_STATUS_FILTERS = ["all", "paid", "failed", "pending"] as const;
export type AdminPaymentStatusFilter = (typeof ADMIN_PAYMENT_STATUS_FILTERS)[number];
export const ADMIN_PAYMENT_RANGES = ["today", "7d", "30d", "all"] as const;
export type AdminPaymentRange = (typeof ADMIN_PAYMENT_RANGES)[number];

export interface AdminPaymentRow {
  id: string;
  userId: string;
  name: string;
  username: string | null;
  status: "paid" | "failed" | "pending";
  amount: number;
  /** "Pro (1 month)", "Job hunt CV pack". */
  item: string;
  /** "telebirr", "CBE Mobile Banking"… */
  method: string | null;
  /** Why it failed, in a few words. */
  reason: string | null;
  /** Failed, but they paid for something after it. */
  paidLater: boolean;
  /** When it was paid, else when it was started. */
  at: string;
}

export interface AdminPaymentsPage {
  items: AdminPaymentRow[];
  nextCursor: string | null;
  /** For the chosen range, whatever the status filter. */
  totals: { paid: number; paidAmount: number; failed: number; failedPeople: number; pending: number };
}

export interface AdminUserDetail extends AdminUserRow {
  /** Deep-link source of their first /start (e.g. "fb_ad"). */
  startParam: string | null;
  preferences: {
    professions: string[];
    categories: string[];
    degrees: string[];
    cities: string[];
    experience: string | null;
    salary: string | null;
  } | null;
  stats: {
    alertsTotal: number;
    lockedTotal: number;
    /** Job pages opened in the Mini App (all time / last 7 days). */
    jobViews: number;
    jobViews7d: number;
    /** "View on <source>" presses (all time) and how many different jobs. */
    sourceClicks: number;
    sourceClickJobs: number;
    savedJobs: number;
    /** Days (Addis Ababa) with any activity in the last 30 days. */
    activeDays30: number;
    /** CVs made (deleted ones included: they still count). */
    cvs: { total: number; created: number; improved: number; tailored: number; locked: number; deleted: number };
  };
  /** Their latest CVs, newest first. */
  recentCvs: { id: string; title: string; flow: string; charge: string; createdAt: string; deleted: boolean; jobTitle: string | null }[];
  /** Latest Mini App activity, newest first. */
  recentActivity: { kind: UserEventKind; at: string; jobId: string | null; jobTitle: string | null }[];
  /** Real payments and manual changes by admins (provider "admin", amount 0, status "granted" | "removed"). */
  payments: { id: string; plan: string; period: string; amount: number; status: string; createdAt: string; paidAt: string | null; byAdmin: string | null }[];
}

/** Mini App activity we record (`UserEvent.kind`). */
/** paywall_view: the paywall sheet opened (UserEvent.ref = its reason). apply_click: the job page's direct Apply / email / call button. */
export const USER_EVENT_KINDS = ["app_open", "job_view", "source_click", "paywall_view", "apply_click"] as const;

/** Checkout sources and paywall reasons: lowercase words, "_" and ":" only. */
export const TRACKING_TAG = /^[a-z][a-z_:]{0,39}$/;
export type UserEventKind = (typeof USER_EVENT_KINDS)[number];

export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

/** One day (Addis Ababa) of Admin → Analytics. */
export interface AnalyticsDay {
  /** YYYY-MM-DD in Addis Ababa. */
  day: string;
  newUsers: number;
  setUp: number;
  /** Distinct people who opened the Mini App or used the bot (recorded opens). */
  activeUsers: number;
  jobViews: number;
  sourceClicks: number;
  alerts: number;
  cvs: number;
  /** ETB from paid payments. */
  revenue: number;
}

export interface AdminAnalyticsDto {
  days: AnalyticsRange;
  /** Since when Mini App activity (opens, job views, source clicks) is recorded; null = nothing yet. */
  trackingSince: string | null;
  active: { today: number; yesterday: number; d7: number; d30: number };
  users: { total: number; newToday: number; newInRange: number; setUp: number; blocked: number; paused: number; paidActive: number };
  engagement: { jobViews: number; jobViewers: number; sourceClicks: number; sourceClickers: number; applyClicks: number; alerts: number; alertsToday: number; savedJobs: number };
  /** New jobs in the range by how people can apply (`applyRoute`): straight to the employer, or only via the post. */
  applyRoutes: { link: number; email: number; phone: number; source: number };
  cvs: {
    total: number;
    today: number;
    inRange: number;
    /** People who ever made a CV. */
    makers: number;
    makersInRange: number;
    byFlow: { create: number; improve: number; tailor: number };
    /** In range, by how it was paid for: free_base | taster | plan | credit | purchase | locked. */
    byCharge: Record<string, number>;
  };
  revenue: { inRange: number; plans: number; packs: number; payments: number; payers: number };
  /** People who joined in the range, and how far they got. */
  funnel: { joined: number; setUp: number; viewedJob: number; clickedSource: number; madeCv: number; paid: number };
  series: AnalyticsDay[];
  topJobs: { id: string; title: string; company: string | null; views: number; clicks: number }[];
  payments: AnalyticsPayments;
  /** Last 8 rolling 7-day windows (newest last) since tracking began: people who looked at a job. */
  weeklyEngaged: WeeklyEngaged[];
}

/** One rolling 7-day window [from, to) for Admin → Analytics → Weekly engaged people. */
export interface WeeklyEngaged {
  from: string;
  to: string;
  /** Opened at least one job page (from an alert's See details, the feed or a shared link). */
  engaged: number;
  /** Set up and not blocked at the window's end: people who could get alerts. */
  reachable: number;
  /** Engaged this window and the one before. */
  returning: number;
  /** Engaged by opening a job they had been sent as an alert within the 24 h before. */
  fromAlerts: number;
}

/** Joined → first paid payment buckets, in order. */
export const JOIN_TO_PAY_BUCKETS = ["lt10m", "lt1h", "lt1d", "lt3d", "lt7d", "lt30d", "gte30d"] as const;
export type JoinToPayBucket = (typeof JOIN_TO_PAY_BUCKETS)[number];

/** Admin → Analytics → Payments: real checkouts (never admin grants) started in the range. */
export interface AnalyticsPayments {
  checkouts: number;
  paid: number;
  /** failed + cancelled (abandoned). */
  failed: number;
  pending: number;
  /**
   * Per place a checkout started (`Payment.source`: "paywall:<reason>", "plans_page", "cv_flow"; "untracked" = before tracking),
   * with paywall views (`UserEvent` paywall_view) for paywall sources.
   */
  bySource: { source: string; views: number; viewers: number; checkouts: number; paid: number; payers: number; revenue: number }[];
  /** People whose FIRST paid payment fell in the range: time since they joined. */
  joinToPay: { buckets: Record<JoinToPayBucket, number>; payers: number; medianHours: number | null };
  /** plan + period ("pro month", "cv_pack_m one_time"). */
  products: { plan: string; period: string; checkouts: number; paid: number; revenue: number }[];
  methods: { method: string; checkouts: number; paid: number }[];
  failures: { reason: string; count: number }[];
  /** Bot marketing messages sent in the range, and how many of those people paid within 24 h. */
  promos: { kind: string; sent: number; paid24h: number }[];
  failedPeople: FailedPaymentPeople;
}

/**
 * People with at least one failed or cancelled checkout in the range, each in one group:
 * alreadyPayers (had a paid payment before their first failure here), recovered (paid at some point after it),
 * lost (never paid: the win-back audience).
 */
export interface FailedPaymentPeople {
  people: number;
  alreadyPayers: number;
  recovered: number;
  lost: number;
  /** Recovered: time from their first failure to paying. */
  recovery: { lt10m: number; lt1h: number; lt1d: number; later: number };
  recoveryMedianMinutes: number | null;
  /** Lost: how long ago their last failure was. */
  lostRecency: { d1: number; d7: number; older: number };
  /** Lost people who blocked the bot (a message can't reach them). */
  lostBlocked: number;
  /** Lost: average failed checkouts per person. */
  lostAvgAttempts: number | null;
  /** Lost: why their last checkout failed, and the wallet it used. */
  lostReasons: { reason: string; count: number }[];
  lostWallets: { method: string; count: number }[];
}

export interface AdminGrantPlan {
  /** "free" removes any paid plan. */
  plan: Plan;
  /** Days to add (paid plans): extends the same plan from its end, else starts now. */
  days?: number;
}

/* ---------- CVs (GoMoxie engine) ---------- */

/** GoMoxie's canonical CV shape (kept loose here; the engine validates it). */
export interface CvContent {
  personal: { full_name?: string; title?: string; email?: string; phone?: string; location?: string; links?: { label: string; url: string }[] };
  summary?: string;
  experience?: { company?: string; role?: string; location?: string; start_date?: string; end_date?: string; bullets?: string[] }[];
  education?: { institution?: string; degree?: string; field?: string; start_date?: string; end_date?: string; honors?: string }[];
  skills?: string[];
  certifications?: { name?: string; issuer?: string; date?: string; url?: string }[];
  projects?: { name?: string; description?: string; tech?: string[]; url?: string }[];
  languages?: { language?: string; proficiency?: string }[];
  [section: string]: unknown;
}

export interface CvSummaryDto {
  id: string;
  title: string;
  kind: "base" | "tailored";
  flow: "create" | "improve" | "tailor";
  templateId: string;
  /** Made but not paid for: downloads are watermarked until unlocked. */
  locked: boolean;
  jobId: string | null;
  jobTitle: string | null;
  updatedAt: string;
}

export interface CvDetailDto extends CvSummaryDto {
  content: CvContent;
  baseCvId: string | null;
  /** Tailored CVs: requirements the person may not meet ("Team supervision"). */
  gaps: string[];
  /** Locked CVs: pack credits of the right kind the person has (≥1 = unlock without paying now). */
  unlockCredits: number;
  /** Follow-up questions the engine asked, to make the CV stronger. */
  questions: { id: string; question: string; reason?: string }[];
  /** Tailored CVs: what the job asks for (drives the score's job match). */
  jobRequirements: CvJobRequirements | null;
  /** AI polish and AI check are available on this CV (a paid plan, or the CV was paid for with a pack). */
  canPolish: boolean;
  /** Pack-paid CVs: AI runs left on this CV. Null when unmetered (paid plan) or not available. */
  aiLeft: { polish: number; review: number } | null;
}

/** What a job asks for, as GoMoxie's score engine reads it. */
export interface CvJobRequirements {
  title: string;
  seniority?: string;
  requiredSkills: string[];
  preferredSkills: string[];
  keywords?: string[];
}

export type CvPolishTarget = { kind: "summary" } | { kind: "bullets"; index?: number } | { kind: "skills" } | { kind: "headline" };

export interface CvPolishResponse {
  /** The CV with the rewrites applied (not saved yet; the editor decides). */
  content: CvContent;
  score: number;
  projectedScore: number;
}

export interface CvReviewTip {
  text: string;
  section?: string;
}

export interface CvPackDto {
  id: CvPackId;
  name: string;
  price: number;
  newCvs: number;
  tailored: number;
}

export interface CvQuotaDto {
  plan: Plan;
  /** Packs on sale (credits that never expire). */
  packs: CvPackDto[];
  /** Pack credits left. */
  credits: { new: number; tailor: number };
  /** Left in the current 30 days; null = unlimited. */
  newLeft: number | null;
  tailorLeft: number | null;
  /** The one free tailoring for everyone is still available. */
  freeTailoringAvailable: boolean;
  unpaidCount: number;
  unpaidCap: number;
}

export interface CvListDto {
  items: CvSummaryDto[];
  quota: CvQuotaDto;
}

export interface CvGenerateRequest {
  flow: "create" | "improve" | "tailor";
  /** create/improve: what the person told us, or their imported CV's text. */
  sourceText?: string;
  name?: string;
  email?: string;
  phone?: string;
  /** City / country line, e.g. "Addis Ababa, Ethiopia". */
  location?: string;
  /** What they want improved or changed, in their own words ("make it more senior", "use my work email"): done by the AI. */
  focus?: string;
  /** tailor: the job, and the base CV to tailor (default: the newest base CV). improve: a saved CV to improve (instead of sourceText). */
  jobId?: string;
  baseCvId?: string;
  /** create started from "tailor this job" with no CV yet: the base CV is free. */
  forJobId?: string;
  /**
   * A job post they pasted. create/improve: the same call tailors the CV to it, charged as one new CV.
   * tailor (no jobId): tailors baseCvId to it, charged as a tailored CV.
   */
  jobText?: string;
  templateId?: string;
}

export type CvGenerateResponse =
  | { status: "ok"; cv: CvDetailDto }
  /** Tailoring: the person's background doesn't fit this job at all. */
  | { status: "mismatch"; reason: string; missing: string[] };

export interface CvTemplateDto {
  id: string;
  name: string;
  category: string;
  /** Picture of the template with sample content. */
  previewUrl: string;
}

/** Marketing messages an admin can send by hand (Admin → Broadcast). */
export const BROADCAST_KINDS = ["upgrade", "cv", "packs", "setup", "premium", "cv_ready", "cbe"] as const;
export type BroadcastKind = (typeof BROADCAST_KINDS)[number];
/** Who gets it. Blocked and paused people never do. */
/** locked_cv: made a new CV they couldn't download and never had a free one (it opens free now). */
export const BROADCAST_AUDIENCES = ["free", "paid", "everyone", "no_cv", "not_set_up", "locked_cv"] as const;
export type BroadcastAudience = (typeof BROADCAST_AUDIENCES)[number];

export interface BroadcastRequest {
  kind: BroadcastKind;
  audience: BroadcastAudience;
  /** premium: the job to show (its employer stays hidden). */
  jobId?: string;
  /** Send only to the admin asking. */
  test?: boolean;
}

export interface BroadcastResult {
  /** People who will get it (1 for a test). */
  count: number;
}

/** Admin → Analytics: the failed-payment message for people already lost (catch-up). */
export interface WinbackCatchUpDto {
  /** People it would go to now (or, after sending, is going to). */
  eligible: number;
  /** The message one of them would get (HTML; a sample when nobody qualifies), null after sending. */
  example: string | null;
  /** Its picture (web path, /og/msg/retry?…), null after sending. */
  exampleImage: string | null;
}

/* ---------- Feedback (star ratings and questions with choices) ---------- */

export const FEEDBACK_KINDS = ["choice", "stars"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export interface FeedbackOption {
  id: string;
  label: string;
}

/** The choice id of "Other"; what they typed goes in the comment. */
export const FEEDBACK_OTHER = "other";
export const FEEDBACK_OPTIONS_MIN = 2;
export const FEEDBACK_OPTIONS_MAX = 10;
export const FEEDBACK_OPTION_CHARS = 60;

/** The feedback pop-up a user should see now (GET /me/feedback), or null. */
export interface FeedbackPromptDto {
  id: string;
  kind: FeedbackKind;
  question: string;
  /** choice only, "Other" included when the round offers it. */
  options: FeedbackOption[];
  /** False = no close button: they answer to continue. */
  allowClose: boolean;
}

/** Stars for a rating, an option's id for a question with choices. */
export type FeedbackAnswer = { stars: 1 | 2 | 3 | 4 | 5; comment?: string } | { choice: string; comment?: string };

/** Admin → Feedback: one round and its numbers. */
export interface AdminFeedbackRound {
  id: string;
  kind: FeedbackKind;
  /** choice only, without "Other". */
  options: FeedbackOption[];
  allowOther: boolean;
  allowClose: boolean;
  question: string;
  audience: (typeof FEEDBACK_AUDIENCES)[number];
  status: "active" | "stopped";
  createdAt: string;
  stoppedAt: string | null;
  /** People who saw the pop-up at least once. */
  shown: number;
  answered: number;
  /** Closed it and haven't answered. */
  skipped: number;
  average: number | null;
}

export interface AdminFeedbackDetail extends AdminFeedbackRound {
  /** How many gave each number of stars (index 0 = 1 star). */
  stars: [number, number, number, number, number];
  /** choice only: how many picked each option, in the order shown ("Other" last). */
  choices: (FeedbackOption & { count: number })[];
  /** Answers, newest first. */
  responses: {
    id: string;
    stars: number | null;
    choice: string | null;
    comment: string | null;
    answeredAt: string;
    user: { id: string; name: string; username: string | null; plan: Plan; joinedAt: string };
  }[];
}

export interface AdminFeedbackCreate {
  kind: FeedbackKind;
  question: string;
  audience: (typeof FEEDBACK_AUDIENCES)[number];
  allowClose: boolean;
  /** choice only: the labels, in the order shown. */
  options?: string[];
  allowOther?: boolean;
}

/** Changes to a live round. Choices can be added, never removed (answers point at them). */
export interface AdminFeedbackPatch {
  allowClose?: boolean;
  addOption?: string;
}

export const DEFAULT_FEEDBACK_QUESTION = "How is Gursha Jobs working for you?";
export const DEFAULT_CHOICE_QUESTION = "How did you hear about Gursha Jobs?";
/** Starting choices in Admin → Feedback; the admin edits them before starting. */
export const DEFAULT_CHOICE_OPTIONS = ["Gursha Jobs on TikTok", "A creator's video", "A Facebook ad", "A friend or someone I know"];

/** Who a round can go to (only people who finished setup). */
export const FEEDBACK_AUDIENCES = ["everyone", "free", "paid", "no_cv"] as const satisfies readonly BroadcastAudience[];

/**
 * What kind of source a channel or site is (Admin → Sources). "employer" (an employer's own channel or site) always
 * wins a job's link over job boards and copy channels; the rest keep their link priority.
 */
export const SOURCE_TYPES = ["employer", "original", "niche", "regional", "newspaper", "repost"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const SOURCE_TYPE_LABEL: Record<SourceType, string> = {
  employer: "Employer's own",
  original: "Job board",
  niche: "Niche board",
  regional: "Regional board",
  newspaper: "Newspaper",
  repost: "Copies jobs (aggregator)",
};

/* ---------- Admin: payments check (our records against Chapa's) ---------- */

/**
 * unrecorded = Chapa has the money, we closed it as failed (Settle records it);
 * unknown = Chapa has the money for a payment we don't have; not_at_chapa = we count it as paid, Chapa doesn't (refunded, reversed);
 * waiting = Chapa hasn't decided yet, we closed it (it is recorded by itself if the money comes).
 */
export type PaymentMismatchKind = "unrecorded" | "unknown" | "not_at_chapa" | "waiting";

export interface PaymentMismatchDto {
  kind: PaymentMismatchKind;
  /** Our payment; null for `unknown`. */
  paymentId: string | null;
  userId: string | null;
  name: string | null;
  plan: string | null;
  period: string | null;
  /** ETB, without Chapa's fee. */
  amount: number;
  method: string | null;
  chapaReference: string;
  chapaStatus: string;
  createdAt: string;
}

export interface PaymentCheckDto {
  days: number;
  /** Payments Chapa listed in the range. */
  checked: number;
  chapa: { count: number; total: number };
  ours: { count: number; total: number };
  mismatches: PaymentMismatchDto[];
}

/** recorded = plan or pack activated; covered = recorded, the plan had already been given by hand; not_paid = Chapa doesn't say it's paid. */
export type SettleOutcome = "recorded" | "covered" | "not_paid" | "already_paid";
