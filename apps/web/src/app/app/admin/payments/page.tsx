"use client";

import { CircleCheck, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { PaymentMismatchDto, PaymentMismatchKind, SettleOutcome } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { usePaymentsCheck, useSettlePayment } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Button, Card, Chip, ErrorText, Section, Toast, useToast } from "@/components/ui";
import { formatBirr, formatDateTime } from "@/lib/plans";

/**
 * Admin → Payments check: what Chapa says was paid next to what we recorded. Late payments are recorded by
 * themselves every hour; Settle does it now (the API asks Chapa first, and never gives a plan twice).
 */

const RANGES = [14, 30, 90] as const;

const GROUPS: { kind: PaymentMismatchKind; title: string; description: string }[] = [
  { kind: "unrecorded", title: "Paid at Chapa, not recorded here", description: "Settle asks Chapa again, records the money and turns on what they bought. If you already gave them the plan by hand, only the money is recorded." },
  { kind: "unknown", title: "Paid at Chapa, not from this app", description: "We have no payment with this reference. Look it up in the Chapa dashboard." },
  { kind: "not_at_chapa", title: "Paid here, not at Chapa", description: "Usually refunded or reversed. Check it in the Chapa dashboard; you can remove the plan from the person's page." },
  { kind: "waiting", title: "Chapa hasn't decided yet", description: "We closed these after 30 minutes. If the money comes within 14 days, they are recorded by themselves." },
];

const OUTCOME: Record<SettleOutcome, string> = {
  recorded: "Recorded, and their purchase is on",
  covered: "Recorded. They already had the plan",
  not_paid: "Chapa says it isn't paid",
  already_paid: "Already recorded",
};

export default function PaymentsCheckPage() {
  const [days, setDays] = useState<number>(30);
  const check = usePaymentsCheck(days);
  const settle = useSettlePayment();
  const [toast, showToast] = useToast(3200);

  const onSettle = (id: string) =>
    settle.mutate(id, {
      onSuccess: ({ outcome }) => showToast(OUTCOME[outcome], outcome === "not_paid" ? "error" : "success"),
      onError: (err) => showToast(err.message, "error"),
    });

  return (
    <AdminShell title="Payments check" subtitle="Our records next to Chapa's">
      <div className="mt-4 flex items-center gap-2">
        {RANGES.map((d) => (
          <Chip key={d} selected={days === d} onClick={() => setDays(d)}>
            {d} days
          </Chip>
        ))}
        <button type="button" aria-label="Check again" disabled={check.isFetching} onClick={() => void check.refetch()} className="ml-auto grid size-10 place-items-center rounded-full bg-pill text-hint disabled:opacity-60">
          <RefreshCw className={check.isFetching ? "size-4 animate-spin" : "size-4"} />
        </button>
      </div>

      {check.isPending ? (
        <div className="mt-5"><RowsSkeleton count={3} /></div>
      ) : check.isError ? (
        <div className="mt-5 px-1"><ErrorText>{check.error.message}</ErrorText></div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <Total label="Paid at Chapa" {...check.data.chapa} />
            <Total label="Recorded here" {...check.data.ours} />
          </div>
          <p className="mt-2 px-1 text-[12px] text-hint">{check.data.checked.toLocaleString("en-US")} payments checked. Amounts are without Chapa&apos;s fee.</p>

          {!check.data.mismatches.some((m) => m.kind !== "waiting") && (
            <Card className="mt-5 flex items-center gap-3">
              <CircleCheck className="size-5 shrink-0 text-emerald-700" />
              <p className="text-[14px] font-medium">Everything Chapa was paid is recorded here.</p>
            </Card>
          )}

          {GROUPS.map((g) => {
            const rows = check.data.mismatches.filter((m) => m.kind === g.kind);
            return rows.length ? (
              <Section key={g.kind} title={`${g.title} (${rows.length})`} description={g.description}>
                <ul className="-mx-4 -my-1 divide-y divide-separator-subtle">
                  {rows.map((m) => (
                    <Row key={m.chapaReference} m={m} busy={settle.isPending} settling={settle.isPending && settle.variables === m.paymentId} onSettle={onSettle} />
                  ))}
                </ul>
              </Section>
            ) : null;
          })}
        </>
      )}
      <Toast {...toast} />
    </AdminShell>
  );
}

function Total({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <Card className="p-3.5">
      <p className="text-xs font-medium text-hint">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{formatBirr(total)}</p>
      <p className="mt-0.5 text-[11px] text-hint">{count.toLocaleString("en-US")} payments</p>
    </Card>
  );
}

function Row({ m, busy, settling, onSettle }: { m: PaymentMismatchDto; busy: boolean; settling: boolean; onSettle: (id: string) => void }) {
  const id = m.paymentId;
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        {m.userId ? (
          <Link href={`/app/admin/users?user=${m.userId}`} className="block truncate text-[14px] font-semibold underline-offset-2 hover:underline">
            {m.name ?? "No name"}
          </Link>
        ) : (
          <p className="text-[14px] font-semibold">Unknown</p>
        )}
        <p className="mt-0.5 text-[12px] text-hint">
          {[formatBirr(m.amount), m.plan, m.method, formatDateTime(m.createdAt)].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-0.5 break-all text-[12px] text-hint">
          {m.chapaReference} · {m.chapaStatus.toLowerCase().replaceAll("_", " ")}
        </p>
      </div>
      {m.kind === "unrecorded" && id && (
        <Button className="w-auto shrink-0 px-4" loading={settling} disabled={busy} onClick={() => onSettle(id)}>
          Settle
        </Button>
      )}
    </li>
  );
}
