import { PAID_PLANS, type PaidPlan } from "./enums";
import { CV_PACK_CONTENTS, CV_PACKS, PLAN_NAME, SOLD_PERIODS, type CvPackId } from "./plans";

/**
 * Failed-payment help: the in-app tip after a failed try, and the bot's win-back message
 * (worker `delivery/winback.ts` a few minutes after a failed checkout; Admin → Analytics catch-up).
 * Reasons come from the friendly messages billing saves (`failureMessage` in billing.rules.ts), with
 * Chapa's raw wording as a fallback.
 */

export type PayFailReason = "cancelled" | "pin" | "expired" | "money" | "phone" | "other";

export function payFailReason(error: string | null | undefined): PayFailReason {
  const e = (error ?? "").toLowerCase();
  if (/enough money|insufficient|balance|fund/.test(e)) return "money";
  if (/expired|timeout|time out/.test(e)) return "expired";
  if (/\bpin\b|or code|otp|invalid code/.test(e)) return "pin";
  if (/registered|phone number|invalid_format|msisdn/.test(e)) return "phone";
  if (/cancel|declin|reject/.test(e)) return "cancelled";
  return "other";
}

/** Wallet display names (Chapa method ids). */
export function walletName(method: string | null | undefined): string {
  switch (method) {
    case "telebirr":
      return "telebirr";
    case "cbebirr":
      return "CBE Birr";
    case "mpesa":
      return "M-Pesa";
    case "awashbirr":
      return "Awash Birr";
    case "ebirr":
      return "E-Birr";
    case "cbebank":
    case "hosted:cbebank":
      return "CBE Mobile Banking";
    default:
      return "your wallet";
  }
}

/** Shown before paying with a wallet (not the bank/card page). */
export function payPromptTip(method: string | null | undefined): string {
  const w = walletName(method);
  return `${w === "your wallet" ? "Your wallet" : w} will send a prompt to this phone. Approve it within a minute with your ${w} PIN, the one you use to send money.`;
}

/** Shown under the reason when a try failed. */
export function payFailTip(reason: PayFailReason, method: string | null | undefined): string {
  const w = walletName(method);
  switch (reason) {
    case "cancelled":
      return `When the prompt appears, enter your ${w} PIN to approve it instead of cancelling.`;
    case "pin":
      return `Use the PIN you use to send money in ${w}.`;
    case "expired":
      return `Approve the prompt within a minute. No prompt? Open the ${w} app and check there.`;
    case "money":
      return `Top up your ${w} account, then try again.`;
    case "phone":
      return `Use the phone number registered with ${w}.`;
    default:
      return "Check the phone number and wallet, then try again.";
  }
}

/** What a payment row was for, in words: "Pro (1 month)", "Job hunt CV pack". */
export function purchaseLabel(plan: string, period: string): string {
  if ((CV_PACKS as readonly string[]).includes(plan)) return `the ${CV_PACK_CONTENTS[plan as CvPackId].name} CV pack`;
  const name = PLAN_NAME[plan as PaidPlan] ?? plan;
  return period === "quarter" ? `${name} (3 months)` : period === "week" ? `${name} (1 week)` : `${name} (1 month)`;
}

/**
 * Mini App path that reopens the same purchase ready to pay: /app/plans?retry=pro_month&src=winback.
 * Null for things that can't be bought any more (weekly plans, single CVs).
 */
export function retryPath(plan: string, period: string): string | null {
  if ((CV_PACKS as readonly string[]).includes(plan)) return `/app/plans?retry=${plan}&src=winback`;
  if ((PAID_PLANS as readonly string[]).includes(plan) && (SOLD_PERIODS as readonly string[]).includes(period)) {
    return `/app/plans?retry=${plan}_${period}&src=winback`;
  }
  return null;
}

/** The ?retry= value back into a purchase (null when it's not something we sell). */
export function parseRetry(value: string | null): { kind: "plan"; plan: PaidPlan; period: (typeof SOLD_PERIODS)[number] } | { kind: "pack"; pack: CvPackId } | null {
  if (!value) return null;
  if ((CV_PACKS as readonly string[]).includes(value)) return { kind: "pack", pack: value as CvPackId };
  const [plan, period] = value.split("_");
  if ((PAID_PLANS as readonly string[]).includes(plan ?? "") && (SOLD_PERIODS as readonly string[]).includes(period ?? "")) {
    return { kind: "plan", plan: plan as PaidPlan, period: period as (typeof SOLD_PERIODS)[number] };
  }
  return null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The bot's win-back message (HTML). No emoji (bot copy rule). */
export function winbackText(p: { reason: PayFailReason; plan: string; period: string; method: string | null }): string {
  const w = esc(walletName(p.method));
  const what = esc(purchaseLabel(p.plan, p.period));
  const noMoney = "No money was taken.";
  switch (p.reason) {
    case "cancelled":
      return `<b>Your payment wasn't finished</b>\n\nYou started paying for ${what}, but it was cancelled on your phone. ${noMoney}\n\nWant to try again? It takes a few seconds: tap Try again, then approve the prompt with your ${w} PIN.`;
    case "pin":
      return `<b>The ${w} PIN didn't match</b>\n\nYour payment for ${what} didn't go through. ${noMoney}\n\nUse the PIN you use to send money in ${w}. Tap Try again whenever you're ready.`;
    case "expired":
      return `<b>The payment prompt timed out</b>\n\nYour payment for ${what} wasn't approved in time. ${noMoney}\n\nTap Try again, then approve the prompt within a minute. No prompt? Open the ${w} app and check there.`;
    case "money":
      return `<b>Your payment didn't go through</b>\n\nThere wasn't enough money in your ${w} account for ${what}. ${noMoney}\n\nTop up and tap Try again whenever you're ready.`;
    case "phone":
      return `<b>Your payment didn't go through</b>\n\nThe phone number didn't match a ${w} account. ${noMoney}\n\nTap Try again and use the number registered with ${w}.`;
    default:
      return `<b>Your payment didn't go through</b>\n\nYour payment for ${what} didn't go through. ${noMoney}\n\nTap Try again to finish it.`;
  }
}

export const WINBACK_BUTTON = "Try again";

export const PAY_FAIL_REASONS: readonly PayFailReason[] = ["cancelled", "pin", "expired", "money", "phone", "other"];

/**
 * The picture on the win-back message (web `/og/msg/retry`): the reason, the wallet, what they were buying and
 * the amount. Only known values go in (the route checks them again), never free text.
 */
export function winbackImage(p: { reason: PayFailReason; plan: string; period: string; method: string | null; amount: number }): string {
  const what = (CV_PACKS as readonly string[]).includes(p.plan) ? p.plan : `${p.plan}_${p.period}`;
  // Every value is [a-z0-9_] only, so nothing needs escaping.
  const clean = (s: string) => s.replace(/[^a-z0-9_]/gi, "").slice(0, 30);
  const wallet = p.method ? clean(p.method).slice(0, 20) : "";
  return `/og/msg/retry?r=${p.reason}&p=${clean(what)}&a=${Math.max(0, Math.round(p.amount))}${wallet ? `&w=${wallet}` : ""}`;
}
