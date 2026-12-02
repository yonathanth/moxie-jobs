import { z } from "zod";

/**
 * Creators: people we give a referral link (t.me/<bot>?start=c_<code>, or ?startapp=c_<code>).
 * Brand-new users who join through it are theirs for good (User.creatorId); every payment such
 * a user makes within `settings.creators.earnMonths` of joining earns the creator `shareBps`.
 */

/** Deep-link prefix of a creator link's start parameter. */
export const CREATOR_PARAM_PREFIX = "c_";

/** Creator codes: lowercase letters, digits and _, 3–32 long (fits Telegram's 64-char start param). */
export const CREATOR_CODE = /^[a-z0-9_]{3,32}$/;

export const CREATOR_STATUSES = ["active", "paused"] as const;
export type CreatorStatus = (typeof CREATOR_STATUSES)[number];

/** The creator code in a start parameter ("c_abebe" → "abebe"), or null. Case-insensitive. */
export function creatorCodeFromParam(param: string | null | undefined): string | null {
  if (!param || !param.toLowerCase().startsWith(CREATOR_PARAM_PREFIX)) return null;
  const code = param.slice(CREATOR_PARAM_PREFIX.length).toLowerCase();
  return CREATOR_CODE.test(code) ? code : null;
}

export function creatorLink(botUsername: string, code: string): string {
  return `https://t.me/${botUsername.replace(/^@/, "")}?start=${CREATOR_PARAM_PREFIX}${code}`;
}

/** The creator's cut of a payment in whole ETB, rounded down (we never owe a fraction). */
export function creatorCut(grossEtb: number, shareBps: number): number {
  if (!Number.isFinite(grossEtb) || !Number.isFinite(shareBps) || grossEtb <= 0 || shareBps <= 0) return 0;
  return Math.floor((grossEtb * Math.min(shareBps, 10_000)) / 10_000);
}

/** Whether a payment made at `paidAt` still earns the creator: within `earnMonths` of joining (0 = forever). */
export function earnsCommission(joinedAt: Date, paidAt: Date, earnMonths: number): boolean {
  if (paidAt < joinedAt) return false;
  if (!earnMonths) return true;
  const until = new Date(joinedAt);
  until.setUTCMonth(until.getUTCMonth() + earnMonths);
  return paidAt < until;
}

/** "20%" / "12.5%" from basis points. */
export function formatShare(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/* ---------- API shapes ---------- */

export const creatorCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    code: z.string().trim().toLowerCase().regex(CREATOR_CODE, "3–32 lowercase letters, digits or _"),
    shareBps: z.number().int().min(0).max(10_000),
    /** Their Telegram @username or numeric id (they must have opened the bot). Optional. */
    account: z.string().trim().max(64).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreatorCreate = z.infer<typeof creatorCreateSchema>;

export const creatorPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    shareBps: z.number().int().min(0).max(10_000),
    status: z.enum(CREATOR_STATUSES),
    /** "" unlinks their account. */
    account: z.string().trim().max(64),
    note: z.string().trim().max(500),
  })
  .partial()
  .strict();
export type CreatorPatch = z.infer<typeof creatorPatchSchema>;

export const creatorPayoutSchema = z
  .object({
    amountEtb: z.number().int().min(1).max(10_000_000),
    method: z.string().trim().max(60).optional(),
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreatorPayoutRequest = z.infer<typeof creatorPayoutSchema>;

/** Totals for a creator's link. Money in ETB. */
export interface CreatorTotals {
  /** People who joined through the link. */
  joined: number;
  /** …of whom finished setup. */
  setUp: number;
  /** …of whom have paid at least once. */
  paying: number;
  /** …with a paid plan running now. */
  payingNow: number;
  /** What they paid (payments that earned the creator). */
  revenueEtb: number;
  earnedEtb: number;
  paidOutEtb: number;
  /** earned − paid out. */
  owedEtb: number;
}

export interface CreatorDayStat {
  /** Addis Ababa date, YYYY-MM-DD. */
  date: string;
  joined: number;
  payments: number;
  earnedEtb: number;
}

export interface CreatorPayoutDto {
  id: string;
  amountEtb: number;
  method: string | null;
  reference: string | null;
  note: string | null;
  paidAt: string;
}

/** What a creator sees in Profile (totals only: never who joined). */
export interface MyCreatorDto {
  name: string;
  code: string;
  link: string;
  shareBps: number;
  status: CreatorStatus;
  /** Months after joining that a person's payments earn (0 = forever). */
  earnMonths: number;
  totals: CreatorTotals;
  /** Last 30 days. */
  days: CreatorDayStat[];
  payouts: CreatorPayoutDto[];
}

export interface AdminCreatorRow {
  id: string;
  name: string;
  code: string;
  link: string;
  shareBps: number;
  status: CreatorStatus;
  account: { id: string; name: string; username: string | null } | null;
  createdAt: string;
  totals: CreatorTotals;
}

export interface AdminCreatorDetail extends AdminCreatorRow {
  note: string | null;
  earnMonths: number;
  days: CreatorDayStat[];
  payouts: (CreatorPayoutDto & { paidBy: string | null })[];
}
