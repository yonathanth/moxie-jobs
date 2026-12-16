"use client";

import { ArrowRight, Check, Plus } from "lucide-react";
import { useState } from "react";
import { haptic } from "@/lib/telegram";
import { Button, cx, ErrorText, ModalActions, Sheet } from "../ui";

export interface HaveGap {
  gap: string;
  detail?: string;
}

/**
 * Right after tailoring (and from the score sheet's job match): the things the job asks for that
 * the CV doesn't show. They may just have left them out: what they tick (with an optional where / how)
 * is added by the AI (`POST /cv/:id/add-gaps`); nothing they leave unticked goes in.
 */
export function GapsSheet({
  gaps,
  error,
  onClose,
  onAdd,
}: {
  gaps: string[];
  error: string | null;
  onClose: () => void;
  onAdd: (items: HaveGap[]) => void;
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [details, setDetails] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const selected = gaps.filter((g) => checked[g]).map((g) => ({ gap: g, detail: details[g]?.trim() || undefined }));

  return (
    <Sheet title="Do you have any of these?" onClose={onClose}>
      <p className="px-1 text-[14px] leading-snug text-neutral-700">
        The job asks for them, but your CV doesn&apos;t show them. Tick the ones you have and AI adds them. Nothing you leave unticked goes in.
      </p>
      <ul className="mt-3 space-y-2">
        {gaps.map((g) => {
          const on = !!checked[g];
          return (
            <li key={g} className={cx("rounded-2xl border bg-surface transition-colors", on ? "border-ink" : "border-separator")}>
              <button
                type="button"
                onClick={() => {
                  haptic.select();
                  setChecked((c) => ({ ...c, [g]: !on }));
                }}
                className="flex w-full items-start gap-3 px-3.5 py-3 text-left"
              >
                <span className={cx("mt-px grid size-[18px] shrink-0 place-items-center rounded-[5px] border", on ? "border-ink bg-ink text-white" : "border-neutral-300")}>
                  {on && <Check className="size-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 text-[14px] leading-snug">{g}</span>
              </button>
              {on && (
                <div className="-mt-1 pb-3 pl-[2.6rem] pr-3.5">
                  {open[g] || details[g] ? (
                    <input
                      autoFocus
                      value={details[g] ?? ""}
                      maxLength={200}
                      onChange={(e) => setDetails((d) => ({ ...d, [g]: e.target.value }))}
                      placeholder="e.g. used it every day at my last job, 2 years"
                      className="w-full rounded-xl border border-separator bg-neutral-50 px-2.5 py-2 text-[14px] outline-none placeholder:text-hint-light focus:border-ink focus:bg-surface"
                    />
                  ) : (
                    <button type="button" onClick={() => setOpen((o) => ({ ...o, [g]: true }))} className="inline-flex items-center gap-1 text-[12px] font-semibold text-hint">
                      <Plus className="size-3.5" />
                      Add where or how (optional)
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <ModalActions>
        {error && <ErrorText>{error}</ErrorText>}
        <Button variant="accent" disabled={!selected.length} onClick={() => onAdd(selected)}>
          {selected.length ? `Add ${selected.length} to my CV` : "Tick the ones you have"}
          <ArrowRight className="size-4" />
        </Button>
        <button type="button" onClick={onClose} className="py-1 text-center text-[13px] font-semibold text-hint">
          I don&apos;t have these
        </button>
      </ModalActions>
    </Sheet>
  );
}
