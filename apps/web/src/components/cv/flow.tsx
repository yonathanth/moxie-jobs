"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CV_PACK_CONTENTS, type CvPackId, type CvQuotaDto } from "@ethio/shared";
import { PackCards } from "./PackCards";
import { useAfterPayment } from "../miniapp/AfterPayment";
import { usePricing } from "../miniapp/hooks";
import { useSession } from "../miniapp/session";
import { MoxieLoader } from "../moxie";
import { PlanChoices } from "../paywall";
import { PayWithChapa } from "../PayWithChapa";
import { Sheet, Skeleton } from "../ui";
import { formatBirr } from "@/lib/plans";
import { haptic } from "@/lib/telegram";

/** Shared by the CV flows: the new-CV modal (CV tab) and the tailor page (from a job). */

export type Mode = "create" | "improve" | "tailor";

/** Moxie at work while the AI writes, improves or tailors the CV (as on gomoxie.app). `done`: she celebrates before the CV opens. */
export function Working({ phase, flow, jobTitle, done = false }: { phase: "base" | "tailor"; flow: Mode; jobTitle?: string; done?: boolean }) {
  const { me } = useSession();
  const crowned = me.plan !== "free";
  const end = { done, doneMessage: phase === "tailor" ? "Your tailored CV is ready!" : "Your CV is ready!" };
  if (phase === "tailor") {
    return (
      <MoxieLoader
        animation="tailor"
        crowned={crowned}
        {...end}
        messages={[jobTitle ? `Tailoring your CV to ${jobTitle}…` : "Reading the job post…", "Matching your experience to it…", "Cutting what doesn't fit…", "Keeping it all true to you…"]}
      />
    );
  }
  if (flow === "improve") {
    return <MoxieLoader animation="polish" crowned={crowned} {...end} messages={["Improving your CV…", "Tightening every bullet…", "Bringing your results forward…", "Cutting the filler…"]} />;
  }
  return <MoxieLoader animation="write" crowned={crowned} {...end} messages={["Writing your CV…", "Choosing strong action verbs…", "Turning duties into results…", "Laying it out cleanly…"]} />;
}

/** Moxie works on screen at least this long, even when the AI is faster (as on gomoxie.app). */
export const MIN_WORKING_MS = 3000;
/** Then she celebrates this long before the CV opens. */
export const DONE_MS = 1300;

/**
 * Keeps Moxie on screen from the moment the work starts until the next page has taken over, so the
 * form never flashes back in between (the request finishing ≠ the navigation finishing).
 *   start() when the work begins · stop() on an error, mismatch or paywall · finish(go) on success:
 *   waits out MIN_WORKING_MS, shows "done" for DONE_MS, then calls go() and stays up until unmount.
 */
export function useWorkingHold() {
  const startedAt = useRef(0);
  const [active, setActive] = useState(false);
  const [done, setDone] = useState(false);
  const start = useCallback(() => {
    if (!startedAt.current) startedAt.current = Date.now();
    setDone(false);
    setActive(true);
  }, []);
  const stop = useCallback(() => {
    startedAt.current = 0;
    setDone(false);
    setActive(false);
  }, []);
  const finish = useCallback(async (go: () => void) => {
    setActive(true);
    const left = MIN_WORKING_MS - (Date.now() - (startedAt.current || Date.now()));
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    setDone(true);
    await new Promise((r) => setTimeout(r, DONE_MS));
    go();
  }, []);
  return { active, done, start, stop, finish };
}


/** A CV pack they chose to buy (paid in PackWaiting), optionally for a locked CV it then unlocks. */
export type PackPurchase = { pack: CvPackId; cvId?: string };

/** Out of CVs: pick a pack (or, on the free plan, a plan). After paying, the CV they were making is made straight away. */
export function PackPrompt({ message, onClose, onCheckout }: { message: string; onClose: () => void; onCheckout: (p: PackPurchase) => void }) {
  return (
    <Sheet title="Get more CVs" onClose={onClose}>
      <p className="mb-5 text-[13px] text-hint">{message} Nothing you typed is lost.</p>
      <CvLimitOptions onClose={onClose} onCheckout={onCheckout} />
    </Sheet>
  );
}

/**
 * What to offer when the CVs a plan includes are used up (making one, or downloading a locked one):
 *   free plan → the plans (new and tailored CVs every month, plus everything else) and the CV packs
 *   paid plan → CV packs only (they already subscribe; no upsell to a bigger plan here)
 * `cvId`: the locked CV a pack credit unlocks once paid.
 */
export function CvLimitOptions({ cvId, onClose, onCheckout }: { cvId?: string; onClose: () => void; onCheckout: (p: PackPurchase) => void }) {
  const { me } = useSession();
  const pricing = usePricing();
  const free = me.effectivePlan === "free";
  const packs = pricing.data ? (
    <PackCards
      packs={pricing.data.packs}
      busyId={null}
      disabled={false}
      onBuy={(pack) => {
        haptic.select();
        onCheckout({ pack, cvId });
      }}
    />
  ) : (
    <div className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-[76px] rounded-2xl" />
      ))}
    </div>
  );
  if (!free) return packs;
  return (
    <>
      <p className="mb-2.5 text-[13px] font-semibold">Subscribe: new and tailored CVs every month</p>
      <PlanChoices reason="cvs" onPicked={onClose} />
      <p className="mb-2.5 mt-5 text-[13px] font-semibold">Or buy a CV pack: CVs that never expire</p>
      {packs}
    </>
  );
}

/** Pays for the pack inside the app, then hands back so the CV gets made. */
export function PackWaiting({ payment, onPaid, onCancel }: { payment: PackPurchase; onPaid: () => void; onCancel: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-8 animate-fade-up">
      <PackPay purchase={payment} onPaid={onPaid} onCancel={onCancel} />
    </main>
  );
}

/** The pay step for a CV pack, without a frame (modals and pages put it in their own). */
export function PackPay({ purchase, onPaid, onCancel }: { purchase: PackPurchase; onPaid: () => void; onCancel: () => void }) {
  const pricing = usePricing();
  // The CV flow shows its own Moxie next, so the account (credits, unlocked CVs) reloads quietly behind it.
  const { reloadAll } = useAfterPayment();
  const pack = pricing.data?.packs.find((p) => p.id === purchase.pack);
  if (!pack) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <PayWithChapa
      purchase={{ kind: "pack", pack: purchase.pack, cvId: purchase.cvId, source: "cv_flow" }}
      amount={pack.price}
      label={`${CV_PACK_CONTENTS[purchase.pack].name} CV pack`}
      onPaid={() => {
        void reloadAll();
        onPaid();
      }}
      onCancel={onCancel}
    />
  );
}

/** Minimum text for the AI to work with (the API refuses less). */
export const MIN_SOURCE_CHARS = 40;

/**
 * Under a CV text box: why the button is still off, and how close they are.
 * A thin bar fills as they type; once there's enough it says so.
 */
export function MinLengthHint({ length, min = MIN_SOURCE_CHARS, what = "write a bit more" }: { length: number; min?: number; what?: string }) {
  const ready = length >= min;
  const pct = Math.min(100, Math.round((length / min) * 100));
  return (
    <div className="mt-2 px-1" aria-live="polite">
      <div className="h-1 overflow-hidden rounded-full bg-separator">
        <div className={`h-full rounded-full transition-[width,background-color] duration-300 ${ready ? "bg-emerald" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className={`mt-1.5 text-[12px] ${ready ? "text-emerald" : "text-hint"}`}>
        {ready ? "Enough to start. More details make a better CV." : length === 0 ? `To continue, ${what}.` : "A little more to continue."}
      </p>
    </div>
  );
}
