"use client";

import { useEffect, useState } from "react";
import { RowsSkeleton } from "@/components/skeletons";
import type { AdminSettingsDto } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminSettings, useSaveSettings, useSendDailyPicks } from "@/components/admin/hooks";
import { Button, Chip, ChipGroup, ErrorText, Section, StickyFooter, Toggle } from "@/components/ui";
import { haptic } from "@/lib/telegram";

type Draft = Pick<AdminSettingsDto, "betaAllPro" | "unpaidJobs" | "delivery" | "creators" | "welcomePaywall" | "winback" | "dailyPicks">;
const toDraft = (s: AdminSettingsDto): Draft => ({
  betaAllPro: s.betaAllPro,
  unpaidJobs: s.unpaidJobs,
  delivery: s.delivery,
  creators: s.creators,
  welcomePaywall: s.welcomePaywall,
  winback: s.winback,
  dailyPicks: s.dailyPicks,
});

export default function SettingsAdminPage() {
  const settings = useAdminSettings();
  const save = useSaveSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings.data && !draft) setDraft(toDraft(settings.data));
  }, [settings.data, draft]);

  if (!draft) {
    return (
      <AdminShell title="Settings">
        <div className="grid place-items-center py-16">{settings.isError ? <p className="text-sm text-danger">{settings.error.message}</p> : <div className="w-full"><RowsSkeleton count={4} /></div>}</div>
      </AdminShell>
    );
  }

  const set = (patch: Partial<Draft>) => {
    setSaved(false);
    setDraft((d) => d && { ...d, ...patch });
  };
  const setDelivery = (patch: Partial<Draft["delivery"]>) => set({ delivery: { ...draft.delivery, ...patch } });
  const original = settings.data && toDraft(settings.data);
  const dirty = JSON.stringify(draft) !== JSON.stringify(original);

  return (
    <AdminShell title="Settings">
      <Section title="Beta">
        <Toggle
          label="Everyone gets Pro"
          description={draft.betaAllPro ? "On: no paywalls, limits are Pro's for every user." : "Off: users get the plan they paid for (Free otherwise)."}
          checked={draft.betaAllPro}
          onChange={(betaAllPro) => set({ betaAllPro })}
        />
      </Section>

      <Section title="Welcome paywall" description="Shown once to each new free user, on the job feed right after they finish setup.">
        <Toggle
          label="Show the welcome paywall"
          description={
            draft.welcomePaywall.enabled
              ? "On: people who finish setup from now on see the plans once."
              : "Off: no upgrade pop-up after setup."
          }
          checked={draft.welcomePaywall.enabled}
          onChange={(enabled) => set({ welcomePaywall: { ...draft.welcomePaywall, enabled } })}
        />
        <div className="mt-3">
          <SecondsField
            label="Seconds after the feed opens"
            value={draft.welcomePaywall.delaySeconds}
            max={60}
            onChange={(delaySeconds) => set({ welcomePaywall: { ...draft.welcomePaywall, delaySeconds } })}
          />
        </div>
        <p className="mt-3 text-[12px] text-hint">Not shown during the beta or to people who already pay.</p>
      </Section>

      <Section
        title="Daily TikTok slides"
        description="Every admin gets a slideshow of the best jobs from the last 24 hours (cover, NGO and international, open to many, high pay, closing slide) plus a caption to paste. Employers of NGO and international jobs and how to apply are never shown."
      >
        <Toggle
          label="Send the daily slides"
          description={draft.dailyPicks.enabled ? `On: every day at ${String(draft.dailyPicks.hourEat).padStart(2, "0")}:00 Addis time.` : "Off."}
          checked={draft.dailyPicks.enabled}
          onChange={(enabled) => set({ dailyPicks: { ...draft.dailyPicks, enabled } })}
        />
        <div className="mt-3">
          <NumberField label="Hour (Addis time, 0 to 23)" value={draft.dailyPicks.hourEat} min={0} max={23} onChange={(hourEat) => set({ dailyPicks: { ...draft.dailyPicks, hourEat } })} />
        </div>
        <SendDailyPicksNow />
      </Section>

      <Section title="Failed payment message" description="A bot message after someone's payment fails, saying why, with a Try again button.">
        <Toggle
          label="Send the failed payment message"
          description={
            draft.winback.enabled
              ? "On: sent once, if they haven't paid or tried again by then."
              : "Off: no message after a failed payment."
          }
          checked={draft.winback.enabled}
          onChange={(enabled) => set({ winback: { ...draft.winback, enabled } })}
        />
        <div className="mt-3">
          <NumberField
            label="Minutes after the failed try (5 to 120)"
            value={draft.winback.delayMinutes}
            min={5}
            max={120}
            onChange={(delayMinutes) => set({ winback: { ...draft.winback, delayMinutes } })}
          />
        </div>
        <p className="mt-3 text-[12px] text-hint">At most once a week per person, never during quiet hours or to people who blocked the bot.</p>
      </Section>

      <Section title="Unpaid & volunteer jobs" description="Internships without pay, volunteer roles and other unpaid positions.">
        <ChipGroup>
          <Chip selected={draft.unpaidJobs === "label"} onClick={() => set({ unpaidJobs: "label" })}>
            Send, labelled &ldquo;Unpaid&rdquo;
          </Chip>
          <Chip selected={draft.unpaidJobs === "exclude"} onClick={() => set({ unpaidJobs: "exclude" })}>
            Don&apos;t send or show
          </Chip>
        </ChipGroup>
      </Section>

      <Section title="Alert timing" description="Hours are Addis Ababa time.">
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="Alert on jobs up to (hours old)" value={draft.delivery.maxJobAgeHours} min={1} max={168} onChange={(maxJobAgeHours) => setDelivery({ maxJobAgeHours })} />
          <NumberField label="Missed-jobs message at (hour)" value={draft.delivery.digestHourEat} min={0} max={23} onChange={(digestHourEat) => setDelivery({ digestHourEat })} />
          <NumberField label="Quiet hours from" value={draft.delivery.quietFromEat} min={0} max={23} onChange={(quietFromEat) => setDelivery({ quietFromEat })} />
          <NumberField label="Quiet hours until" value={draft.delivery.quietToEat} min={0} max={23} onChange={(quietToEat) => setDelivery({ quietToEat })} />
        </div>
        <p className="mt-3 text-[12px] text-hint">Alerts matched during quiet hours wait until they end. Same start and end = no quiet hours.</p>
      </Section>

      <Section title="Creators" description="How long a creator earns from the people their link brings.">
        <NumberField label="Months after joining (0 = forever)" value={draft.creators.earnMonths} min={0} max={120} onChange={(earnMonths) => set({ creators: { earnMonths } })} />
        <p className="mt-3 text-[12px] text-hint">Applies to payments from now on; earnings already recorded stay.</p>
      </Section>

      <StickyFooter>
        {save.error && <ErrorText>{save.error.message}</ErrorText>}
        <Button
          loading={save.isPending}
          disabled={!dirty}
          onClick={() =>
            save.mutate(draft, {
              onSuccess: (data) => {
                haptic.success();
                setDraft(toDraft(data));
                setSaved(true);
              },
              onError: () => haptic.error(),
            })
          }
        >
          {saved && !dirty ? "Saved" : "Save settings"}
        </Button>
      </StickyFooter>
    </AdminShell>
  );
}

/** Seconds with up to one decimal (3.5). Keeps what's typed ("3.") while the value stays a clamped number. */
function SecondsField({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // Only when the value changes from outside (e.g. after saving).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label className="text-[12px] font-medium text-hint">
      {label}
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          const t = e.target.value.replace(",", ".").replace(/[^\d.]/g, "").replace(/^(\d*\.\d?).*$/, "$1");
          setText(t);
          const n = Number(t);
          if (t !== "" && Number.isFinite(n)) onChange(Math.min(max, Math.max(0, n)));
        }}
        onBlur={() => setText(String(value))}
        className="mt-1 h-10 w-full rounded-lg border border-separator px-3 text-[15px] text-text"
      />
    </label>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <label className="text-[12px] font-medium text-hint">
      {label}
      <input
        inputMode="numeric"
        value={String(value)}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value.replace(/\D/g, "")) || min)))}
        className="mt-1 h-10 w-full rounded-lg border border-separator px-3 text-[15px] text-text"
      />
    </label>
  );
}

/** Today's slides to my chat now, to check them (doesn't count as the day's set). */
function SendDailyPicksNow() {
  const send = useSendDailyPicks();
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <Button variant="secondary" loading={send.isPending} onClick={() => send.mutate(undefined, { onSuccess: () => haptic.success(), onError: () => haptic.error() })}>
        Send me today&apos;s slides now
      </Button>
      {send.isSuccess && <p className="text-center text-[12px] text-hint">On its way: the bot sends them to your chat within a minute.</p>}
      {send.error && <ErrorText>{send.error.message}</ErrorText>}
    </div>
  );
}
