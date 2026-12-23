"use client";

import { Check, Clock, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AdminPaymentRange, AdminPaymentRow, AdminPaymentStatusFilter } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminPayments } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Badge, Card, Chip, ErrorText, Spinner, cx } from "@/components/ui";
import { formatBirr, formatDateTime } from "@/lib/plans";

/** Admin → Payments: every checkout by name. Tap a person to open their page. */

const RANGES: [AdminPaymentRange, string][] = [
  ["today", "Today"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["all", "All time"],
];

const EMPTY: Record<AdminPaymentStatusFilter, string> = {
  all: "No payments in this time.",
  paid: "Nobody paid in this time.",
  failed: "No failed payments in this time.",
  pending: "Nothing is waiting right now.",
};

export default function PaymentsPage() {
  const [status, setStatus] = useState<AdminPaymentStatusFilter>("all");
  const [range, setRange] = useState<AdminPaymentRange>("7d");
  const q = useAdminPayments({ status, range });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const totals = q.data?.pages[0]?.totals;

  // Infinite scroll: load the next page when the sentinel comes into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);

  const statuses: [AdminPaymentStatusFilter, string][] = [
    ["all", "All"],
    ["paid", totals ? `Paid ${totals.paid}` : "Paid"],
    ["failed", totals ? `Failed ${totals.failed}` : "Failed"],
    ["pending", totals ? `Waiting ${totals.pending}` : "Waiting"],
  ];

  return (
    <AdminShell title="Payments">
      <div className="mt-5 flex flex-col gap-2">
        <Chips options={RANGES} value={range} onChange={setRange} />
        <Chips options={statuses} value={status} onChange={setStatus} />
      </div>

      {q.isPending ? (
        <div className="mt-4"><RowsSkeleton count={6} /></div>
      ) : q.isError ? (
        <div className="mt-5 px-1"><ErrorText>{q.error.message}</ErrorText></div>
      ) : (
        <div className={cx("transition-opacity", q.isPlaceholderData && "opacity-60")}>
          {totals && (
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Total label="Paid" value={formatBirr(totals.paidAmount)} sub={`${totals.paid} ${totals.paid === 1 ? "payment" : "payments"}`} />
              <Total label="Failed" value={String(totals.failed)} sub={`${totals.failedPeople} ${totals.failedPeople === 1 ? "person" : "people"}`} />
            </div>
          )}
          {items.length === 0 ? (
            <Card className="mt-3 text-center text-sm text-hint">{EMPTY[status]}</Card>
          ) : (
            <Card className="mt-3 p-0">
              <ul className="divide-y divide-separator-subtle">
                {items.map((p) => (
                  <Row key={p.id} p={p} />
                ))}
              </ul>
            </Card>
          )}
          <div ref={sentinel} className="py-6 text-center">{q.isFetchingNextPage && <Spinner />}</div>
        </div>
      )}
    </AdminShell>
  );
}

function Chips<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
      {options.map(([v, label]) => (
        <span key={v} className="shrink-0">
          <Chip selected={value === v} onClick={() => onChange(v)}>{label}</Chip>
        </span>
      ))}
    </div>
  );
}

function Total({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Card className="p-3.5">
      <p className="text-xs font-medium text-hint">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
      <p className="mt-0.5 text-[11px] text-hint">{sub}</p>
    </Card>
  );
}

const ICON = { paid: Check, failed: X, pending: Clock };

function Row({ p }: { p: AdminPaymentRow }) {
  const Icon = ICON[p.status];
  return (
    <li>
      <Link href={`/app/admin/users?user=${p.userId}`} className="flex gap-3 px-4 py-3 transition-colors active:bg-neutral-50">
        <span className={cx("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", p.status === "paid" ? "bg-emerald-soft text-emerald-700" : p.status === "failed" ? "bg-pill text-danger" : "bg-pill text-hint")}>
          <Icon className="size-4" aria-label={p.status} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-[15px] font-semibold">{p.name}</span>
            <span className={cx("shrink-0 text-[15px] font-semibold", p.status !== "paid" && "text-hint")}>{formatBirr(p.amount)}</span>
          </span>
          <span className="mt-0.5 block text-[12px] text-hint">{[p.username && `@${p.username}`, p.item, p.method].filter(Boolean).join(" · ")}</span>
          {p.reason && <span className="mt-0.5 block break-words text-[12px] text-danger">{p.reason}</span>}
          <span className="mt-1 flex items-center gap-2 text-[12px] text-hint">
            {formatDateTime(p.at)}
            {p.paidLater && <Badge tone="emerald">Paid later</Badge>}
          </span>
        </span>
      </Link>
    </li>
  );
}
