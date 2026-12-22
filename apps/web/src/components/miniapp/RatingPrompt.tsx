"use client";

import { CheckCircle2, Star, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { FEEDBACK_OTHER, type FeedbackPromptDto } from "@ethio/shared";
import { Portal } from "@/components/Portal";
import { usePaywall } from "@/components/paywall";
import { Button, ModalActions, cx } from "@/components/ui";
import { api } from "@/lib/api";
import { markPopupShown, popupShownThisOpen } from "@/lib/popups";
import { haptic } from "@/lib/telegram";
import { useSession } from "./session";

/**
 * What an admin starts in Admin → Feedback, asked for once per app open. The API decides who sees which and when.
 * - A question with choices: as soon as the app opens, on whatever page it opened (an alert's button too), over
 *   everything else; for new people, right after setup. Pick one, Continue.
 * - A star rating: a few seconds after a main tab opens, never over the paywall or another pop-up: 1–5 stars, an
 *   optional comment, Send.
 * Each has a small close button only when the round allows it (`allowClose`); closing asks once more a day later.
 */

const SHOW_ON = new Set(["/app", "/app/jobs", "/app/cvs", "/app/plans"]);
const DELAY_MS = 6_000;
const LABELS = ["Not good", "Could be better", "Okay", "Good", "Great"] as const;

// Kept outside the component so a remount (a fresh sign-in replacing the cached session) doesn't lose it.
let askedThisOpen = false;
let current: FeedbackPromptDto | null = null;

export function RatingPrompt() {
  const { token, me } = useSession();
  const { isOpen } = usePaywall();
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<FeedbackPromptDto | null>(current);
  const [visible, setVisible] = useState(current?.kind === "choice");
  const kind = prompt?.kind;
  const id = prompt?.id;

  // New people: once they've finished setup and left the onboarding page.
  const ready = me.onboarded && !pathname.startsWith("/app/onboarding");
  useEffect(() => {
    if (askedThisOpen || !ready) return;
    askedThisOpen = true;
    api
      .feedbackPrompt(token)
      .then(({ prompt: p }) => {
        current = p;
        setPrompt(p);
        if (p?.kind !== "choice") return;
        markPopupShown();
        setVisible(true);
        api.feedbackShown(token, p.id).catch(() => undefined);
      })
      .catch(() => {
        // Try again when the session's token is refreshed.
        askedThisOpen = false;
      });
  }, [token, ready]);

  // A rating waits for a quiet moment on a main tab.
  useEffect(() => {
    if (!id || kind !== "stars" || visible || !SHOW_ON.has(pathname) || isOpen) return;
    const timer = setTimeout(() => {
      if (popupShownThisOpen()) return;
      markPopupShown();
      setVisible(true);
      api.feedbackShown(token, id).catch(() => undefined);
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [id, kind, visible, token, pathname, isOpen]);

  if (!prompt || !visible) return null;
  const close = () => {
    current = null;
    setPrompt(null);
    setVisible(false);
  };
  return prompt.kind === "choice" ? <ChoiceDialog prompt={prompt} onClose={close} /> : <RatingDialog prompt={prompt} onClose={close} />;
}

/** The centered pop-up both kinds share, with a small close button at the top right when `onSkip` is given. */
function PopupFrame({ onSkip, children }: { onSkip?: () => void; children: ReactNode }) {
  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4 animate-[fade-in_0.2s_ease-out]">
        <div role="dialog" aria-modal="true" aria-labelledby="rating-title" className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-3xl bg-surface text-center shadow-[0_24px_60px_-20px_rgba(15,17,21,0.45)]">
          {onSkip && (
            <button type="button" onClick={onSkip} aria-label="Close" className="absolute right-3 top-3 z-20 grid size-7 place-items-center rounded-full text-hint-light hover:bg-pill hover:text-hint">
              <X className="size-4" />
            </button>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="modal-body !pt-6">{children}</div>
          </div>
        </div>
      </div>
    </Portal>
  );
}

/** A question with the admin's choices: pick one (Other takes a few optional words), Continue. */
function ChoiceDialog({ prompt, onClose }: { prompt: FeedbackPromptDto; onClose: () => void }) {
  const { token } = useSession();
  const [choice, setChoice] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!choice) return;
    setSending(true);
    const comment = choice === FEEDBACK_OTHER ? other.trim() : "";
    // A failed send never locks anyone out: they're asked again on the next open.
    await api.feedbackAnswer(token, prompt.id, { choice, ...(comment ? { comment } : {}) }).catch(() => undefined);
    haptic.success();
    onClose();
  };

  return (
    <PopupFrame
      onSkip={
        prompt.allowClose && !sending
          ? () => {
              api.feedbackSkip(token, prompt.id).catch(() => undefined);
              onClose();
            }
          : undefined
      }
    >
      <h2 id="rating-title" className="px-6 text-lg font-bold leading-snug tracking-tight">
        {prompt.question}
      </h2>
      <p className="mt-1 text-[14px] text-hint">Pick one to continue.</p>
      <div role="radiogroup" aria-labelledby="rating-title" className="mt-4 flex flex-col gap-2">
        {prompt.options.map((o) => {
          const on = choice === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                haptic.select();
                setChoice(o.id);
              }}
              className={cx("flex min-h-12 w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[15px] font-medium transition-colors", on ? "border-ink bg-neutral-50" : "border-separator bg-surface")}
            >
              <span className={cx("grid size-5 shrink-0 place-items-center rounded-full border", on ? "border-ink" : "border-neutral-300")}>{on && <span className="size-2.5 rounded-full bg-ink" />}</span>
              <span className="min-w-0 break-words">{o.label}</span>
            </button>
          );
        })}
      </div>
      {choice === FEEDBACK_OTHER && (
        <input
          value={other}
          maxLength={200}
          onChange={(e) => setOther(e.target.value)}
          placeholder="Tell us more (optional)"
          aria-label="Tell us more"
          className="mt-2 h-11 w-full rounded-xl border border-separator bg-surface px-3.5 text-left text-[15px] outline-none focus:border-ink"
        />
      )}
      <ModalActions>
        <Button variant="accent" disabled={!choice} loading={sending} onClick={() => void send()}>
          Continue
        </Button>
      </ModalActions>
    </PopupFrame>
  );
}

function RatingDialog({ prompt, onClose }: { prompt: FeedbackPromptDto; onClose: () => void }) {
  const { token } = useSession();
  const [stars, setStars] = useState<1 | 2 | 3 | 4 | 5 | null>(null);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [thanked, setThanked] = useState(false);

  useEffect(() => {
    if (!thanked) return;
    const t = setTimeout(onClose, 1800);
    return () => clearTimeout(t);
  }, [thanked, onClose]);

  const skip = () => {
    api.feedbackSkip(token, prompt.id).catch(() => undefined);
    onClose();
  };

  const send = async () => {
    if (!stars) return;
    setSending(true);
    try {
      await api.feedbackAnswer(token, prompt.id, { stars, ...(comment.trim() ? { comment: comment.trim() } : {}) });
    } catch {
      // A failed send never gets in their way.
    } finally {
      setSending(false);
    }
    haptic.success();
    setThanked(true);
  };

  return (
    <PopupFrame onSkip={prompt.allowClose && !sending && !thanked ? skip : undefined}>
      {thanked ? (
        <div className="flex flex-col items-center py-3">
          <CheckCircle2 className="size-10 text-emerald-600" />
          <p id="rating-title" className="mt-3 text-lg font-bold tracking-tight">
            Thank you
          </p>
          <p className="mt-1 text-[14px] text-hint">It helps us make Gursha Jobs better for you.</p>
        </div>
      ) : (
        <>
          <h2 id="rating-title" className="px-6 text-lg font-bold tracking-tight">
            {prompt.question}
          </h2>
          <p className="mt-1 text-[14px] text-hint">Tap a star. It takes a few seconds.</p>

          <div role="radiogroup" aria-label="Rating" className="mt-5 flex items-center justify-center gap-1.5">
            {([1, 2, 3, 4, 5] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={stars === v}
                aria-label={`${v} of 5: ${LABELS[v - 1]}`}
                onClick={() => {
                  haptic.select();
                  setStars(v);
                }}
                className="rounded-lg p-1"
              >
                <Star className={stars !== null && v <= stars ? "size-9 fill-accent text-accent" : "size-9 text-separator"} strokeWidth={1.75} />
              </button>
            ))}
          </div>
          <p className="mt-1 h-5 text-[13px] font-medium text-hint" aria-live="polite">
            {stars ? LABELS[stars - 1] : ""}
          </p>

          {stars !== null && (
            <textarea
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={stars >= 4 ? "What do you like most? (optional)" : "What would make it better? (optional)"}
              aria-label="Tell us more"
              className="mt-3 w-full resize-none rounded-xl border border-separator bg-surface px-3.5 py-3 text-left text-[15px] outline-none focus:border-ink"
            />
          )}

          <ModalActions className="!gap-2">
            <Button variant="accent" disabled={!stars} loading={sending} onClick={() => void send()}>
              Send
            </Button>
          </ModalActions>
        </>
      )}
    </PopupFrame>
  );
}
