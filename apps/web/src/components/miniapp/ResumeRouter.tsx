"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { getWebApp, routeForStartParam } from "@/lib/telegram";
import { Portal } from "@/components/Portal";
import { useSession } from "./session";

/**
 * When the Mini App is already open (or minimized) and someone taps a bot button or a t.me startapp link,
 * Telegram may bring the same window back instead of loading the button's page. Our start routing
 * (`SessionGate`) only runs at launch, so this listens for the app coming back ("activated", the page
 * becoming visible, focus, hash changes) and, if Telegram now reports a different start param or page,
 * goes there.
 *
 * What Telegram passes differs by client, so admins can switch on a check (Admin → Settings → "Show what
 * Telegram passes on reopen", stored on this device) that shows it in a small panel each time.
 */

export const RESUME_DEBUG_KEY = "mj:resumeDebug";

interface Snapshot {
  startParam: string | null;
  hashStart: string | null;
  href: string;
}

function snapshot(): Snapshot {
  let hashStart: string | null = null;
  try {
    hashStart = new URLSearchParams(window.location.hash.slice(1)).get("tgWebAppStartParam");
  } catch {}
  return {
    startParam: getWebApp()?.initDataUnsafe?.start_param ?? null,
    hashStart,
    href: `${window.location.pathname}${window.location.search}`,
  };
}

export function ResumeRouter() {
  const router = useRouter();
  const pathname = usePathname();
  const { me } = useSession();
  const base = useRef<Snapshot | null>(null);
  const [debug, setDebug] = useState<{ event: string; now: Snapshot; went: string | null } | null>(null);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    base.current = snapshot();
    const debugOn = () => {
      try {
        return me.isAdmin && localStorage.getItem(RESUME_DEBUG_KEY) === "1";
      } catch {
        return false;
      }
    };

    const check = (event: string) => {
      const before = base.current;
      const now = snapshot();
      base.current = now;
      let went: string | null = null;
      const param = now.hashStart ?? now.startParam;
      const oldParam = before ? (before.hashStart ?? before.startParam) : null;
      if (param && param !== oldParam) {
        // A new start param: the button's page.
        went = routeForStartParam(param);
      } else if (before && now.href !== before.href && now.href.split("?")[0] !== pathRef.current) {
        // Telegram changed the URL (a web_app button) without reloading: follow it.
        went = now.href;
      }
      if (went && went.split("?")[0] !== pathRef.current) router.push(went);
      else went = null;
      if (debugOn()) setDebug({ event, now, went });
    };

    const onActivated = () => check("activated");
    const onVisible = () => document.visibilityState === "visible" && check("visible");
    const onFocus = () => check("focus");
    const onHash = () => check("hashchange");
    const wa = getWebApp();
    wa?.onEvent?.("activated", onActivated);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("hashchange", onHash);
    return () => {
      wa?.offEvent?.("activated", onActivated);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("hashchange", onHash);
    };
  }, [me.isAdmin, router]);

  if (!debug) return null;
  return (
    <Portal>
      <div className="fixed inset-x-3 top-3 z-[70] rounded-xl bg-ink px-3.5 py-3 font-mono text-[11px] leading-relaxed text-white shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 break-all">
            <p>event: {debug.event}</p>
            <p>start_param: {debug.now.startParam ?? "-"}</p>
            <p>hash start: {debug.now.hashStart ?? "-"}</p>
            <p>url: {debug.now.href}</p>
            <p>went to: {debug.went ?? "(stayed)"}</p>
          </div>
          <button type="button" className="shrink-0 rounded-md bg-white/15 px-2 py-1 font-sans text-[12px]" onClick={() => setDebug(null)}>
            Close
          </button>
        </div>
      </div>
    </Portal>
  );
}
