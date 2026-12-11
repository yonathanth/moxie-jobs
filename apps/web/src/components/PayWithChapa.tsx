"use client";

import clsx from "clsx";
import { Check, ExternalLink, Landmark, ShieldCheck, Smartphone, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  HOSTED_METHOD,
  payFailReason,
  payFailTip,
  payPromptTip,
  type BillingPeriod,
  type CvPackId,
  type PaidPlan,
  type PaymentDto,
  type PayMethodDto,
} from "@ethio/shared";
import { usePackCheckout } from "@/components/cv/hooks";
import { useCheckout, usePayMethods, usePayment, usePaymentOtp } from "@/components/miniapp/hooks";
import { useSession } from "@/components/miniapp/session";
import { localPhone } from "@/lib/phone";
import { formatBirr } from "@/lib/plans";
import { getWebApp, haptic } from "@/lib/telegram";
import { Button, ErrorText, IconTile, ModalActions, Skeleton, Spinner } from "./ui";

/**
 * Paying inside the Mini App (Chapa direct charge, no redirect):
 *   pick a wallet or bank → the phone number on it → Pay → Chapa sends a prompt to that phone →
 *   they approve it with their PIN (or type the code some wallets send) → we see it and call onPaid.
 * "Bank or card" (last option) opens Chapa's own payment page instead (banks like CBE Mobile Banking, cards);
 * the app waits for it the same way. Used by the paywall, the Plans page and the CV pack flows. Renders only its content: the caller
 * provides the sheet, modal or page around it.
 */

/** source: where the checkout started, saved on the payment for stats ("paywall:<reason>", "plans_page", "cv_flow"). */
export type Purchase = ({ kind: "plan"; plan: PaidPlan; period: BillingPeriod } | { kind: "pack"; pack: CvPackId; cvId?: string }) & { source?: string };

const SAVED_KEY = "mj:pay";

function readSaved(): { method?: string; phone?: string } {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY) ?? "{}") as { method?: string; phone?: string };
  } catch {
    return {};
  }
}

function save(method: string, phone: string) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify({ method, phone }));
  } catch {
    // Not saved (private mode): they type it again next time.
  }
}

/**
 * "Bank or card" (Chapa's hosted page) is off: on our account Chapa only offers the same four wallets there
 * (GET /v2/payments/methods lists no banks or cards). Turn it on once Chapa enables banks/cards.
 */
const OFFER_BANK_OR_CARD = false;

/** The last option: Chapa's page, for banks and cards that can't be charged from here. */
const BANK_OR_CARD: PayMethodDto = { id: HOSTED_METHOD, name: "Bank or card", logo: null, minAmount: 1 };

/** Chapa's page opens in Telegram's browser (over the Mini App); outside Telegram, a new tab. */
function openPayPage(url: string) {
  const wa = getWebApp();
  if (wa) wa.openLink(url);
  else window.open(url, "_blank", "noopener");
}

type Step =
  | { kind: "form" }
  | { kind: "approve"; paymentId: string; auth: "ussd" | "otp"; method: PayMethodDto; phone: string }
  | { kind: "page"; paymentId: string; url: string };

export function PayWithChapa({
  purchase,
  amount,
  label,
  onPaid,
  onCancel,
}: {
  purchase: Purchase;
  /** The price in Birr (shown; the server charges its own price). */
  amount: number;
  /** What they're buying: "Pro · 1 month", "Job hunt CV pack". */
  label: string;
  onPaid: (payment: PaymentDto) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "form" });
  if (step.kind === "page") {
    return <OnPayPage key={step.paymentId} step={step} amount={amount} onPaid={onPaid} onRetry={() => setStep({ kind: "form" })} />;
  }
  if (step.kind === "approve") {
    return (
      <Approve
        key={step.paymentId}
        step={step}
        amount={amount}
        onPaid={onPaid}
        onRetry={() => setStep({ kind: "form" })}
        onCancel={onCancel}
      />
    );
  }
  return <PayForm purchase={purchase} amount={amount} label={label} onStarted={(s) => setStep(s)} onCancel={onCancel} />;
}

function PayForm({
  purchase,
  amount,
  label,
  onStarted,
  onCancel,
}: {
  purchase: Purchase;
  amount: number;
  label: string;
  onStarted: (s: Exclude<Step, { kind: "form" }>) => void;
  onCancel: () => void;
}) {
  const { me } = useSession();
  const methods = usePayMethods();
  const plan = useCheckout();
  const pack = usePackCheckout();
  const busy = plan.isPending || pack.isPending;
  const error = plan.error ?? pack.error;

  const [saved] = useState(readSaved);
  const [methodId, setMethodId] = useState<string | null>(saved.method ?? null);
  const [phone, setPhone] = useState(saved.phone ?? (me.cvContact?.phone ? (localPhone(me.cvContact.phone) ?? "") : ""));
  const [touched, setTouched] = useState(false);

  const list = methods.data ?? [];
  // Wallets Chapa can charge from here, then "Bank or card" (only when payments work at all).
  const usable = [...list.filter((m) => m.minAmount <= amount), ...(OFFER_BANK_OR_CARD && list.length ? [BANK_OR_CARD] : [])];
  const method = usable.find((m) => m.id === methodId) ?? usable[0] ?? null;
  const normalized = localPhone(phone);
  const isPage = method?.id === HOSTED_METHOD;
  const phoneError = isPage
    ? null
    : !normalized
    ? "Enter a 10-digit number, like 0912345678."
    : method?.id === "mpesa" && !normalized.startsWith("07")
      ? "M-Pesa numbers start with 07."
      : null;

  const pay = () => {
    setTouched(true);
    if (!method || phoneError || (!isPage && !normalized)) {
      haptic.error();
      return;
    }
    haptic.select();
    const number = normalized ?? "";
    if (!isPage) save(method.id, number);
    const done = {
      onSuccess: (r: { paymentId: string; auth: "ussd" | "otp" | "redirect"; url?: string }) => {
        if (r.auth === "redirect" && r.url) {
          openPayPage(r.url);
          onStarted({ kind: "page", paymentId: r.paymentId, url: r.url });
        } else onStarted({ kind: "approve", paymentId: r.paymentId, auth: r.auth === "otp" ? "otp" : "ussd", method, phone: number });
      },
      onError: () => haptic.error(),
    };
    if (purchase.kind === "plan") plan.mutate({ plan: purchase.plan, period: purchase.period, method: method.id, phone: number, source: purchase.source }, done);
    else pack.mutate({ pack: purchase.pack, cvId: purchase.cvId, method: method.id, phone: number, source: purchase.source }, done);
  };

  return (
    <div>
      <p className="text-[13px] font-medium text-hint">{label}</p>
      <h2 className="mt-0.5 text-xl font-bold tracking-tight">Pay {formatBirr(amount)}</h2>

      <p className="mt-5 text-[15px] font-semibold">Pay with</p>
      {methods.isPending ? (
        <div className="mt-2.5 grid grid-cols-2 gap-2.5">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[52px] rounded-2xl" />
          ))}
        </div>
      ) : methods.isError ? (
        <div className="mt-2.5">
          <ErrorText>Couldn&apos;t load payment options.</ErrorText>
          <Button variant="secondary" className="mt-2" onClick={() => void methods.refetch()}>
            Try again
          </Button>
        </div>
      ) : usable.length === 0 ? (
        <p className="mt-2.5 text-[14px] text-hint">Payments aren&apos;t available right now. Please try again later.</p>
      ) : (
        <div className="mt-2.5 grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Pay with">
          {usable.map((m) => {
            const selected = method?.id === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  haptic.select();
                  setMethodId(m.id);
                }}
                className={clsx(
                  "relative flex h-[52px] items-center gap-2.5 rounded-2xl border px-3 text-left transition-colors",
                  selected ? "border-ink bg-surface ring-1 ring-ink" : "border-separator bg-surface",
                )}
              >
                {m.id === HOSTED_METHOD ? (
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-neutral-100 text-hint">
                    <Landmark className="size-4" />
                  </span>
                ) : m.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- Chapa's logo files
                  <img src={m.logo} alt="" className="size-7 shrink-0 rounded-md object-contain" />
                ) : (
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-neutral-100 text-[12px] font-bold text-hint">{m.name.slice(0, 1)}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{m.name}</span>
                {selected && <Check className="size-4 shrink-0" strokeWidth={3} />}
              </button>
            );
          })}
        </div>
      )}

      {isPage ? (
        <p className="mt-4 text-[13px] text-hint">Chapa&apos;s payment page opens. Pay there with your bank (CBE Mobile Banking and others) or a card, then come back here.</p>
      ) : (
      <label className="mt-5 block">
        <span className="text-[15px] font-semibold">{method ? `Phone number on ${method.name}` : "Phone number"}</span>
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={method?.id === "mpesa" ? "07xxxxxxxx" : "09xxxxxxxx"}
          className={clsx(
            "mt-2 h-12 w-full rounded-xl border bg-surface px-3.5 text-[16px] tracking-wide outline-none focus:border-ink",
            touched && phoneError ? "border-danger" : "border-separator",
          )}
        />
      </label>
      )}
      {!isPage && touched && phoneError && <p className="mt-1.5 text-[13px] text-danger">{phoneError}</p>}
      {!isPage && method && <p className="mt-2 text-[12px] leading-snug text-hint">{payPromptTip(method.id)}</p>}

      {error && (
        <div className="mt-3">
          <ErrorText>{error.message}</ErrorText>
        </div>
      )}
      <ModalActions className="!gap-2">
        <Button variant="accent" loading={busy} disabled={!method} onClick={pay}>
          {isPage ? `Continue to payment page · ${formatBirr(amount)}` : `Pay ${formatBirr(amount)}`}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-hint">
          <ShieldCheck className="size-3.5 shrink-0" />
          {isPage ? "Secure payment by Chapa." : "Secure payment by Chapa. You approve it on your phone."}
        </p>
      </ModalActions>
    </div>
  );
}

/** Waiting for them to approve on their phone (or type the code), then hands back. */
function Approve({
  step,
  amount,
  onPaid,
  onRetry,
  onCancel,
}: {
  step: Extract<Step, { kind: "approve" }>;
  amount: number;
  onPaid: (p: PaymentDto) => void;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const status = usePayment(step.paymentId);
  const otp = usePaymentOtp(step.paymentId);
  const [code, setCode] = useState("");
  const state = status.data?.status ?? "pending";
  const handed = useRef(false);

  useEffect(() => {
    if (state === "paid" && status.data && !handed.current) {
      handed.current = true;
      haptic.success();
      onPaid(status.data);
    } else if (state === "failed" || state === "cancelled") {
      haptic.error();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (state === "failed" || state === "cancelled") {
    return (
      <div className="flex flex-col items-center pt-2 text-center">
        <XCircle className="size-10 text-danger" />
        <h2 className="mt-3 text-xl font-bold tracking-tight">{state === "cancelled" ? "Payment cancelled" : "Payment didn't go through"}</h2>
        <p className="mt-1.5 text-[15px] text-hint">{status.data?.error ?? "The payment didn't go through."} No money was taken.</p>
        <p className="mt-2 text-[13px] leading-snug text-hint">{payFailTip(payFailReason(state === "cancelled" ? "cancelled" : status.data?.error), step.method.id)}</p>
        <ModalActions className="!gap-2 self-stretch">
          <Button onClick={onRetry}>Try again</Button>
          <Button variant="ghost" onClick={onCancel}>
            Not now
          </Button>
        </ModalActions>
      </div>
    );
  }

  if (state === "paid") {
    return (
      <div className="flex flex-col items-center pt-2 text-center">
        <IconTile tone="emerald">
          <Check className="size-5" strokeWidth={3} />
        </IconTile>
        <h2 className="mt-3 text-xl font-bold tracking-tight">Payment received</h2>
        <div className="mt-3">
          <Spinner size="xs" />
        </div>
      </div>
    );
  }

  const isOtp = step.auth === "otp";
  return (
    <div className="flex flex-col items-center pt-2 text-center">
      <IconTile tone="neutral">
        <Smartphone className="size-5" />
      </IconTile>
      <h2 className="mt-3 text-xl font-bold tracking-tight">{isOtp ? "Enter the code" : "Approve on your phone"}</h2>
      <p className="mt-1.5 text-[15px] text-hint">
        {isOtp
          ? `${step.method.name} sent a code to ${step.phone}. Type it here to pay ${formatBirr(amount)}.`
          : `We sent a request for ${formatBirr(amount)} to ${step.phone} on ${step.method.name}. Open it on your phone and enter your PIN.`}
      </p>

      {isOtp ? (
        <div className="mt-4 w-full">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
            placeholder="Code"
            className="h-12 w-full rounded-xl border border-separator bg-surface px-3.5 text-center text-[18px] tracking-[0.3em] outline-none focus:border-ink"
          />
          {otp.error && (
            <div className="mt-2">
              <ErrorText>{otp.error.message}</ErrorText>
            </div>
          )}
          <Button className="mt-3" loading={otp.isPending} disabled={code.length < 4} onClick={() => otp.mutate(code, { onError: () => haptic.error() })}>
            Confirm
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex items-center justify-center gap-2 text-sm text-hint">
          <Spinner size="xs" />
          Waiting for your approval…
        </div>
      )}

      <ModalActions className="!gap-2 self-stretch">
        <Button variant="secondary" onClick={onRetry}>
          {isOtp ? "Didn't get a code? Start again" : "Didn't get it? Start again"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </ModalActions>
    </div>
  );
}

/** "Bank or card": Chapa's page is open; we wait for it to confirm (polling, and Chapa's webhook on the server). */
function OnPayPage({
  step,
  amount,
  onPaid,
  onRetry,
}: {
  step: Extract<Step, { kind: "page" }>;
  amount: number;
  onPaid: (p: PaymentDto) => void;
  onRetry: () => void;
}) {
  const status = usePayment(step.paymentId);
  const state = status.data?.status ?? "pending";
  const handed = useRef(false);
  useEffect(() => {
    if (state === "paid" && status.data && !handed.current) {
      handed.current = true;
      haptic.success();
      onPaid(status.data);
    } else if (state === "failed" || state === "cancelled") haptic.error();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (state === "failed" || state === "cancelled") {
    return (
      <div className="flex flex-col items-center pt-2 text-center">
        <XCircle className="size-10 text-danger" />
        <h2 className="mt-3 text-xl font-bold tracking-tight">{state === "cancelled" ? "Payment cancelled" : "Payment didn't go through"}</h2>
        <p className="mt-1.5 text-[15px] text-hint">{status.data?.error ?? "The payment didn't go through."} No money was taken.</p>
        <ModalActions className="!gap-2 self-stretch">
          <Button onClick={onRetry}>Try again</Button>
        </ModalActions>
      </div>
    );
  }
  if (state === "paid") {
    return (
      <div className="flex flex-col items-center pt-2 text-center">
        <IconTile tone="emerald">
          <Check className="size-5" strokeWidth={3} />
        </IconTile>
        <h2 className="mt-3 text-xl font-bold tracking-tight">Payment received</h2>
        <div className="mt-3">
          <Spinner size="xs" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center pt-2 text-center">
      <IconTile tone="neutral">
        <Landmark className="size-5" />
      </IconTile>
      <h2 className="mt-3 text-xl font-bold tracking-tight">Finish on Chapa&apos;s page</h2>
      <p className="mt-1.5 text-[15px] text-hint">Pay {formatBirr(amount)} with your bank or card on the page that opened, then come back here. We&apos;ll see it as soon as it&apos;s done.</p>
      <div className="mt-4 flex items-center justify-center gap-2 text-sm text-hint">
        <Spinner size="xs" />
        Waiting for the payment…
      </div>
      <ModalActions className="!gap-2 self-stretch">
        <Button variant="secondary" onClick={() => openPayPage(step.url)}>
          <ExternalLink className="size-4" />
          Open the payment page again
        </Button>
        <Button variant="ghost" onClick={onRetry}>
          Pay another way
        </Button>
      </ModalActions>
    </div>
  );
}
