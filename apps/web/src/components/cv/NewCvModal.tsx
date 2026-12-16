"use client";

import { ArrowRight, Check, CheckCircle2, ChevronRight, Compass, FileText, PenLine, Target, Upload, Wand2, X, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CvGenerateRequest, CvQuotaDto, CvSummaryDto } from "@ethio/shared";
import { ContactForm } from "./ContactForm";
import { MIN_SOURCE_CHARS, MinLengthHint, PackPay, PackPrompt, Working, useWorkingHold, type PackPurchase } from "./flow";
import { useGenerateCv, useImportCv } from "./hooks";
import { useBackButton, usePayment } from "../miniapp/hooks";
import { useSession } from "../miniapp/session";
import { MoxieLoader } from "../moxie";
import { Portal } from "../Portal";
import { Button, ErrorText, IconTile, ModalActions, cx, type IconTone } from "../ui";
import { ApiError } from "@/lib/api";
import { haptic } from "@/lib/telegram";

/**
 * New CV, as on gomoxie.app: a centered modal over the CV tab, one short step
 * at a time (each slides in), Moxie over the whole screen while the AI works,
 * then straight to the new CV.
 *
 *   Create:  [your details] → tell us about yourself → tailor to a job? → Moxie writes it
 *   Improve: [your details] → upload a file, or pick one of my CVs → what should we improve? → tailor to a job? → Moxie improves it
 *
 * "Your details" only shows the first time (they're printed on every CV).
 * "What should we improve?" (Improve only): anything in their own words, or Skip. The AI does
 * whatever they ask, even changing their email or adding a link (sent as `focus`, the engine's requests).
 * "Tailor to a job?" (as on gomoxie.app): Skip, or paste a job post. Tailoring
 * happens in the same AI call, so it's still one new CV (no tailoring credit).
 */

type Step = "details" | "write" | "source" | "paste" | "pick" | "focus" | "job-ask" | "job-paste" | "mismatch" | "paying";
type Mismatch = { reason: string; missing: string[] };

/** Taps that fill "What should we improve?" (they can keep typing after). */
const FOCUS_IDEAS = [
  "Make it stronger and more professional",
  "Fix my English and grammar",
  "Add more detail to what I did in each job",
  "Aim it at a more senior role",
  "Change my email to ",
];

const PROMPT = `For example:
• Your current or last job: title, company, years, what you did and achieved
• Earlier jobs
• Education: degree, field, university, year
• Skills, software and languages
• Certificates or training`;

export function NewCvModal({
  flow,
  quota,
  cvs,
  onClose,
}: {
  /** tailor: one of their CVs → paste a job post → a tailored copy (needs at least one CV). */
  flow: "create" | "improve" | "tailor";
  quota: CvQuotaDto;
  /** Their saved CVs, newest first ("Improve" and "Tailor" start from one). */
  cvs: CvSummaryDto[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { me } = useSession();
  const generate = useGenerateCv();
  const importCv = useImportCv();
  const fileInput = useRef<HTMLInputElement>(null);
  const isTailor = flow === "tailor";
  // Tailor: pick one of my CVs, or (no CV yet / "make a new one") write or upload one, made and tailored in one go.
  const firstStep: Step = flow === "create" ? "write" : isTailor && cvs.length ? "pick" : "source";
  // Tailoring a saved CV reuses its details; making a new CV asks for them first (once).
  const needsDetails = !me.cvContact && (!isTailor || cvs.length === 0);
  const [step, setStep] = useState<Step>(needsDetails ? "details" : firstStep);
  const [afterDetails, setAfterDetails] = useState<Step>(firstStep);
  const [withDetails] = useState(needsDetails && !isTailor);
  const [text, setText] = useState("");
  const [focus, setFocus] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(cvs[0]?.id ?? null);
  const [blocked, setBlocked] = useState<{ req: CvGenerateRequest; message: string } | null>(null);
  const [payment, setPayment] = useState<PackPurchase | null>(null);
  /** The CV request, waiting on "Tailor to a job?", and the step before it. */
  const [pending, setPending] = useState<{ req: CvGenerateRequest; back: Step } | null>(null);
  /** Improve: the CV request waiting on "What should we improve?", and the step before it. */
  const [improving, setImproving] = useState<{ req: CvGenerateRequest; back: Step } | null>(null);
  const focusBox = useRef<HTMLTextAreaElement>(null);
  const [jobText, setJobText] = useState("");
  const [mismatch, setMismatch] = useState<Mismatch | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const hold = useWorkingHold();
  const busy = generate.isPending || importCv.isPending || hold.active;
  useBackButton(busy ? null : onClose);

  const run = async (req: CvGenerateRequest) => {
    setTailoring(Boolean(req.jobText));
    hold.start();
    try {
      const res = await generate.mutateAsync(req);
      if (res.status !== "mismatch") {
        haptic.success();
        const id = res.cv.id + (res.cv.gaps.length ? "?gaps=1" : "");
        await hold.finish(() => router.push(`/app/cvs/${id}`));
      } else {
        // The job is in another field: nothing was made or charged.
        hold.stop();
        haptic.error();
        setMismatch({ reason: res.reason, missing: res.missing });
        setStep("mismatch");
      }
    } catch (err) {
      hold.stop();
      haptic.error();
      // 402: nothing left on the plan or in credits. Offer packs; the request waits.
      if (err instanceof ApiError && err.status === 402) setBlocked({ req, message: err.message });
    }
  };

  /** Asks "Tailor to a job?" before the request runs. */
  const askJob = (req: CvGenerateRequest, back: Step) => {
    setPending({ req, back });
    setStep("job-ask");
  };

  /** Skip: the CV as it is. With a job post: written and tailored in the same call. */
  const finish = (withJob: boolean) => {
    if (!pending) return;
    const job = jobText.trim();
    void run(withJob && job ? { ...pending.req, jobText: job } : pending.req);
  };

  /** Improve: ask what to improve first, then "Tailor to a job?". */
  const askFocus = (req: CvGenerateRequest, back: Step) => {
    setImproving({ req, back });
    setStep("focus");
  };

  /** Leaves "What should we improve?" with what they wrote (or nothing, on Skip). */
  const afterFocus = (withFocus: boolean) => {
    if (!improving) return;
    const f = focus.trim();
    haptic.select();
    askJob({ ...improving.req, focus: withFocus && f ? f : undefined }, "focus");
  };

  /** A new CV from their words (create) or their CV's text (improve). Tailor: straight on to the job post. */
  const submit = (sourceText: string, back: Step, as: "create" | "improve" = flow === "improve" ? "improve" : "create") => {
    const c = me.cvContact;
    if (!c) return;
    const req: CvGenerateRequest = {
      flow: as,
      sourceText,
      name: c.name,
      email: c.email ?? undefined,
      phone: c.phone ?? undefined,
      location: c.location ?? undefined,
    };
    if (!isTailor) return as === "improve" ? askFocus(req, back) : askJob(req, back);
    setPending({ req, back });
    setStep("job-paste");
  };

  /** Tailor → "Make a new CV for this job": their details first if we don't have them. */
  const goNew = () => {
    haptic.select();
    if (me.cvContact) return setStep("source");
    setAfterDetails("source");
    setStep("details");
  };

  /** Improve one of their saved CVs: the API reads it (and keeps its design). Tailor: on to the job post. */
  const improveSaved = (baseCvId: string) => {
    if (isTailor) {
      setPending({ req: { flow: "tailor", baseCvId }, back: "pick" });
      return setStep("job-paste");
    }
    const c = me.cvContact;
    if (!c) return;
    askFocus({ flow: "improve", baseCvId, name: c.name, email: c.email ?? undefined }, "pick");
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    importCv.mutate(file, {
      onSuccess: (r) => {
        if (r.text.trim().length >= MIN_SOURCE_CHARS) submit(r.text, "source", "improve");
        else {
          // Too little came out (e.g. a blurry photo): let them paste it.
          haptic.error();
          setText(r.text);
          setStep("paste");
        }
      },
      onError: () => haptic.error(),
    });
  };

  const error =
    generate.error instanceof ApiError ? (generate.error.status === 402 ? null : generate.error.message) : generate.error ? "Something went wrong. Please try again." : null;
  const stepNo = withDetails && (step === "details" || step === firstStep) ? (step === "details" ? 1 : 2) : null;

  // While the AI works Moxie takes the whole screen; the modal stays mounted (and keeps what they typed).
  const loader = importCv.isPending ? (
    <MoxieLoader
      animation="read"
      crowned={me.plan !== "free"}
      messages={[fileName ? `Reading ${fileName}…` : "Reading your CV…", "Finding your jobs and dates…", "Picking out your skills…"]}
    />
  ) : generate.isPending || hold.active ? (
    <Working phase={tailoring ? "tailor" : "base"} flow={flow} done={hold.done} />
  ) : null;

  return (
    <>
      <FlowModal stepKey={step} onClose={busy ? undefined : onClose} hidden={!!loader}>
        {stepNo && <p className="mb-1.5 text-center text-[12px] font-semibold text-accent-strong">Step {stepNo} of 2</p>}

        {step === "details" && (
          <>
            <StepTitle title="Your details" body="Printed at the top of your CV." />
            <ContactForm
              submitLabel="Continue"
              onSaved={() => {
                haptic.success();
                setStep(afterDetails);
              }}
            />
          </>
        )}

        {step === "write" && (
          <>
            <StepTitle title="Tell us about yourself" body="Your jobs, education and skills. The more you tell us, the better your CV." />
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              placeholder={PROMPT}
              className="w-full resize-none rounded-2xl border border-separator bg-surface p-3.5 text-[15px] leading-relaxed outline-none placeholder:text-hint-light focus:border-ink"
            />
            <MinLengthHint length={text.trim().length} what={"write a few sentences about your work"} />
            <Footer error={error} quota={quota} flow={flow}>
              {isTailor ? (
                <div className="flex gap-2">
                  <Button variant="secondary" className="w-1/3" onClick={() => setStep("source")}>
                    Back
                  </Button>
                  <Button variant="accent" className="flex-1" disabled={text.trim().length < MIN_SOURCE_CHARS || busy} onClick={() => submit(text, "write", "create")}>
                    Continue
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              ) : (
                <Button variant="accent" disabled={text.trim().length < MIN_SOURCE_CHARS || busy} onClick={() => submit(text, "write")}>
                  Continue
                  <ArrowRight className="size-4" />
                </Button>
              )}
            </Footer>
          </>
        )}

        {step === "source" && (
          <>
            <StepTitle
              title={isTailor ? "First, your CV" : "Add your current CV"}
              body={isTailor ? "We make it and tailor it to the job, all as one CV." : "We'll rewrite it to stand out."}
            />
            <input
              ref={fileInput}
              type="file"
              accept=".pdf,.docx,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="flex flex-col gap-3">
              {isTailor && (
                <OptionCard
                  icon={PenLine}
                  tone="accent"
                  title="Write it"
                  body="Tell us about your work in plain words"
                  onClick={() => {
                    haptic.select();
                    setStep("write");
                  }}
                />
              )}
              <OptionCard
                icon={Upload}
                tone="sky"
                title={isTailor ? "Upload my CV" : "Upload a file"}
                body="PDF, Word or a photo"
                onClick={() => {
                  haptic.select();
                  fileInput.current?.click();
                }}
              />
              {!isTailor && cvs.length > 0 && (
                <OptionCard
                  icon={FileText}
                  tone="violet"
                  title="Choose one of my CVs"
                  body={cvs.length === 1 ? cvs[0]!.title : `${cvs.length} saved here`}
                  onClick={() => {
                    haptic.select();
                    setStep("pick");
                  }}
                />
              )}
            </div>
            {importCv.error && (
              <div className="mt-3">
                <ErrorText>{importCv.error.message}</ErrorText>
              </div>
            )}
            <Footer error={error} quota={quota} flow={flow} />
            {isTailor && cvs.length > 0 && (
              <button type="button" onClick={() => setStep("pick")} className="mt-4 w-full text-center text-[13px] font-semibold text-hint">
                Back to my CVs
              </button>
            )}
          </>
        )}

        {step === "pick" && (
          <>
            <StepTitle
              title={isTailor ? "Tailor a CV to a job" : "Choose a CV"}
              body={isTailor ? "Which CV should we use? We make a tailored copy; the original stays as it is." : "We'll make a stronger copy. The original stays as it is."}
            />
            <div className="flex flex-col gap-2">
              {cvs.map((cv) => (
                <button
                  key={cv.id}
                  type="button"
                  onClick={() => setPicked(cv.id)}
                  aria-pressed={picked === cv.id}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-2xl border bg-surface p-3.5 text-left transition-colors",
                    picked === cv.id ? "border-ink ring-1 ring-ink" : "border-separator",
                  )}
                >
                  <IconTile tone={cv.kind === "tailored" ? "violet" : "emerald"} size="sm">
                    <FileText />
                  </IconTile>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">{cv.title}</span>
                    <span className="block truncate text-[12px] text-hint">{cv.kind === "tailored" ? `Tailored${cv.jobTitle ? ` for ${cv.jobTitle}` : ""}` : "Base CV"}</span>
                  </span>
                  {picked === cv.id && <Check className="size-4 shrink-0 text-ink" />}
                </button>
              ))}
            </div>
            {isTailor && (
              <button type="button" onClick={goNew} className="mt-3 w-full text-center text-[13px] font-semibold text-accent-strong">
                Make a new CV for this job instead
              </button>
            )}
            <Footer error={error} quota={quota} flow={flow}>
              {isTailor ? (
                <>
                  <Button variant="accent" disabled={!picked || busy} onClick={() => picked && improveSaved(picked)}>
                    Continue
                    <ArrowRight className="size-4" />
                  </Button>
                  {quota.freeTailoringAvailable && <p className="text-center text-[12px] text-hint">Your first tailored CV is free.</p>}
                </>
              ) : (
                <div className="flex gap-2">
                  <Button variant="secondary" className="w-1/3" onClick={() => setStep("source")}>
                    Back
                  </Button>
                  <Button variant="accent" className="flex-1" disabled={!picked || busy} onClick={() => picked && improveSaved(picked)}>
                    Continue
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              )}
            </Footer>
          </>
        )}

        {step === "paste" && (
          <>
            <StepTitle title="Paste your CV" body="All of it. The formatting doesn't matter." />
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              placeholder="Paste your CV's text here."
              className="w-full resize-none rounded-2xl border border-separator bg-surface p-3.5 text-[15px] leading-relaxed outline-none placeholder:text-hint-light focus:border-ink"
            />
            <MinLengthHint length={text.trim().length} what={"paste your whole CV"} />
            <Footer error={error} quota={quota} flow={flow}>
              <div className="flex gap-2">
                <Button variant="secondary" className="w-1/3" onClick={() => setStep("source")}>
                  Back
                </Button>
                <Button variant="accent" className="flex-1" disabled={text.trim().length < MIN_SOURCE_CHARS || busy} onClick={() => submit(text, "paste", "improve")}>
                  Continue
                  <ArrowRight className="size-4" />
                </Button>
              </div>
            </Footer>
          </>
        )}

        {step === "focus" && improving && (
          <>
            <div className="flex justify-center">
              <IconTile tone="accent">
                <Wand2 className="size-5" />
              </IconTile>
            </div>
            <div className="mt-3">
              <StepTitle
                title="What should we improve?"
                body="Tell us anything, in your own words: the job you want next, what to highlight, what to fix or change. The AI does it all."
              />
            </div>
            <textarea
              ref={focusBox}
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              rows={5}
              maxLength={1500}
              placeholder={"For example:\nI want a bank teller job, show my customer service\nMy English is weak, make it sound professional\nUse my new email abebe@gmail.com"}
              className="w-full resize-none rounded-2xl border border-separator bg-surface p-3.5 text-[15px] leading-relaxed outline-none placeholder:text-hint-light focus:border-ink"
            />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {FOCUS_IDEAS.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => {
                    haptic.select();
                    setFocus((f) => (f.trim() ? `${f.trimEnd()}\n${idea}` : idea));
                    focusBox.current?.focus();
                  }}
                  className="rounded-full border border-separator bg-surface px-3 py-1.5 text-left text-[13px] font-medium text-neutral-700 active:bg-neutral-50"
                >
                  {idea.trim()}
                </button>
              ))}
            </div>
            <ModalActions>
              {error && <ErrorText>{error}</ErrorText>}
              <Button variant="accent" disabled={focus.trim().length < 3 || busy} onClick={() => afterFocus(true)}>
                Continue
                <ArrowRight className="size-4" />
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => afterFocus(false)}>
                Skip, just make it better
              </Button>
              <button type="button" disabled={busy} onClick={() => setStep(improving.back)} className="py-1 text-center text-[13px] font-semibold text-hint">
                Back
              </button>
            </ModalActions>
          </>
        )}

        {step === "job-ask" && pending && (
          <>
            <div className="flex justify-center">
              <IconTile tone="accent">
                <Target className="size-5" />
              </IconTile>
            </div>
            <div className="mt-3">
              <StepTitle
                title="Tailor this CV to a job?"
                body="A CV made for the job matches much more of what employers look for. It's still one CV, nothing extra."
              />
            </div>
            <ModalActions>
              {error && <ErrorText>{error}</ErrorText>}
              <Button
                variant="accent"
                disabled={busy}
                onClick={() => {
                  haptic.select();
                  setStep("job-paste");
                }}
              >
                Paste a job description
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => finish(false)}>
                Skip
              </Button>
              <button type="button" disabled={busy} onClick={() => setStep(pending.back)} className="py-1 text-center text-[13px] font-semibold text-hint">
                Back
              </button>
            </ModalActions>
          </>
        )}

        {step === "job-paste" && pending && (
          <>
            <StepTitle title="Paste the job description" body="The whole post works best. A job title works too." />
            <textarea
              value={jobText}
              onChange={(e) => setJobText(e.target.value)}
              rows={8}
              placeholder="Paste the job post, or a job title like Senior Accountant"
              className="w-full resize-none rounded-2xl border border-separator bg-surface p-3.5 text-[15px] leading-relaxed outline-none placeholder:text-hint-light focus:border-ink"
            />
            <Footer error={error} quota={quota} flow={flow}>
              <div className="flex gap-2">
                <Button variant="secondary" className="w-1/3" onClick={() => setStep(isTailor ? pending.back : "job-ask")}>
                  Back
                </Button>
                <Button variant="accent" className="flex-1" disabled={jobText.trim().length < 3 || busy} onClick={() => finish(true)}>
                  Tailor my CV
                  <ArrowRight className="size-4" />
                </Button>
              </div>
            </Footer>
          </>
        )}

        {step === "mismatch" && mismatch && (
          <>
            <div className="flex justify-center">
              <IconTile tone="neutral">
                <Compass className="size-5" />
              </IconTile>
            </div>
            <div className="mt-3">
              <StepTitle title="This job needs a different background" body={mismatch.reason} />
            </div>
            {mismatch.missing.length > 0 && (
              <>
                <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-hint-light">The job asks for</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {mismatch.missing.slice(0, 8).map((x) => (
                    <span key={x} className="rounded-full border border-separator bg-pill/60 px-2.5 py-1 text-[12px] font-medium">
                      {x}
                    </span>
                  ))}
                </div>
              </>
            )}
            <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-emerald-soft px-3.5 py-3 text-[13px] text-emerald-900">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald" />
              <span>Nothing was charged.</span>
            </div>
            <div className="mt-4 flex flex-col gap-2.5">
              <OptionCard
                icon={Target}
                tone="sky"
                title="Try a different job"
                onClick={() => {
                  setJobText("");
                  setStep("job-paste");
                }}
              />
              {pending?.req.flow === "tailor" ? (
                cvs.length > 1 && <OptionCard icon={FileText} tone="violet" title="Try another of my CVs" onClick={() => setStep("pick")} />
              ) : (
                <OptionCard
                  icon={FileText}
                  tone="emerald"
                  title={pending?.req.flow === "improve" ? "Improve my CV without a job" : "Make my CV without a job"}
                  onClick={() => finish(false)}
                />
              )}
            </div>
          </>
        )}

        {step === "paying" && payment && blocked && (
          <PayingStep
            payment={payment}
            onPaid={() => {
              const retry = blocked.req;
              setPayment(null);
              setBlocked(null);
              setStep(retry.jobText ? "job-paste" : "job-ask");
              void run(retry);
            }}
            onCancel={() => {
              setPayment(null);
              setStep(blocked.req.jobText ? "job-paste" : "job-ask");
            }}
          />
        )}
      </FlowModal>

      {loader}

      {blocked && !payment && (
        <PackPrompt
          message={blocked.message}
          onClose={() => setBlocked(null)}
          onCheckout={(p) => {
            setPayment(p);
            setStep("paying");
          }}
        />
      )}
    </>
  );
}

/** The modal frame: centered card, close button, each step sliding in. */
export function FlowModal({ stepKey, onClose, hidden, children }: { stepKey: string; onClose?: () => void; hidden?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <Portal>
      <div
        className={cx("fixed inset-0 z-40 flex items-center justify-center p-4 transition-opacity", hidden && "pointer-events-none opacity-0")}
        role="dialog"
        aria-modal="true"
      >
        <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/45 backdrop-blur-[2px] animate-[fade-in_0.2s_ease-out]" />
        <div className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-separator bg-surface shadow-[0_24px_64px_-24px_rgba(15,17,21,0.45)] animate-[modal-in_0.22s_ease-out]">
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-full bg-pill text-hint">
              <X className="size-4" />
            </button>
          )}
          {/* Only the step's content scrolls; its ModalActions stay pinned at the bottom. */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div key={stepKey} className="modal-body animate-[step-in_0.28s_ease-out]">
              {children}
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}

export function StepTitle({ title, body }: { title: string; body?: string }) {
  return (
    <div className="mb-5 px-6 text-center">
      <h2 className="text-[22px] font-bold leading-tight tracking-tight">{title}</h2>
      {body && <p className="mt-1.5 text-[14px] leading-snug text-hint">{body}</p>}
    </div>
  );
}

function Footer({ error, quota, flow, children }: { error: string | null; quota: CvQuotaDto; flow: "create" | "improve" | "tailor"; children?: React.ReactNode }) {
  if (!children) return error ? <div className="mt-5"><ErrorText>{error}</ErrorText></div> : null;
  return (
    <ModalActions>
      {error && <ErrorText>{error}</ErrorText>}
      {children}
    </ModalActions>
  );
}

/** A step option, as on gomoxie.app: icon tile, title and line, chevron. */
export function OptionCard({ icon: Icon, tone, title, body, onClick }: { icon: LucideIcon; tone: IconTone; title: string; body?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3.5 rounded-2xl border border-separator bg-surface p-4 text-left shadow-[0_10px_28px_-18px_rgba(15,17,21,0.35)] transition-transform active:scale-[0.99]"
    >
      <IconTile tone={tone}>
        <Icon className="size-5" />
      </IconTile>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        {body && <span className="mt-0.5 block text-[13px] leading-snug text-hint">{body}</span>}
      </span>
      <ChevronRight className="size-5 shrink-0 text-hint-light" />
    </button>
  );
}

/** Paying for a CV pack inside the modal; on payment the CV is made straight away. */
export function PayingStep({ payment, onPaid, onCancel }: { payment: PackPurchase; onPaid: () => void; onCancel: () => void }) {
  return <PackPay purchase={payment} onPaid={onPaid} onCancel={onCancel} />;
}
