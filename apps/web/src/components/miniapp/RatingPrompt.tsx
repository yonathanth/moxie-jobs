"use client";

import { CheckCircle2, Star } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { FeedbackPromptDto } from "@ethio/shared";
import { Portal } from "@/components/Portal";
import { usePaywall } from "@/components/paywall";
import { Button, ModalActions } from "@/components/ui";
import { api } from "@/lib/api";
import { markPopupShown, popupShownThisOpen } from "@/lib/popups";
import { haptic } from "@/lib/telegram";
import { useSession } from "./session";

/**
 * The star rating an admin starts in Admin → Feedback: for people in its group, a centered pop-up a few
 * seconds after a main tab opens (never over the paywall or another pop-up this open): 1–5 stars, an
 * optional comment, Send or Not now. The API decides who sees it and when ("Not now" asks once more a day
 * later, then stops).
 */

const SHOW_ON = new Set(["/app", "/app/jobs", "/app/cvs", "/app/plans"]);
const DELAY_MS = 6_000;
const LABELS = ["Not good", "Could be better", "Okay", "Good", "Great"] as const;

let checkedThisOpen = false;

export function RatingPrompt() {
  const { token, me } = useSession();
  const { isOpen } = usePaywall();
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<FeedbackPromptDto | null>(null);

  useEffect(() => {
    if (checkedThisOpen || !me.onboarded || !SHOW_ON.has(pathname) || isOpen) return;
    const timer = setTimeout(() => {
      if (popupShownThisOpen() || checkedThisOpen) return;
      checkedThisOpen = true;
      api
        .feedbackPrompt(token)
        .then(({ prompt: p }) => {
          // Re-check: a pop-up may have opened while we asked.
          if (!p || popupShownThisOpen()) return;
          markPopupShown();
          setPrompt(p);
          api.feedbackShown(token, p.id).catch(() => undefined);
        })
        .catch(() => undefined);
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [token, me.onboarded, pathname, isOpen]);

  if (!prompt) return null;
  return <RatingDialog prompt={prompt} onClose={() => setPrompt(null)} />;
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

  const notNow = () => {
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
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4 animate-[fade-in_0.2s_ease-out]">
        <div role="dialog" aria-modal="true" aria-labelledby="rating-title" className="flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-3xl bg-surface text-center shadow-[0_24px_60px_-20px_rgba(15,17,21,0.45)]">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="modal-body !pt-6">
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
              <h2 id="rating-title" className="text-lg font-bold tracking-tight">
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
                <Button variant="ghost" onClick={notNow} disabled={sending}>
                  Not now
                </Button>
              </ModalActions>
            </>
          )}
          </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
