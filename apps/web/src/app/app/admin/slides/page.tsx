"use client";

import { ImagePlus } from "lucide-react";
import { useEffect, useState } from "react";
import {
  COVER_STYLES,
  PHOTO_TIMES,
  slideTexts,
  TEXTS_WITH_WORDINGS,
  type AdminSettingsDto,
  type AdminSlidePhoto,
  type CoverStyle,
  type PhotoUse,
  type SlideTextKey,
} from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useAdminSettings, useSaveSettings, useSendDailyPicks, useSlidePhotoActions, useSlidePhotos, useUploadSlideBackground } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Button, Chip, ChipGroup, cx, ErrorText, Section, Sheet, StickyFooter, Toggle } from "@/components/ui";
import { API_URL } from "@/lib/config";
import { haptic } from "@/lib/telegram";

type Draft = AdminSettingsDto["dailyPicks"];

const STYLE_LABEL: Record<CoverStyle, string> = { auto: "Automatic", salary: "With the salary", plain: "Without it" };
const TIME_LABEL = { day: "Day", sunset: "Sunset", night: "Night" } as const;
const TEXT_GROUPS: { title: string; keys: [SlideTextKey, string][] }[] = [
  { title: "Opening slide", keys: [["coverSalary", "Above the salary"], ["coverPlain", "Title without a salary"], ["coverIntl", "Title for NGO and international"]] },
  { title: "Closing slide", keys: [["closing", "Text"], ["button", "Orange button"]] },
  { title: "TikTok title", keys: [["titleSalary", "With the salary"], ["titlePlain", "Without a salary"], ["titleIntl", "NGO and international"]] },
  {
    title: "Caption",
    keys: [
      ["introSalary", "First lines, with the salary"],
      ["introPlain", "First lines, without a salary"],
      ["introIntl", "First lines, NGO and international"],
      ["howTo", "How to find the jobs"],
      ["ask", "Last lines"],
      ["tagsPay", "Hashtags, top paying (5 at most)"],
      ["tagsIntl", "Hashtags, NGO and international (5 at most)"],
    ],
  },
];

/** Admin → TikTok slides: the two daily posts (times, cover, texts, photos) and "make one now". */
export default function SlidesAdminPage() {
  const settings = useAdminSettings();
  const save = useSaveSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings.data && !draft) setDraft(settings.data.dailyPicks);
  }, [settings.data, draft]);

  if (!draft || !settings.data) {
    return (
      <AdminShell title="TikTok slides">
        <div className="mt-5">{settings.isError ? <ErrorText>{settings.error.message}</ErrorText> : <RowsSkeleton count={4} />}</div>
      </AdminShell>
    );
  }
  const set = (patch: Partial<Draft>) => {
    setSaved(false);
    setDraft((d) => d && { ...d, ...patch });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.data.dailyPicks);

  return (
    <AdminShell title="TikTok slides" subtitle="Two posts a day in your Telegram, as files in posting order, with the title and caption to paste.">
      <MakeNow unsaved={dirty} />

      <Section title="Every day">
        <Toggle label="Send the daily posts" description={draft.enabled ? "On: every admin gets both." : "Off."} checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
        <div className="mt-3 grid grid-cols-2 gap-3">
          <TimeField label="Top paying (Addis time)" value={draft.times.pay} onChange={(pay) => set({ times: { ...draft.times, pay } })} />
          <TimeField label="NGO and international" value={draft.times.intl} onChange={(intl) => set({ times: { ...draft.times, intl } })} />
        </div>
        <label className="mt-3 block text-[12px] font-medium text-hint">
          Show the salary on the opening slide when it is over (Br a month)
          <input
            inputMode="numeric"
            value={draft.coverMinSalary.toLocaleString("en-US")}
            onChange={(e) => set({ coverMinSalary: Math.min(1_000_000, Number(e.target.value.replace(/\D/g, "")) || 0) })}
            className="mt-1 h-10 w-full rounded-lg border border-separator px-3 text-[15px] text-text"
          />
        </label>
      </Section>

      <PhotoBank texts={draft.texts} />

      <Section title="Texts" description="An emptied box goes back to the original. {salary}, {orgs} and {n} are filled in for you.">
        <div className="flex flex-col gap-6">
          {TEXT_GROUPS.map((g) => (
            <div key={g.title} className="flex flex-col gap-3">
              <h3 className="text-[14px] font-semibold">{g.title}</h3>
              {g.keys.map(([key, label]) => (
                <label key={key} className="text-[12px] font-medium text-hint">
                  {label}
                  <textarea
                    value={draft.texts[key]}
                    rows={Math.min(8, Math.max(1, draft.texts[key].split("\n").length + Math.floor(draft.texts[key].length / 60)))}
                    maxLength={1500}
                    onChange={(e) => set({ texts: { ...draft.texts, [key]: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-separator px-3 py-2 text-[15px] leading-relaxed text-text"
                  />
                  {TEXTS_WITH_WORDINGS.includes(key) && <span className="font-normal">Leave an empty line between wordings; each post uses the next one.</span>}
                </label>
              ))}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Photo behind the job slides" description="One for each post.">
        <div className="grid grid-cols-2 gap-3">
          <SlideBackground group="pay" label="Top paying jobs" at={settings.data.slideBackgrounds.pay} />
          <SlideBackground group="intl" label="NGO and international" at={settings.data.slideBackgrounds.intl} />
        </div>
      </Section>

      <StickyFooter>
        {save.error && <ErrorText>{save.error.message}</ErrorText>}
        <Button
          loading={save.isPending}
          disabled={!dirty}
          onClick={() =>
            save.mutate(
              { dailyPicks: { ...draft, texts: slideTexts(draft.texts) } },
              {
                onSuccess: (data) => {
                  haptic.success();
                  setDraft(data.dailyPicks);
                  setSaved(true);
                },
                onError: () => haptic.error(),
              },
            )
          }
        >
          {saved && !dirty ? "Saved" : "Save"}
        </Button>
      </StickyFooter>
    </AdminShell>
  );
}

/** One post to my chat now: today's jobs again with new photos and wording, or other jobs. */
function MakeNow({ unsaved }: { unsaved: boolean }) {
  const send = useSendDailyPicks();
  const [group, setGroup] = useState<"pay" | "intl">("pay");
  const [style, setStyle] = useState<CoverStyle>("auto");
  const go = (jobs: "same" | "new") => send.mutate({ group, style, jobs }, { onSuccess: () => haptic.success(), onError: () => haptic.error() });
  const making = send.isPending ? send.variables.jobs : null;
  return (
    <Section title="Make a post now" description="Sent to your chat only, with the next photos and wording.">
      <ChipGroup>
        <Chip selected={group === "pay"} onClick={() => setGroup("pay")}>Top paying</Chip>
        <Chip selected={group === "intl"} onClick={() => setGroup("intl")}>NGO and international</Chip>
      </ChipGroup>
      <p className="mb-2 mt-4 text-[12px] font-medium text-hint">Opening slide</p>
      <ChipGroup>
        {COVER_STYLES.map((s) => (
          <Chip key={s} selected={style === s} onClick={() => setStyle(s)}>{STYLE_LABEL[s]}</Chip>
        ))}
      </ChipGroup>
      <div className="mt-4 flex flex-col gap-2">
        <Button loading={making === "same"} disabled={send.isPending} onClick={() => go("same")}>Make it with today&apos;s jobs</Button>
        <Button variant="secondary" loading={making === "new"} disabled={send.isPending} onClick={() => go("new")}>Make it with other jobs</Button>
      </div>
      {unsaved && <p className="mt-2 text-center text-[12px] text-hint">Save your changes first to use them.</p>}
      {send.isSuccess && <p className="mt-2 text-center text-[12px] text-hint">On its way: the bot sends it within two minutes.</p>}
      {send.error && <ErrorText>{send.error.message}</ErrorText>}
    </Section>
  );
}

const photoSrc = (p: AdminSlidePhoto) => (p.builtin ? `/slides/${p.id}.jpg` : `${API_URL}/public/slide-photos/${p.id}`);

function lastUsed(p: AdminSlidePhoto): string {
  if (!p.active) return "Off";
  if (!p.lastUsedAt) return "Not used yet";
  const days = Math.floor((Date.now() - Date.parse(p.lastUsedAt)) / 86_400_000);
  return days < 1 ? "Used today" : days === 1 ? "Used yesterday" : `Used ${days} days ago`;
}

function PhotoBank({ texts }: { texts: Draft["texts"] }) {
  const photos = useSlidePhotos();
  const { add } = useSlidePhotoActions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = photos.data?.find((p) => p.id === openId);

  const onFiles = async (files: File[]) => {
    setError(null);
    try {
      for (const [i, f] of files.entries()) {
        setProgress(`Adding ${i + 1} of ${files.length}`);
        await add.mutateAsync(await toSlideJpeg(f));
      }
      if (files.length) haptic.success();
    } catch (e) {
      haptic.error();
      setError(e instanceof Error ? e.message : "Couldn't add the photo");
    } finally {
      setProgress(null);
    }
  };

  return (
    <Section title="Photos for the opening and closing slides" description="Each post takes the ones that rested longest. Tap a photo to change it.">
      <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-separator text-[14px] font-semibold active:bg-neutral-50">
        <ImagePlus className="size-4" />
        {progress ?? "Add photos"}
        <input
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          disabled={progress !== null}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void onFiles(files);
          }}
        />
      </label>
      {error && <ErrorText>{error}</ErrorText>}
      {photos.isError && <ErrorText>{photos.error.message}</ErrorText>}
      {photos.isPending && <div className="mt-3"><RowsSkeleton count={2} /></div>}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {photos.data?.map((p) => (
          <button key={p.id} type="button" onClick={() => setOpenId(p.id)} className="text-left">
            <span className={cx("relative block aspect-[9/16] overflow-hidden rounded-lg border border-separator", !p.active && "opacity-40")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- plain preview */}
              <img src={photoSrc(p)} alt="" loading="lazy" className="size-full object-cover" />
            </span>
            <span className="mt-1 block text-[11px] font-medium">{p.goodFor.length === 2 ? "Opening, closing" : p.goodFor[0] === "cover" ? "Opening" : "Closing"}</span>
            <span className="block text-[11px] text-hint">{lastUsed(p)}</span>
          </button>
        ))}
      </div>
      {open && <PhotoSheet key={open.id} photo={open} title={texts.coverPlain} onClose={() => setOpenId(null)} />}
    </Section>
  );
}

function PhotoSheet({ photo, title, onClose }: { photo: AdminSlidePhoto; title: string; onClose: () => void }) {
  const { patch, remove } = useSlidePhotoActions();
  const [p, setP] = useState(photo);
  const [sure, setSure] = useState(false);
  const toggleUse = (use: PhotoUse) => {
    const next = p.goodFor.includes(use) ? p.goodFor.filter((u) => u !== use) : [...p.goodFor, use];
    if (next.length) setP({ ...p, goodFor: next });
  };
  const error = patch.error ?? remove.error;
  const done = { onSuccess: () => { haptic.success(); onClose(); }, onError: () => haptic.error() };
  return (
    <Sheet
      title="Photo"
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-2">
          {error && <ErrorText>{error.message}</ErrorText>}
          <Button loading={patch.isPending} onClick={() => patch.mutate({ id: p.id, body: { time: p.time, goodFor: p.goodFor, darkness: p.darkness, active: p.active } }, done)}>Save photo</Button>
          <Button variant="secondary" loading={remove.isPending} onClick={() => (sure ? remove.mutate(p.id, done) : setSure(true))}>
            {sure ? "Tap again to delete for good" : "Delete photo"}
          </Button>
        </div>
      }
    >
      <div className="relative mx-auto aspect-[9/16] w-48 overflow-hidden rounded-xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- plain preview */}
        <img src={photoSrc(p)} alt="" className="size-full object-cover" />
        <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${p.darkness})` }} />
        <p className="absolute left-3.5 top-[27%] whitespace-pre-line text-[15px] font-bold leading-snug text-white">
          {title}
          {"\nበ Gursha "}
          <span className="text-[#ff7a1a]">Jobs</span>
        </p>
      </div>
      <label className="mt-4 block text-[12px] font-medium text-hint">
        Darkness {Math.round(p.darkness * 100)}%
        <input type="range" min={30} max={95} value={Math.round(p.darkness * 100)} onChange={(e) => setP({ ...p, darkness: Number(e.target.value) / 100 })} className="mt-1 w-full accent-[#ff7a1a]" />
      </label>
      <p className="mb-2 mt-3 text-[12px] font-medium text-hint">Use it for</p>
      <ChipGroup>
        <Chip selected={p.goodFor.includes("cover")} onClick={() => toggleUse("cover")}>Opening</Chip>
        <Chip selected={p.goodFor.includes("closing")} onClick={() => toggleUse("closing")}>Closing</Chip>
      </ChipGroup>
      <p className="mb-2 mt-4 text-[12px] font-medium text-hint">Time of day</p>
      <ChipGroup>
        {PHOTO_TIMES.map((t) => (
          <Chip key={t} selected={p.time === t} onClick={() => setP({ ...p, time: t })}>{TIME_LABEL[t]}</Chip>
        ))}
      </ChipGroup>
      <div className="mt-4">
        <Toggle label="Use this photo" description={p.active ? "On." : "Off: kept here, never picked."} checked={p.active} onChange={(active) => setP({ ...p, active })} />
      </div>
    </Sheet>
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
