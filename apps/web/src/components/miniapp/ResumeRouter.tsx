"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { getWebApp, routeForStartParam } from "@/lib/telegram";

/**
 * When the Mini App is already open and someone taps a bot button or a t.me startapp link, some Telegram
 * apps bring the same window back instead of loading the button's page. Our start routing (`SessionGate`)
 * only runs at launch, so this listens for the app coming back ("activated", the page becoming visible,
 * focus, hash changes) and, if Telegram now reports a different start param or page, goes there.
 *
 * Tested 2026-12: Telegram Desktop only focuses the window and passes nothing new (stays put); phones open
 * a second copy of the Mini App on the right page. Left as is (user's call): this only helps clients that do
 * pass the new page, and does nothing otherwise.
 */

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
  const base = useRef<Snapshot | null>(null);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    base.current = snapshot();

    const check = () => {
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
    };

    const onVisible = () => document.visibilityState === "visible" && check();
    const wa = getWebApp();
    wa?.onEvent?.("activated", check);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("hashchange", check);
    return () => {
      wa?.offEvent?.("activated", check);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("hashchange", check);
    };
  }, [router]);

  return null;
}
