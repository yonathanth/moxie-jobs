"use client";

import { useQuery } from "@tanstack/react-query";
import { formatShare } from "@ethio/shared";
import { useSession } from "@/components/miniapp/session";
import { Badge, Section, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { CreatorDaysChart, CreatorLinkBox, CreatorTotalsGrid, PayoutList } from "./CreatorStats";

/** Profile → Creator: the creator's link, who joined and paid through it (totals only), and money. Only for creators. */
export function MyCreatorSection() {
  const { token, me } = useSession();
  const q = useQuery({ queryKey: ["me", "creator"], queryFn: () => api.myCreator(token), enabled: me.isCreator, staleTime: 30_000 });
  if (!me.isCreator) return null;
  const c = q.data;

  return (
    <Section title="Creator" aside={c ? `${formatShare(c.shareBps)} share` : undefined}>
      {q.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : q.isError || !c ? (
        <p className="text-sm text-danger">Couldn&apos;t load your creator stats. Try again later.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <p className="text-[13px] text-hint">Your link</p>
              {c.status === "paused" && <Badge>Paused</Badge>}
            </div>
            <CreatorLinkBox link={c.link} />
            <p className="mt-2 text-[12px] text-hint">
              People who join Gursha Jobs through it count as yours. You earn {formatShare(c.shareBps)} of what they pay
              {c.earnMonths ? ` in their first ${c.earnMonths} months` : ""}.
            </p>
          </div>
          <CreatorTotalsGrid totals={c.totals} />
          <CreatorDaysChart days={c.days} />
          <div>
            <p className="mb-2 text-[13px] font-semibold">Payouts</p>
            <PayoutList payouts={c.payouts} empty="No payouts yet." />
          </div>
        </div>
      )}
    </Section>
  );
}
