import { createHmac, timingSafeEqual } from "node:crypto";
import { PERIOD_DAYS, type BillingPeriod, type PaidPlan, type PaymentMismatchKind } from "@ethio/shared";

/** Pure billing rules (plan periods, Chapa's statuses, amounts, phones, webhook signatures), unit-tested. */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a newly paid period starts and ends. Renewing the same plan extends it
 * from the current end; switching plans (e.g. Pro → Career) starts now, so the
 * user gets the better plan immediately.
 */
export function nextPlanPeriod(
  user: { plan: string; planExpiresAt: Date | null },
  bought: { plan: PaidPlan; period: BillingPeriod },
  now: Date,
): { start: Date; end: Date } {
  const active = user.planExpiresAt !== null && user.planExpiresAt > now;
  const start = active && user.plan === bought.plan ? user.planExpiresAt! : now;
  return { start, end: new Date(start.getTime() + PERIOD_DAYS[bought.period] * DAY_MS) };
}

export type PayState = "pending" | "paid" | "failed" | "cancelled";

/** Chapa v2 payment statuses (verify API: SUCCESS/PENDING/…; webhooks: lowercase) → ours. */
export function chapaState(status: string | null | undefined): PayState {
  switch ((status ?? "").toUpperCase()) {
    case "SUCCESS":
      return "paid";
    case "FAILED":
    case "BLOCKED":
    case "EXPIRED":
      return "failed";
    case "CANCELLED":
      return "cancelled";
    default:
      return "pending"; // PENDING, INCOMPLETE, AUTH_NEEDED, unknown
  }
}

/** Birr → the integer cents Chapa v2 takes and reports. */
export const toCents = (birr: number) => Math.round(birr * 100);

/**
 * A verified payment covers the price: Chapa reports cents (number or string). At least the price
 * passes (a fee may be on top); less fails. A missing amount passes (the reference already ties it to us).
 */
export function amountCovers(expectedBirr: number, reportedCents: string | number | null | undefined): boolean {
  if (reportedCents === undefined || reportedCents === null || reportedCents === "") return true;
  const n = typeof reportedCents === "number" ? reportedCents : Number(String(reportedCents).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= toCents(expectedBirr) - 1;
}

/**
 * The phone as Ethiopian wallets want it: 10 digits, 09… (telebirr, CBE Birr…) or 07… (M-Pesa, Safaricom).
 * Accepts +251 / 251 / 0 prefixes, spaces and dashes. Null when it isn't a valid number.
 */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  let local: string;
  if (/^251[79]\d{8}$/.test(digits)) local = `0${digits.slice(3)}`;
  else if (/^0[79]\d{8}$/.test(digits)) local = digits;
  else if (/^[79]\d{8}$/.test(digits)) local = `0${digits}`;
  else return null;
  return local;
}

/** Our reference for Chapa (`merchant_reference`, at most 20 characters): "gj" + 18 hex of the payment id. */
export function merchantReference(paymentId: string): string {
  return `gj${paymentId.replace(/-/g, "").slice(0, 18)}`;
}

/**
 * Chapa's webhook signature: `x-chapa-signature` is the hex HMAC-SHA256 of the exact request body,
 * keyed with the webhook secret. Compared in constant time.
 */
export function chapaSignatureValid(rawBody: Buffer | string, signature: string | string[] | undefined, secret: string): boolean {
  const sig = Array.isArray(signature) ? signature[0] : signature;
  if (!sig || !secret) return false;
  const want = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(sig.trim().toLowerCase());
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What to tell people when a payment didn't go through, from Chapa's reason (never raw codes). */
export function failureMessage(state: PayState, reason?: string | null): string {
  if (state === "cancelled") return "The payment was cancelled on your phone.";
  const r = (reason ?? "").toLowerCase();
  if (/cancel|declin|reject/.test(r)) return "The payment was cancelled on your phone.";
  if (/insufficient|balance|fund/.test(r)) return "There wasn't enough money in the account.";
  if (/expire|timeout|time out/.test(r)) return "The prompt on your phone expired before it was approved.";
  if (/pin|otp|invalid code|wrong/.test(r)) return "The PIN or code was wrong.";
  if (/not registered|not found|invalid (phone|mobile|msisdn)|no account/.test(r)) return "That phone number isn't registered with this wallet.";
  return "The payment didn't go through.";
}

/** Money Chapa holds for us, in Birr: the amount without the fee when the customer paid it on top. */
export const netBirr = (p: { amountCents: number; feeCents: number }) => Math.round(p.amountCents - p.feeCents) / 100;

interface OurPayment {
  id: string;
  status: string;
  amount: number;
  providerTxnId: string | null;
}

/** Offered by Chapa but left out of the pay form: nobody had ever paid with M-Pesa (user decision 2026-12-23). */
const NOT_OFFERED = new Set(["mpesa"]);

/** What the pay form offers, in its order (user decision 2026-12-23): telebirr, CBE Mobile Banking, then the other wallets. */
export function offeredPayMethods<M extends { id: string }>(list: M[]): M[] {
  const order = ["telebirr", "cbebank", "cbebirr", "awashbirr"];
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return list.filter((m) => !NOT_OFFERED.has(m.id)).sort((a, b) => rank(a.id) - rank(b.id));
}

/** Matches Chapa's list to our Chapa payments (by their reference, else ours) and says where they disagree. */
export function comparePayments<L extends { chapaReference: string; merchantReference: string | null; status: string }, P extends OurPayment>(
  listed: L[],
  ours: P[],
): { kind: PaymentMismatchKind; chapa: L; payment: P | null }[] {
  const byRef = new Map(ours.filter((p) => p.providerTxnId).map((p) => [p.providerTxnId!, p]));
  const byOurs = new Map(ours.map((p) => [merchantReference(p.id), p]));
  const out: { kind: PaymentMismatchKind; chapa: L; payment: P | null }[] = [];
  for (const chapa of listed) {
    const payment = byRef.get(chapa.chapaReference) ?? (chapa.merchantReference ? byOurs.get(chapa.merchantReference) : undefined) ?? null;
    const paidThere = chapaState(chapa.status) === "paid";
    if (paidThere && !payment) out.push({ kind: "unknown", chapa, payment });
    else if (!payment || payment.status === "pending") continue; // not ours, or still being checked
    else if (paidThere && payment.status !== "paid") out.push({ kind: "unrecorded", chapa, payment });
    else if (!paidThere && payment.status === "paid") out.push({ kind: "not_at_chapa", chapa, payment });
    else if (chapa.status.toUpperCase() === "PENDING") out.push({ kind: "waiting", chapa, payment });
  }
  return out;
}

/**
 * A late payment whose plan an admin already gave by hand (after the person tried to pay): that grant is
 * what they paid for, so recording the money must not add the plan a second time. Each grant covers one payment.
 */
export function coveringGrant<G extends { plan: string; createdAt: Date; periodStart: Date | null; periodEnd: Date | null }>(
  payment: { plan: string; createdAt: Date },
  grants: G[],
  otherPaid: { periodStart: Date | null; periodEnd: Date | null }[],
): G | null {
  const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();
  return (
    grants
      .filter((g) => g.plan === payment.plan && g.createdAt > payment.createdAt && g.periodStart && g.periodEnd)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .find((g) => !otherPaid.some((p) => same(p.periodStart, g.periodStart) && same(p.periodEnd, g.periodEnd))) ?? null
  );
}
