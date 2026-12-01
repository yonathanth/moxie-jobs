"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { parseFeedState, toQuery } from "../jobs/filters";
import { FEED_PAGE_SIZE } from "./hooks";
import { useSession } from "./session";

/**
 * Loads what the main tabs show first (in parallel, in the background), so opening Jobs, CVs or Profile
 * renders from cache instead of waiting on the network. Resolves once the default feed is in.
 */
export function prefetchMainTabs(qc: QueryClient, token: string): Promise<void> {
  const feed = toQuery(parseFeedState(new URLSearchParams()));
  void qc.prefetchQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy, staleTime: 10 * 60_000 });
  void qc.prefetchQuery({ queryKey: ["cv", "list"], queryFn: () => api.cv.list(token) });
  void qc.prefetchQuery({ queryKey: ["preferences"], queryFn: () => api.preferences(token) });
  return qc.prefetchInfiniteQuery({
    queryKey: ["jobs", feed],
    queryFn: ({ pageParam }) => api.jobs(token, { ...feed, cursor: pageParam ?? undefined, limit: FEED_PAGE_SIZE }),
    initialPageParam: null as string | null,
    staleTime: 60_000,
  });
}

/**
 * Right after sign-in, or the moment onboarding finishes (new users weren't onboarded at sign-in, so
 * their feed used to start cold), warm the main tabs once.
 */
export function Prefetch() {
  const qc = useQueryClient();
  const { token, me } = useSession();
  const done = useRef(false);

  useEffect(() => {
    if (!me.onboarded || done.current) return;
    done.current = true;
    void prefetchMainTabs(qc, token);
    // Once per session: the token only changes in the background and the cache doesn't depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.onboarded]);

  return null;
}
