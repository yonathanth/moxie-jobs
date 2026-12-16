"use client";

import { Briefcase, Check, CheckCircle2, ChevronRight, Clock, Download, Save, Eye, Lock, MessageCircle, Palette, PencilLine, Target, Trash2, Undo2, Wand2, XCircle } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CvContent, CvDetailDto, CvReviewTip } from "@ethio/shared";
import { CvEditor, type EditorTarget } from "@/components/cv/editor/CvEditor";
import { CvPreview } from "@/components/cv/CvPreview";
import { DeleteCvDialog } from "@/components/cv/DeleteCvDialog";
import { CvLimitOptions, PackPay, type PackPurchase } from "@/components/cv/flow";
import { AskAiSheet } from "@/components/cv/AskAiSheet";
import { GapsSheet, type HaveGap } from "@/components/cv/GapsSheet";
import { useAddGaps, useAiEditCv, useCv, useCvPreview, useCvTemplates, useReviewCv, useSendCv, useUnlockCv, useUpdateCv } from "@/components/cv/hooks";
import { MoxieLoader } from "@/components/moxie";
import { usePaywall } from "@/components/paywall";
import { ScoreChip, ScoreSheet } from "@/components/cv/ScorePanel";
import { useBackButton } from "@/components/miniapp/hooks";
import { useSession } from "@/components/miniapp/session";
import { CvPageSkeleton, PaperSkeleton, TemplatesSkeleton } from "@/components/skeletons";
import { Badge, Button, CenteredMessage, cx, Dialog, ErrorText, IconTile, Sheet, Skeleton, Spinner, StickyFooter } from "@/components/ui";
import { BOT_URL } from "@/lib/config";
import { scoreContent } from "@/lib/cv-score";
import { haptic, openExternal } from "@/lib/telegram";

export default function CvPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const cv = useCv(id);

  if (cv.isPending) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-lg px-4 pb-28 pt-5">
        <CvPageSkeleton />
      </main>
    );
  }
  if (cv.isError) {
    return (
      <CenteredMessage title="Couldn't open this CV" body={cv.error.message}>
        <Button onClick={() => router.push("/app/cvs")}>Back to my CVs</Button>
      </CenteredMessage>
    );
  }
  // Keyed by id: the editor's draft starts from this CV once, then lives locally (autosaved).
  return <CvWorkspace key={cv.data.id} initial={cv.data} />;
}

const AUTOSAVE_MS = 900;

function CvWorkspace({ initial }: { initial: CvDetailDto }) {
  const router = useRouter();
  usePreloadTemplates();
  const cv = useCv(initial.id);
  const doc = cv.data ?? initial;
  const update = useUpdateCv(doc.id);
  const aiEdit = useAiEditCv(doc.id);
  const addGaps = useAddGaps(doc.id);
  const review = useReviewCv(doc.id);
  const paywall = usePaywall();
  const { me } = useSession();

  const [tab, setTab] = useState<"preview" | "edit">("preview");
  const [sheet, setSheet] = useState<"score" | "design" | "ask" | "gaps" | null>(null);
  /** What the Ask AI box starts with (a tip from the score sheet, or empty). */
  const [askText, setAskText] = useState("");
  const [payment, setPayment] = useState<PackPurchase | null>(null);
  const [draft, setDraft] = useState<CvContent>(() => structuredClone(initial.content));
  const [pendingSave, setPendingSave] = useState(false);
  const [target, setTarget] = useState<EditorTarget | null>(null);
  const [tips, setTips] = useState<CvReviewTip[] | null>(null);
  const [undo, setUndo] = useState<{ content: CvContent; from: number; to: number } | null>(null);

  const preview = useCvPreview(doc.id, `${doc.updatedAt}:${doc.templateId}`);
  const score = useMemo(() => scoreContent(draft, doc.jobRequirements), [draft, doc.jobRequirements]);

  // Autosave: the draft goes to the server a moment after typing stops (and on leaving the page).
  const latest = useRef({ draft, pendingSave, save: update.mutate });
  useEffect(() => {
    latest.current = { draft, pendingSave, save: update.mutate };
  });
  useEffect(() => {
    if (!pendingSave) return;
    const t = setTimeout(() => {
      setPendingSave(false);
      latest.current.save({ content: latest.current.draft });
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [draft, pendingSave]);
  useEffect(
    () => () => {
      if (latest.current.pendingSave) latest.current.save({ content: latest.current.draft });
    },
    [],
  );
  const edit = (next: CvContent) => {
    setDraft(next);
    setPendingSave(true);
  };

  useBackButton(() => {
    if (sheet) setSheet(null);
    else if (tab === "edit") setTab("preview");
    else router.push("/app/cvs");
  });

  const goTo = (t: { section: string; index?: number; field?: string }) => {
    setTab("edit");
    setTarget({ ...t, nonce: Date.now() });
  };

  /** Ask AI, starting from `prefill`. Free plan without a paid CV: the paywall. */
  const askAi = (prefill = "") => {
    if (!doc.canPolish) return paywall.gate("cv_ai");
    aiEdit.reset();
    setAskText(prefill);
    setSheet("ask");
  };
  const runAiEdit = (request: string) => {
    const before = draft;
    const from = score.total;
    setAskText(request);
    setSheet(null);
    aiEdit.mutate(
      { content: draft, request },
      {
        onSuccess: (r) => {
          haptic.success();
          edit(r.content);
          setUndo({ content: before, from, to: scoreContent(r.content, doc.jobRequirements).total });
        },
        onError: () => {
          haptic.error();
          setSheet("ask");
        },
      },
    );
  };

  // Just tailored (`?gaps=1` from the CV flows): "Do you have any of these?" when the job asks for things the CV doesn't show.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("gaps")) return;
    router.replace(`/app/cvs/${doc.id}`);
    if (doc.gaps.length) setSheet("gaps");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const runAddGaps = (items: HaveGap[]) => {
    const before = draft;
    const from = score.total;
    setSheet(null);
    addGaps.mutate(
      { content: draft, items },
      {
        onSuccess: (r) => {
          haptic.success();
          edit(r.content);
          setUndo({ content: before, from, to: scoreContent(r.content, doc.jobRequirements).total });
        },
        onError: () => {
          haptic.error();
          setSheet("gaps");
        },
      },
    );
  };

  if (payment) return <UnlockWaiting cv={doc} payment={payment} onDone={() => setPayment(null)} />;

  const saving = update.isPending || pendingSave;
  // Save now (also what the Saved chip does while changes are waiting to autosave, or after a failed save).
  const saveNow = () => {
    setPendingSave(false);
    update.mutate({ content: draft }, { onSuccess: () => haptic.success(), onError: () => haptic.error() });
  };

  return (
    <main className="mx-auto min-h-dvh w-full max-w-lg px-4 pb-44 pt-5 animate-fade-up">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm text-hint">
            {doc.kind === "tailored" ? "Tailored CV" : doc.flow === "improve" ? "Improved CV" : "Base CV"}
            {doc.locked && (
              <Badge tone="accent">
                <Lock className="size-3" />
                Locked
              </Badge>
            )}
          </p>
          <h1 className="mt-0.5 text-[21px] font-bold leading-tight tracking-tight">{doc.title}</h1>
          {doc.jobId && doc.jobTitle && (
            <Link href={`/app/jobs/${doc.jobId}`} className="mt-1 inline-flex max-w-full items-center gap-1 text-[13px] font-medium text-accent-strong">
              <Target className="size-3.5 shrink-0" />
              <span className="truncate">{doc.jobTitle}</span>
            </Link>
          )}
        </div>
      </header>

      {/* Preview | Edit and the score, kept in reach while scrolling. */}
      <div className="sticky top-0 z-20 -mx-4 mt-4 flex items-center gap-2 border-b border-separator-subtle bg-bg/90 px-4 py-2 backdrop-blur">
        {/* One toggle that names the other view: "Edit" while previewing, "Preview" while editing. */}
        {(() => {
          const [next, label, Icon] = tab === "preview" ? (["edit", "Edit", PencilLine] as const) : (["preview", "Preview", Eye] as const);
          return (
            <button
              type="button"
              onClick={() => {
                haptic.select();
                setTab(next);
              }}
              className="flex h-10 min-w-0 flex-1 basis-0 items-center justify-center gap-1.5 rounded-xl bg-ink px-3.5 text-sm font-semibold text-white transition-colors"
            >
              <Icon className="size-4" />
              {label}
            </button>
          );
        })()}
        <ScoreChip score={score} onOpen={() => setSheet("score")} />
        <SaveChip state={update.isPending ? "saving" : update.isError ? "error" : pendingSave ? "unsaved" : "saved"} onSave={saveNow} />
      </div>

      {undo && (
        <div className="mt-2 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px]">
          <Check className="size-4 shrink-0 text-emerald-700" />
          <span className="flex-1 text-emerald-900">
            Changes made.{" "}
            {undo.to !== undo.from && (
              <>
                Score {undo.from} → <strong>{undo.to}</strong>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              edit(undo.content);
              setUndo(null);
            }}
            className="inline-flex items-center gap-1 font-semibold text-emerald-800"
          >
            <Undo2 className="size-3.5" />
            Undo
          </button>
        </div>
      )}
      {review.error && !sheet && <p className="mt-2 text-center text-sm text-danger">{review.error.message}</p>}

      {/* Ask AI: any change, in their own words. */}
      <button
        type="button"
        onClick={() => {
          haptic.select();
          askAi();
        }}
        className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-accent-border bg-accent-soft/50 px-3.5 py-3 text-left transition-colors active:bg-accent-soft"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-white">
          <Wand2 className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Ask AI to change anything</span>
          <span className="block truncate text-[13px] text-hint">Your details, a job, the wording. Just say it.</span>
        </span>
        {doc.canPolish ? <ChevronRight className="size-5 shrink-0 text-hint-light" /> : <Lock className="size-4 shrink-0 text-accent-strong" />}
      </button>

      {tab === "preview" ? (
        <div className="mt-2">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[12px] text-hint">{saving ? "Saving…" : preview.isFetching ? "Updating preview…" : "Exactly how the PDF looks"}</span>
            <button type="button" onClick={() => setSheet("design")} className="inline-flex items-center gap-1.5 rounded-lg border border-separator bg-surface px-3 py-1.5 text-[13px] font-semibold">
              <Palette className="size-4 text-accent" />
              Design
            </button>
          </div>
          {preview.data ? (
            <CvPreview html={preview.data.html} watermark={doc.locked} loading={preview.isFetching || saving} />
          ) : preview.isError ? (
            <ErrorText>{preview.error.message}</ErrorText>
          ) : (
            <PaperSkeleton />
          )}
        </div>
      ) : (
        <div className="mt-2">
          {/* The Saved chip in the bar shows save state; only a failure needs its reason spelled out. */}
          {update.isError && <p className="mb-2 px-1 text-[12px] text-danger">Not saved: {update.error.message}</p>}
          <CvEditor content={draft} onChange={edit} target={target} />
        </div>
      )}
      <DeleteButton id={doc.id} title={doc.title} />

      <Actions cv={doc} onCheckout={setPayment} flushing={saving} />

      {sheet === "score" && (
        <ScoreSheet
          score={score}
          content={draft}
          canPolish={doc.canPolish}
          aiLeft={doc.aiLeft}
          gaps={doc.gaps}
          isTailored={doc.kind === "tailored"}
          onClose={() => setSheet(null)}
          onGoTo={goTo}
          onAskAi={askAi}
          onHaveGaps={() => {
            addGaps.reset();
            setSheet("gaps");
          }}
          onReview={() => review.mutate(draft, { onSuccess: (t) => setTips(t.tips), onError: () => haptic.error() })}
          reviewing={review.isPending}
          tips={tips}
        />
      )}
      {sheet === "design" && <DesignSheet cv={doc} onClose={() => setSheet(null)} />}
      {sheet === "ask" && (
        <AskAiSheet
          initial={askText}
          left={doc.aiLeft?.polish ?? null}
          error={aiEdit.error?.message ?? null}
          onClose={() => setSheet(null)}
          onSubmit={runAiEdit}
        />
      )}
      {sheet === "gaps" && doc.gaps.length > 0 && (
        <GapsSheet gaps={doc.gaps} error={addGaps.error?.message ?? null} onClose={() => setSheet(null)} onAdd={runAddGaps} />
      )}
      {addGaps.isPending && (
        <MoxieLoader animation="polish" crowned={me.plan !== "free"} messages={["Adding what you have…", "Fitting it into your CV…", "Checking it all reads well…"]} />
      )}
      {aiEdit.isPending && (
        <MoxieLoader animation="polish" crowned={me.plan !== "free"} messages={["Making your changes…", "Rewriting it the way you asked…", "Checking it all reads well…"]} />
      )}
    </main>
  );
}

/** Save state in the top bar: Saved (with a tick), Saving…, or a Save button while changes wait or after a failed save. */
function SaveChip({ state, onSave }: { state: "saved" | "saving" | "unsaved" | "error"; onSave: () => void }) {
  if (state === "saving") {
    return (
      <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-separator bg-surface px-3 text-[13px] font-semibold text-hint" aria-live="polite">
        <Spinner size="xs" />
        Saving
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="inline-flex h-10 shrink-0 items-center gap-1 px-1 text-[13px] font-semibold text-emerald-700" aria-live="polite">
        <Check className="size-4" />
        Saved
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onSave}
      className={cx(
        "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold",
        state === "error" ? "border border-red-200 bg-red-50 text-danger" : "bg-ink text-white",
      )}
    >
      <Save className="size-4" />
      {state === "error" ? "Retry save" : "Save"}
    </button>
  );
}

/* ---------- download / unlock ---------- */

/**
 * One button: Download. The PDF arrives in the chat with the bot (a Mini App can't save files),
 * so a success dialog says so and offers where to go next. A locked CV (plan allowance used up) is
 * downloaded by unlocking it: with a CV credit if they have one, otherwise after buying a CV pack.
 */
function Actions({ cv, onCheckout, flushing }: { cv: CvDetailDto; onCheckout: (p: PackPurchase) => void; flushing: boolean }) {
  const { me } = useSession();
  const send = useSendCv(cv.id);
  const unlock = useUnlockCv(cv.id);
  const [done, setDone] = useState(false);
  const [packs, setPacks] = useState(false);

  const download = () => {
    if (cv.locked) {
      if (cv.unlockCredits <= 0) return setPacks(true);
      // Unlocking sends the clean PDF to the chat.
      return unlock.mutate(undefined, {
        onSuccess: () => {
          haptic.success();
          setDone(true);
        },
        onError: () => haptic.error(),
      });
    }
    send.mutate(undefined, {
      onSuccess: (r) => {
        if (r.sent) {
          haptic.success();
          setDone(true);
        } else haptic.error();
      },
      onError: () => haptic.error(),
    });
  };

  const error =
    send.error?.message ??
    unlock.error?.message ??
    (send.data && !send.data.sent ? "We couldn't send it to your chat. Open the bot chat, press Start, then try again." : null);

  return (
    <>
      <StickyFooter>
        {error && <ErrorText>{error}</ErrorText>}
        <Button variant="accent" loading={send.isPending || unlock.isPending} disabled={flushing} onClick={download}>
          <Download className="size-4" />
          Download
        </Button>
        {cv.locked && (
          <p className="text-center text-[11px] text-hint">
            {cv.unlockCredits > 0
              ? `Uses 1 of your ${cv.unlockCredits} ${cv.flow === "tailor" ? "tailored" : "new"} CV ${cv.unlockCredits === 1 ? "credit" : "credits"}.`
              : me.effectivePlan === "free"
                ? "Subscribe or get a CV pack to download this one."
                : "You've used the CVs in your plan. Get a CV pack to download this one."}
          </p>
        )}
      </StickyFooter>
      {packs && <PackSheet cvId={cv.id} onClose={() => setPacks(false)} onCheckout={onCheckout} />}
      {done && <DownloadedDialog cv={cv} onClose={() => setDone(false)} />}
    </>
  );
}

/** After a download: the PDF is in the chat. Next: open the chat, or go use the CV. */
function DownloadedDialog({ cv, onClose }: { cv: Pick<CvDetailDto, "jobId" | "kind">; onClose: () => void }) {
  const router = useRouter();
  const next =
    cv.kind === "tailored" && cv.jobId ? { label: "Back to the job", href: `/app/jobs/${cv.jobId}` } : { label: "Find jobs to apply to", href: "/app/jobs" };
  return (
    <Dialog
      labelId="cv-downloaded-title"
      onClose={onClose}
      icon={
        <IconTile tone="emerald">
          <CheckCircle2 className="size-5" />
        </IconTile>
      }
      title="Your CV is downloaded"
      body="We sent the PDF to your chat with the bot. Open it there to save it or send it to employers."
    >
      <Button
        onClick={() => {
          openExternal(BOT_URL);
          onClose();
        }}
      >
        <MessageCircle className="size-4" />
        Open the chat
      </Button>
      <Button variant="secondary" onClick={() => router.push(next.href)}>
        <Briefcase className="size-4" />
        {next.label}
      </Button>
      <Button variant="ghost" onClick={onClose}>
        Keep editing
      </Button>
    </Dialog>
  );
}

/**
 * Out of CVs on download. Free plan: subscribe (the plan unlocks this CV right after paying) or buy a
 * CV pack. Paid plan: CV packs only; one credit unlocks this CV as soon as it's paid.
 */
function PackSheet({ cvId, onClose, onCheckout }: { cvId: string; onClose: () => void; onCheckout: (p: PackPurchase) => void }) {
  const { me } = useSession();
  const free = me.effectivePlan === "free";
  return (
    <Sheet title={free ? "Unlock this CV to download" : "Get a CV pack to download"} onClose={onClose}>
      <p className="mb-5 text-[13px] text-hint">
        {free
          ? "Subscribe and this CV unlocks right away, with new CVs every month. Or buy a CV pack: one credit unlocks this CV and the rest are yours for later."
          : "You've used the CVs in your plan this month. One pack credit unlocks this CV and we send the PDF to your chat. The rest are yours for later."}
      </p>
      <CvLimitOptions cvId={cvId} onClose={onClose} onCheckout={onCheckout} />
    </Sheet>
  );
}

/** Paying for the pack inside the app; one of its credits unlocks this CV and the PDF goes to the chat. */
function UnlockWaiting({ cv, payment, onDone }: { cv: CvDetailDto; payment: PackPurchase; onDone: () => void }) {
  const fresh = useCv(cv.id);
  const [paid, setPaid] = useState(false);
  if (paid) return <DownloadedDialog cv={cv} onClose={onDone} />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-8 animate-fade-up">
      <PackPay
        purchase={payment}
        onCancel={onDone}
        onPaid={() => {
          setPaid(true);
          void fresh.refetch();
        }}
      />
    </main>
  );
}

function DeleteButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="mt-6 flex justify-center">
      <button type="button" onClick={() => setConfirm(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-hint">
        <Trash2 className="size-4" />
        Delete CV
      </button>
      {confirm && <DeleteCvDialog id={id} title={title} onClose={() => setConfirm(false)} onDeleted={() => router.replace("/app/cvs")} />}
    </div>
  );
}

/* ---------- design ---------- */

function DesignSheet({ cv, onClose }: { cv: CvDetailDto; onClose: () => void }) {
  const templates = useCvTemplates();
  const update = useUpdateCv(cv.id);
  return (
    <Sheet title="Design" onClose={onClose}>
      <p className="mb-3 text-[13px] text-hint">Pick a template. Your content stays the same.</p>
      {templates.isPending ? (
        <TemplatesSkeleton />
      ) : templates.isError ? (
        <ErrorText>{templates.error.message}</ErrorText>
      ) : (
        <div className="grid grid-cols-3 gap-2.5 pb-2">
          {templates.data.map((t, i) => {
            const active = t.id === cv.templateId;
            const pending = update.isPending && update.variables?.templateId === t.id;
            return (
              <button
                key={t.id}
                type="button"
                disabled={update.isPending}
                onClick={() => {
                  haptic.select();
                  if (!active) update.mutate({ templateId: t.id });
                }}
                className="text-left"
              >
                <span className={cx("relative block aspect-[1/1.414] overflow-hidden rounded-lg border bg-white", active ? "border-ink ring-2 ring-ink" : "border-separator")}>
                  <TemplateThumb src={t.previewUrl} alt={t.name} eager={i < 9} />
                  {(active || pending) && (
                    <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-ink text-white">
                      {pending ? <Spinner size="xs" light /> : <Check className="size-3" />}
                    </span>
                  )}
                </span>
                <span className="mt-1 block truncate text-[12px] font-medium">{t.name}</span>
              </button>
            );
          })}
        </div>
      )}
      {update.error && <ErrorText>{update.error.message}</ErrorText>}
    </Sheet>
  );
}

/**
 * A template's small cached picture (GoMoxie's thumb.webp): shimmer until it loads, then fades in.
 * The first rows load straight away; the rest when scrolled near.
 */
function TemplateThumb({ src, alt, eager }: { src: string; alt: string; eager: boolean }) {
  const [state, setState] = useState<"loading" | "loaded" | "error">("loading");
  return (
    <>
      {state === "loading" && <Skeleton className="absolute inset-0 rounded-none" />}
      {state === "error" ? (
        <span className="absolute inset-0 grid place-items-center text-[10px] text-hint-light">No preview</span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- cached by GoMoxie's API, not Next's image optimizer
        <img
          // A cached image can finish before React attaches onLoad (it would stay hidden): check on mount.
          ref={(img) => {
            if (img?.complete && state === "loading") setState(img.naturalWidth > 0 ? "loaded" : "error");
          }}
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onLoad={() => setState("loaded")}
          onError={() => setState("error")}
          className={cx("absolute inset-0 size-full object-cover object-top transition-opacity duration-300", state === "loaded" ? "opacity-100" : "opacity-0")}
        />
      )}
    </>
  );
}

/** Loads the template list and warms the first thumbnails while they edit, so Design opens ready. */
function usePreloadTemplates() {
  const templates = useCvTemplates();
  useEffect(() => {
    if (!templates.data) return;
    const t = setTimeout(() => {
      for (const tpl of templates.data.slice(0, 9)) {
        const img = new Image();
        img.decoding = "async";
        img.src = tpl.previewUrl;
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [templates.data]);
}
