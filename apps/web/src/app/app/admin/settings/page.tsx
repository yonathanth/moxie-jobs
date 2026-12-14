"use client";

import { useEffect, useState } from "react";
import { RowsSkeleton } from "@/components/skeletons";
import type { AdminSettingsDto } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminSettings, useSaveSettings, useSendDailyPicks, useUploadSlideBackground } from "@/components/admin/hooks";
import { API_URL } from "@/lib/config";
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
        description="Every admin gets two slideshows as files, each at its own time: top paying jobs and top NGO and international jobs (employer named), three slides each, one job per slide, plus a caption to paste. Jobs from the last 48 hours that weren't in an earlier slideshow. You add the opening and closing slides. How to apply is never shown."
      >
        <Toggle
          label="Send the daily slides"
          description={draft.dailyPicks.enabled ? `On: top paying at ${draft.dailyPicks.times.pay}, NGO and international at ${draft.dailyPicks.times.intl}, Addis time.` : "Off."}
          checked={draft.dailyPicks.enabled}
          onChange={(enabled) => set({ dailyPicks: { ...draft.dailyPicks, enabled } })}
        />
        <div className="mt-3 grid grid-cols-2 gap-3">
          <TimeField label="Top paying (Addis time)" value={draft.dailyPicks.times.pay} onChange={(pay) => set({ dailyPicks: { ...draft.dailyPicks, times: { ...draft.dailyPicks.times, pay } } })} />
          <TimeField label="NGO and international" value={draft.dailyPicks.times.intl} onChange={(intl) => set({ dailyPicks: { ...draft.dailyPicks, times: { ...draft.dailyPicks.times, intl } } })} />
        </div>
        {settings.data && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <SlideBackground group="pay" label="Top paying jobs" at={settings.data.slideBackgrounds.pay} />
            <SlideBackground group="intl" label="NGO and international" at={settings.data.slideBackgrounds.intl} />
          </div>
        )}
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

/** A time of day, "HH:MM" (24-hour). */
function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (hhmm: string) => void }) {
  return (
    <label className="text-[12px] font-medium text-hint">
      {label}
      <input
        type="time"
        value={value}
        onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && onChange(e.target.value)}
        className="mt-1 h-10 w-full rounded-lg border border-separator bg-surface px-3 text-[15px] text-text"
      />
    </label>
  );
}

/** Any photo → a 1080×1920 JPEG, cropped to fill (like CSS object-fit: cover). */
async function toSlideJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That file isn't a photo we can read"));
      i.src = url;
    });
    const W = 1080;
    const H = 1920;
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    canvas.getContext("2d")!.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't prepare the photo"))), "image/jpeg", 0.85));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One set's background photo: what's there now, and Change photo. */
function SlideBackground({ group, label, at }: { group: "pay" | "intl"; label: string; at: string | null }) {
  const upload = useUploadSlideBackground();
  const [error, setError] = useState<string | null>(null);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      await upload.mutateAsync({ group, jpeg: await toSlideJpeg(file) });
      haptic.success();
    } catch (e) {
      haptic.error();
      setError(e instanceof Error ? e.message : "Couldn't upload the photo");
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] font-medium text-hint">{label}</p>
      <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-separator bg-[linear-gradient(170deg,#1f3a5f_0%,#2b2f36_55%,#1d1f22_100%)]">
        {at && (
          // eslint-disable-next-line @next/next/no-img-element -- a plain preview of the stored photo
          <img src={`${API_URL}/public/slide-backgrounds/${group}?v=${encodeURIComponent(at)}`} alt="" className="size-full object-cover" />
        )}
        {!at && <p className="absolute inset-x-0 bottom-2 text-center text-[11px] text-white/70">Default background</p>}
      </div>
      <label className="cursor-pointer rounded-lg border border-separator px-3 py-2 text-center text-[13px] font-semibold active:bg-neutral-50">
        {upload.isPending ? "Uploading…" : "Change photo"}
        <input type="file" accept="image/*" className="hidden" disabled={upload.isPending} onChange={(e) => void onFile(e.target.files?.[0])} />
      </label>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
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
