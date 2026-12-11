"use client";

import { ChevronRight, Plus, UserRound } from "lucide-react";
import { useState } from "react";
import { CREATOR_CODE, formatShare, type AdminCreatorDetail, type AdminCreatorRow } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminCreator, useAdminCreators, useCreatorActions } from "@/components/admin/hooks";
import { CreatorDaysChart, CreatorLinkBox, CreatorTotalsGrid, PayoutList } from "@/components/creators/CreatorStats";
import { RowsSkeleton } from "@/components/skeletons";
import { Badge, Button, Card, Chip, ChipGroup, ErrorText, IconTile, Sheet, Spinner } from "@/components/ui";
import { formatBirr } from "@/lib/plans";
import { haptic } from "@/lib/telegram";

/** Admin → Creators: referral links with a profit share; who joined, who paid, what we owe. */
export default function CreatorsAdminPage() {
  const creators = useAdminCreators();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const rows = creators.data ?? [];
  const owed = rows.reduce((sum, c) => sum + c.totals.owedEtb, 0);

  return (
    <AdminShell title="Creators" subtitle={rows.length ? `${formatBirr(owed)} owed in total` : undefined}>
      <Button className="mt-5" onClick={() => setCreating(true)}>
        <Plus className="size-4" />
        New creator link
      </Button>

      {creators.isPending ? (
        <div className="mt-4"><RowsSkeleton count={4} /></div>
      ) : creators.isError ? (
        <p className="mt-6 px-1 text-sm text-danger">{creators.error.message}</p>
      ) : rows.length === 0 ? (
        <Card className="mt-4 text-center text-sm text-hint">No creators yet. Make a link and give it to a creator.</Card>
      ) : (
        <div className="mt-4 flex flex-col gap-2">
          {rows.map((c) => (
            <CreatorRow key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
          ))}
        </div>
      )}

      {creating && (
        <CreateSheet
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      )}
      {openId && <CreatorSheet id={openId} onClose={() => setOpenId(null)} />}
    </AdminShell>
  );
}

function CreatorRow({ c, onOpen }: { c: AdminCreatorRow; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="text-left">
      <Card className="flex items-center gap-3 transition-colors active:bg-neutral-50">
        <IconTile tone="neutral" size="sm">
          <UserRound />
        </IconTile>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-[15px] font-semibold">{c.name}</p>
            <Badge>{formatShare(c.shareBps)}</Badge>
            {c.status === "paused" && <Badge>Paused</Badge>}
          </div>
          <p className="truncate text-[12px] text-hint">
            c_{c.code} · {c.totals.joined} joined · {c.totals.paying} paid · {formatBirr(c.totals.owedEtb)} owed
          </p>
        </div>
        <ChevronRight className="size-4 text-hint-light" />
      </Card>
    </button>
  );
}

/** Percent text ("12.5") ↔ basis points. */
const toBps = (s: string): number | null => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block text-[12px] font-medium text-hint">
      {label}
      <div className="mt-1">{children}</div>
      {hint && <p className="mt-1 text-[11px] text-hint-light">{hint}</p>}
    </label>
  );
}

const inputClass = "h-11 w-full rounded-xl border border-separator bg-surface px-3 text-[15px] text-text outline-none placeholder:text-hint-light focus:border-ink";

function CreateSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { create } = useCreatorActions();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [share, setShare] = useState("20");
  const [account, setAccount] = useState("");
  const [note, setNote] = useState("");
  const bps = toBps(share);
  const codeOk = CREATOR_CODE.test(code);
  const valid = name.trim().length > 0 && codeOk && bps !== null;

  return (
    <Sheet
      title="New creator link"
      onClose={onClose}
      footer={
        <>
          {create.error && <ErrorText>{create.error.message}</ErrorText>}
          <Button
            disabled={!valid}
            loading={create.isPending}
            onClick={() =>
              create.mutate(
                { name: name.trim(), code, shareBps: bps!, account: account.trim() || undefined, note: note.trim() || undefined },
                {
                  onSuccess: (d) => {
                    haptic.success();
                    onCreated(d.id);
                  },
                  onError: () => haptic.error(),
                },
              )
            }
          >
            Create link
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Abebe Tech" className={inputClass} />
        </Field>
        <Field label="Code (in the link)" hint={code ? (codeOk ? `t.me/…?start=c_${code}` : "3–32 lowercase letters, digits or _") : "Can't be changed later."}>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
            maxLength={32}
            placeholder="abebe"
            autoCapitalize="none"
            className={inputClass}
          />
        </Field>
        <Field label="Profit share (%)" hint="Of everything the people they bring pay. Changes apply to later payments only.">
          <input value={share} onChange={(e) => setShare(e.target.value)} inputMode="decimal" className={inputClass} />
        </Field>
        <Field label="Their Telegram (optional)" hint="@username or Telegram ID. Lets them see their stats in Profile. They must have opened the bot.">
          <input value={account} onChange={(e) => setAccount(e.target.value)} maxLength={64} placeholder="@username" autoCapitalize="none" className={inputClass} />
        </Field>
        <Field label="Note (optional)">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="TikTok, 40k followers" className={inputClass} />
        </Field>
      </div>
    </Sheet>
  );
}

function CreatorSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useAdminCreator(id);
  const [mode, setMode] = useState<"view" | "edit" | "payout">("view");
  const c = q.data;

  return (
    <Sheet title={c?.name ?? "Creator"} onClose={onClose}>
      {q.isPending ? (
        <div className="grid place-items-center py-12"><Spinner /></div>
      ) : q.isError || !c ? (
        <p className="text-sm text-danger">{q.error?.message ?? "Not found"}</p>
      ) : mode === "edit" ? (
        <EditForm c={c} onDone={() => setMode("view")} />
      ) : mode === "payout" ? (
        <PayoutForm c={c} onDone={() => setMode("view")} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ink">{formatShare(c.shareBps)} share</Badge>
            <Badge tone={c.status === "active" ? "emerald" : "neutral"}>{c.status === "active" ? "Active" : "Paused"}</Badge>
            <Badge>{c.account ? `${c.account.name}${c.account.username ? ` · @${c.account.username}` : ""}` : "No account linked"}</Badge>
          </div>
          <CreatorLinkBox link={c.link} />
          <CreatorTotalsGrid totals={c.totals} />
          <CreatorDaysChart days={c.days} />
          <p className="text-[12px] text-hint">
            {c.earnMonths ? `Earns on what people pay in their first ${c.earnMonths} months` : "Earns on everything people pay, with no time limit"} (Settings → Creators).
            {c.note ? ` Note: ${c.note}` : ""}
          </p>
          <div className="modal-actions !mt-0 !grid grid-cols-2 !gap-2">
            <Button variant="secondary" onClick={() => setMode("edit")}>
              Edit
            </Button>
            <Button variant="accent" disabled={c.totals.owedEtb <= 0} onClick={() => setMode("payout")}>
              Record payout
            </Button>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold">Payouts</p>
            <PayoutList payouts={c.payouts} empty="Nothing paid out yet." />
          </div>
        </div>
      )}
    </Sheet>
  );
}

function EditForm({ c, onDone }: { c: AdminCreatorDetail; onDone: () => void }) {
  const { update } = useCreatorActions();
  const [name, setName] = useState(c.name);
  const [share, setShare] = useState(String(c.shareBps / 100));
  const [status, setStatus] = useState(c.status);
  const [account, setAccount] = useState(c.account?.username ? `@${c.account.username}` : "");
  const [note, setNote] = useState(c.note ?? "");
  const bps = toBps(share);
  const originalAccount = c.account?.username ? `@${c.account.username}` : "";

  const save = () => {
    const body: Parameters<typeof update.mutate>[0]["body"] = {};
    if (name.trim() !== c.name) body.name = name.trim();
    if (bps !== null && bps !== c.shareBps) body.shareBps = bps;
    if (status !== c.status) body.status = status;
    if (account.trim() !== originalAccount) body.account = account.trim();
    if (note.trim() !== (c.note ?? "")) body.note = note.trim();
    if (!Object.keys(body).length) return onDone();
    update.mutate(
      { id: c.id, body },
      {
        onSuccess: () => {
          haptic.success();
          onDone();
        },
        onError: () => haptic.error(),
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Field label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={inputClass} />
      </Field>
      <Field label="Profit share (%)" hint="Applies to payments from now on. Past earnings keep the share they were made at.">
        <input value={share} onChange={(e) => setShare(e.target.value)} inputMode="decimal" className={inputClass} />
      </Field>
      <Field label="Status" hint="Paused: the link still opens the bot, but new people don't count as theirs. People already theirs keep earning.">
        <ChipGroup>
          <Chip selected={status === "active"} onClick={() => setStatus("active")}>
            Active
          </Chip>
          <Chip selected={status === "paused"} onClick={() => setStatus("paused")}>
            Paused
          </Chip>
        </ChipGroup>
      </Field>
      <Field label="Their Telegram" hint="@username or Telegram ID. Empty = no account linked.">
        <input value={account} onChange={(e) => setAccount(e.target.value)} maxLength={64} placeholder="@username" autoCapitalize="none" className={inputClass} />
      </Field>
      <Field label="Note">
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
      </Field>
      {update.error && <ErrorText>{update.error.message}</ErrorText>}
      <div className="modal-actions !mt-0 !grid grid-cols-2 !gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={!name.trim() || bps === null} loading={update.isPending} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}

function PayoutForm({ c, onDone }: { c: AdminCreatorDetail; onDone: () => void }) {
  const { payout } = useCreatorActions();
  const [amount, setAmount] = useState(String(c.totals.owedEtb));
  const [method, setMethod] = useState("telebirr");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const n = Number(amount);
  const valid = Number.isInteger(n) && n >= 1 && n <= c.totals.owedEtb;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px] text-hint">
        We owe {c.name} <span className="font-semibold text-text">{formatBirr(c.totals.owedEtb)}</span>. Record money once you&apos;ve sent it.
      </p>
      <Field label="Amount (Br)">
        <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={inputClass} />
      </Field>
      <Field label="Sent with">
        <ChipGroup>
          {["telebirr", "CBE Birr", "Bank transfer", "Cash"].map((m) => (
            <Chip key={m} selected={method === m} onClick={() => setMethod(m)}>
              {m}
            </Chip>
          ))}
        </ChipGroup>
      </Field>
      <Field label="Reference (optional)" hint="Transaction id, so it can be traced.">
        <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={inputClass} />
      </Field>
      <Field label="Note (optional)">
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
      </Field>
      {payout.error && <ErrorText>{payout.error.message}</ErrorText>}
      <div className="modal-actions !mt-0 !grid grid-cols-2 !gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={!valid}
          loading={payout.isPending}
          onClick={() =>
            payout.mutate(
              { id: c.id, body: { amountEtb: n, method, reference: reference.trim() || undefined, note: note.trim() || undefined } },
              {
                onSuccess: () => {
                  haptic.success();
                  onDone();
                },
                onError: () => haptic.error(),
              },
            )
          }
        >
          Record {valid ? formatBirr(n) : "payout"}
        </Button>
      </div>
    </div>
  );
}
