"use client";

import { hashKey, useQueryClient, type Query } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { api } from "@/lib/api";
import { haptic } from "@/lib/telegram";
import { parseFeedState, toQuery } from "../jobs/filters";
import { MoxieLoader } from "../moxie";
import { useSession } from "./session";

/**
 * After a payment (plan or CV pack) everything the user sees was loaded under the old plan: the feed
 * still has locked jobs and "Subscribe" rows, CVs are watermarked, limits are old. Instead of closing the
 * paywall onto that stale screen, Moxie takes the whole screen while we reload /me and every list, and
 * only steps aside once the fresh data is in (then celebrates for a moment).
 *
 *   const { applyPayment } = useAfterPayment();
 *   onPaid={() => { onClose(); void applyPayment({ doneMessage: "You're on Pro!", then: "/app/jobs" }) }}
 */

export interface ApplyOptions {
  /** Lines while she works (the first one is announced to screen readers). */
  messages?: string[];
  /** The line once everything is fresh. */
  doneMessage?: string;
  /** Where to go once fresh data is in (navigated under the overlay, so the old page never flashes). */
  then?: string;
}

interface AfterPayment {
  /** Moxie over the screen while /me and every list reload; resolves once she is gone. */
  applyPayment: (options?: ApplyOptions) => Promise<void>;
  /** The same reload without the overlay (when another Moxie is already on screen, e.g. the CV flows). */
  reloadAll: () => Promise<void>;
}

const AfterPaymentContext = createContext<AfterPayment | null>(null);

export function useAfterPayment(): AfterPayment {
  const ctx = useContext(AfterPaymentContext);
  if (!ctx) throw new Error("useAfterPayment must be used inside <AfterPaymentProvider>");
  return ctx;
}

/** She stays at least this long, so the moment registers instead of flickering. */
const MIN_MS = 2200;
/** Then celebrates this long. */
const DONE_MS = 1300;
/** Never hold the app hostage to a slow network: past this we let them in with whatever has arrived. */
const MAX_WAIT_MS = 12_000;

/** Static data a payment doesn't change. */
const UNCHANGED = new Set(["taxonomy", "pricing", "pay-methods", "payment"]);

const DEFAULT_MESSAGES = ["Switching on your plan…", "Unlocking your jobs…", "Refreshing your feed…"];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function AfterPaymentProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { token, me, setMe } = useSession();
  const [shown, setShown] = useState<{ messages: string[]; doneMessage: string; done: boolean } | null>(null);
  const busy = useRef(false);

  const reloadAll = useCallback(async () => {
    // /me first: the plan, limits and credits every screen reads.
    try {
      setMe(await api.me(token));
    } catch {
      // The lists below still reload; /me catches up on the next sign-in.
    }
    // The main tabs (what Prefetch loads) are refetched even when not on screen, so switching to them is
    // instant and fresh. Anything else not on screen (old job pages, other filters) is dropped: it loads
    // fresh with a skeleton next time instead of flashing locked, old-plan data.
    const mainTabs = new Set([
      hashKey(["jobs", toQuery(parseFeedState(new URLSearchParams()))]),
      hashKey(["cv", "list"]),
      hashKey(["preferences"]),
    ]);
    const changes = (q: Query) => !UNCHANGED.has(String(q.queryKey[0]));
    qc.removeQueries({ predicate: (q) => changes(q) && q.getObserversCount() === 0 && !mainTabs.has(q.queryHash) });
    await qc.invalidateQueries({ predicate: changes, refetchType: "all" });
  }, [qc, token, setMe]);

  const applyPayment = useCallback(
    async ({ messages = DEFAULT_MESSAGES, doneMessage = "You're all set!", then }: ApplyOptions = {}) => {
      if (busy.current) return;
      busy.current = true;
      setShown({ messages, doneMessage, done: false });
      const started = Date.now();
      try {
        await Promise.race([reloadAll().catch(() => undefined), sleep(MAX_WAIT_MS)]);
        const left = MIN_MS - (Date.now() - started);
        if (left > 0) await sleep(left);
        if (then) router.push(then);
        haptic.success();
        setShown((s) => s && { ...s, done: true });
        await sleep(DONE_MS);
      } finally {
        setShown(null);
        busy.current = false;
      }
    },
    [reloadAll, router],
  );

  return (
    <AfterPaymentContext.Provider value={{ applyPayment, reloadAll }}>
      {children}
      {shown && (
        <MoxieLoader animation="stamp" crowned={me.plan !== "free"} messages={shown.messages} done={shown.done} doneMessage={shown.doneMessage} />
      )}
    </AfterPaymentContext.Provider>
  );
}
