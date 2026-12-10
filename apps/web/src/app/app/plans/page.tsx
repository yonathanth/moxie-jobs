"use client";


import clsx from "clsx";
import { Check, CheckCircle2, Clock, Crown, Lock, ShieldCheck, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CV_PACK_CONTENTS,
  PAID_PLANS,
  PERIOD_LABEL,
  PLAN_NAME,
  PLAN_RANK,
  SOLD_PERIODS,
  parseRetry,
  type BillingPeriod,
  type CvPackId,
  type MeDto,
  type PaidPlan,
  type PaymentDto,
  type PricingDto,
} from "@ethio/shared";
import { ScreenSkeleton } from "@/components/skeletons";
import { useAfterPayment } from "@/components/miniapp/AfterPayment";
import { useBackButton, usePricing } from "@/components/miniapp/hooks";
import { PayWithChapa, type Purchase } from "@/components/PayWithChapa";
import { PackCards } from "@/components/cv/PackCards";
import { useSession } from "@/components/miniapp/session";
import { Badge, Button, Card, CenteredMessage, ErrorText, IconTile, PageHeader, Screen, Spinner } from "@/components/ui";
import { formatBirr, formatDate, PERIOD_SHORT, PLAN_TAGLINE, planFeatures, savingVsMonthly } from "@/lib/plans";
import { haptic } from "@/lib/telegram";

export default function PlansPage() {
  const router = useRouter();
  const { me } = useSession();
  const pricing = usePricing();
  const [period, setPeriod] = useState<(typeof SOLD_PERIODS)[number]>("month");
  // What they're paying for (the pay step replaces the page until it's done).
  const [pending, setPending] = useState<Purchase | null>(null);

  useBackButton(() => (pending ? setPending(null) : router.push("/app")));

  // The bot's failed-payment message opens /app/plans?retry=pro_month&src=winback: straight to paying for the same thing.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const retry = parseRetry(params.get("retry"));
    if (!retry) return;
    const source = params.get("src") === "winback" ? "winback" : "plans_page";
    setPending({ ...retry, source });
    // Once: going back shows the plans, and a reload doesn't reopen it.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // "See CV packs" opens /app/plans?show=packs: scroll to the packs once they're on the page. (Not a #hash:
  // Telegram puts its launch data in the hash, so ours would be lost.)
  const loaded = pricing.isSuccess && !pending;
  useEffect(() => {
    if (!loaded) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("show") !== "packs" && window.location.hash !== "#packs") return;
    const t = setTimeout(() => document.getElementById("packs")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    return () => clearTimeout(t);
  }, [loaded]);

  if (pending && pricing.data) return <Paying purchase={pending} pricing={pricing.data} onDone={() => setPending(null)} />;

  if (pricing.isPending) {
    return (
      <ScreenSkeleton variant="plans" />
    );
  }
  if (pricing.isError) {
    return (
      <CenteredMessage title="Couldn't load plans" body={pricing.error.message}>
        <Button onClick={() => void pricing.refetch()}>Try again</Button>
      </CenteredMessage>
    );
  }

  const buy = (plan: PaidPlan) => {
    haptic.select();
    setPending({ kind: "plan", plan, period, source: "plans_page" });
  };

  return (
    <Screen className="animate-fade-up">
      <PageHeader title="Plans" subtitle="Instant job alerts on every plan. Pay with telebirr, CBE Birr or M-Pesa, right here." />

      {me.beta && me.plan === "free" && (
        <Card className="mt-4 border-accent-border bg-accent-soft/60">
          <p className="text-[14px] text-accent-strong">
            <span className="font-semibold">You have Pro for free during the beta.</span> Buying a plan now keeps it after the beta ends.
          </p>
        </Card>
      )}

      <PeriodToggle value={period} onChange={setPeriod} pricing={pricing.data} />

      <div className="mt-5 flex flex-col gap-5">
        {PAID_PLANS.map((plan) => (
          <PlanCard
            key={plan}
            plan={plan}
            period={period}
            me={me}
            pricing={pricing.data}
            busy={false}
            disabled={false}
            onBuy={buy}
          />
        ))}
      </div>


      <section id="packs" className="mt-8 scroll-mt-4">
        <h2 className="px-1 text-[18px] font-bold tracking-tight">CV packs</h2>
        <p className="mb-4 mt-0.5 px-1 text-[13px] text-hint">Need more CVs? Buy credits once, use them whenever. Works with any plan, or none.</p>
        <PackCards
          packs={pricing.data.packs}
          busyId={null}
          disabled={false}
          onBuy={(pack) => {
            haptic.select();
            setPending({ kind: "pack", pack, source: "plans_page" });
          }}
        />
      </section>

      <p className="mt-6 flex items-center justify-center gap-1.5 px-6 text-center text-xs text-hint">
        <ShieldCheck className="size-3.5 shrink-0" />
        Secure payment by Chapa, right here in the app. One-time payment, no auto-renewal.
      </p>
    </Screen>
  );
}

function PeriodToggle({
  value,
  onChange,
  pricing,
}: {
  value: (typeof SOLD_PERIODS)[number];
  onChange: (p: (typeof SOLD_PERIODS)[number]) => void;
  pricing: PricingDto;
}) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-separator bg-surface p-1">
      {SOLD_PERIODS.map((p) => {
        const save = savingVsMonthly(pricing.prices.pro, p);
        return (
          <button
            key={p}
            type="button"
            onClick={() => {
              haptic.select();
              onChange(p);
            }}
            className={clsx(
              "relative rounded-lg py-2 text-sm font-semibold transition-colors",
              value === p ? "bg-ink text-white" : "text-hint hover:text-text",
            )}
          >
            {PERIOD_LABEL[p]}
            {save && (
              <span className={clsx("ml-1 text-[11px] font-bold", value === p ? "text-accent-mid" : "text-accent-strong")}>-{save}%</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Soft tints per plan (as on gomoxie.app's plan cards). */
const PLAN_STYLE: Record<PaidPlan, { card: string; crown: string }> = {
  pro: {
    card: "border-accent-border bg-[linear-gradient(135deg,#fff1e8_0%,#fff8f3_45%,#ffffff_100%)]",
    crown: "text-accent",
  },
  career: {
    card: "border-sky-200 bg-[linear-gradient(135deg,#e6f4fb_0%,#f3f9fd_45%,#ffffff_100%)]",
    crown: "text-sky-600",
  },
};

function PlanCard({
  plan,
  period,
  me,
  pricing,
  busy,
  disabled,
  onBuy,
}: {
  plan: PaidPlan;
  period: BillingPeriod;
  me: MeDto;
  pricing: PricingDto;
  busy: boolean;
  disabled: boolean;
  onBuy: (plan: PaidPlan) => void;
}) {
  const limits = pricing.limits[plan];
  const features = planFeatures(plan, limits);
  const popular = plan === "pro";
  const isCurrent = me.plan === plan;
  const coveredByHigher = me.plan !== "free" && PLAN_RANK[me.plan] > PLAN_RANK[plan];
  const style = PLAN_STYLE[plan];
  const perMonth = period === "quarter" ? Math.round(pricing.prices[plan].quarter / 3) : null;

  return (
    <div className={clsx("relative rounded-2xl border p-4 shadow-[0_12px_32px_-24px_rgba(15,17,21,0.3)]", style.card)}>
      {popular && (
        <span className="absolute -top-2.5 right-4 rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white shadow-[0_4px_10px_-4px_rgba(255,94,31,0.6)]">
          Most popular
        </span>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Crown className={clsx("size-4", style.crown)} />
            <h2 className="text-lg font-bold tracking-tight">{PLAN_NAME[plan]}</h2>
            {isCurrent && <Badge tone="emerald">Current</Badge>}
          </div>
          <p className="mt-0.5 text-[13px] text-hint">{PLAN_TAGLINE[plan]}</p>
        </div>
        <div className="shrink-0 text-right">
          <p>
            <span className="text-[24px] font-bold tracking-tight">{formatBirr(pricing.prices[plan][period])}</span>
            <span className="ml-0.5 text-[13px] text-hint">{PERIOD_SHORT[period]}</span>
          </p>
          {perMonth && <p className="text-[12px] text-hint">{formatBirr(perMonth)} a month</p>}
        </div>
      </div>

      <ul className="mt-4 flex flex-col gap-2 border-t border-black/5 pt-3">
        {features.map((f) => (
          <li key={f.text} className={clsx("flex items-start gap-2 text-[14px]", f.missing ? "text-hint-light" : "text-text")}>
            <span className={clsx("mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-full", f.missing ? "bg-pill text-hint-light" : "bg-ink text-white")}>
              {f.missing ? <Lock className="size-2.5" /> : <Check className="size-2.5" strokeWidth={3.5} />}
            </span>
            <span>
              {f.text}
              {f.soon && <span className="ml-1.5 rounded-full bg-pill px-1.5 py-px text-[11px] font-semibold text-hint">Soon</span>}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-4">
        {coveredByHigher ? (
          <Button variant="secondary" disabled>
            Included in {PLAN_NAME[me.plan]}
          </Button>
        ) : (
          <Button variant={popular ? "accent" : "primary"} loading={busy} disabled={disabled} onClick={() => onBuy(plan)}>
            {isCurrent ? `Extend ${PLAN_NAME[plan]}` : `Get ${PLAN_NAME[plan]}`} · {formatBirr(pricing.prices[plan][period])}
          </Button>
        )}
        {isCurrent && me.planExpiresAt && (
          <p className="mt-2 text-center text-xs text-hint">Active until {formatDate(me.planExpiresAt)}. Extending adds time to the end.</p>
        )}
      </div>
    </div>
  );
}

/** Paying for a plan or a CV pack inside the app; then what they got. */
function Paying({ purchase, pricing, onDone }: { purchase: Purchase; pricing: PricingDto; onDone: () => void }) {
  const router = useRouter();
  const { applyPayment } = useAfterPayment();
  const [paid, setPaid] = useState<PaymentDto | null>(null);

  if (!paid) {
    const amount = purchase.kind === "plan" ? pricing.prices[purchase.plan][purchase.period] : pricing.packs.find((p) => p.id === purchase.pack)?.price ?? 0;
    const label = purchase.kind === "plan" ? `${PLAN_NAME[purchase.plan]} · ${PERIOD_LABEL[purchase.period]}` : `${CV_PACK_CONTENTS[purchase.pack].name} CV pack`;
    return (
      <Screen className="animate-fade-up">
        <div className="mx-auto max-w-sm pt-4">
          <PayWithChapa
            purchase={purchase}
            amount={amount}
            label={label}
            onCancel={onDone}
            onPaid={(p) => {
              setPaid(p);
              // New plan or credits: Moxie covers the screen while everything reloads (CVs it unlocked, the
              // feed, limits), then the success screen below shows with fresh data behind it.
              void applyPayment(
                purchase.kind === "plan"
                  ? {
                      messages: [`Switching you to ${PLAN_NAME[purchase.plan]}…`, "Unlocking your jobs…", "Refreshing your feed…"],
                      doneMessage: `You're on ${PLAN_NAME[purchase.plan]}!`,
                    }
                  : {
                      messages: ["Adding your CVs…", "Unlocking your CVs…", "Refreshing your account…"],
                      doneMessage: `Your ${CV_PACK_CONTENTS[purchase.pack].name} pack is ready!`,
                    },
              );
            }}
          />
        </div>
      </Screen>
    );
  }

  if (purchase.kind === "pack") {
    const pack = CV_PACK_CONTENTS[purchase.pack];
    return (
      <CenteredMessage
        icon={
          <IconTile tone="emerald">
            <CheckCircle2 className="size-5" />
          </IconTile>
        }
        title={`Your ${pack.name} pack is ready`}
        body={`${pack.newCvs} new or improved CVs and ${pack.tailored} tailored CVs added. They never expire.`}
      >
        <Button onClick={() => router.push("/app/cvs")}>Go to my CVs</Button>
      </CenteredMessage>
    );
  }

  return (
    <CenteredMessage
      icon={
        <IconTile>
          <CheckCircle2 className="size-5" />
        </IconTile>
      }
      title={`You're on ${PLAN_NAME[purchase.plan]}`}
      body={
        paid.periodEnd
          ? `Active until ${formatDate(paid.periodEnd)}. Matching NGO, international and overseas jobs are on their way.`
          : "Matching NGO, international and overseas jobs are on their way."
      }
    >
      <Button onClick={() => router.push("/app/jobs")}>Back to jobs</Button>
    </CenteredMessage>
  );
}
