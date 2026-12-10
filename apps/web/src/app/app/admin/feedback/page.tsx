"use client";

import { ChevronRight, MessageSquareText, Star } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DEFAULT_FEEDBACK_QUESTION, FEEDBACK_AUDIENCES, PLAN_NAME, type AdminFeedbackDetail, type AdminFeedbackRound } from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useFeedbackAudience, useFeedbackRound, useFeedbackRounds, useStartFeedback, useStopFeedback } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Badge, Button, Card, Chip, ChipGroup, ErrorText, Section, Sheet, cx } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/plans";
import { haptic } from "@/lib/telegram";

/**
 * Admin → Feedback: start a star-rating round for a group (they see a 1–5 star pop-up with a comment box
 * the next time they open the Mini App), stop it, and read the answers: average, stars, every comment.
 */

const AUDIENCE_LABEL: Record<(typeof FEEDBACK_AUDIENCES)[number], string> = {
  everyone: "Everyone set up",
  free: "Free plan",
  paid: "Paid plan",
  no_cv: "Never made a CV",
};

const n = (x: number) => x.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export default function FeedbackPage() {
  const rounds = useFeedbackRounds();
  const [openId, setOpenId] = useState<string | null>(null);
  const active = rounds.data?.find((r) => r.status === "active") ?? null;

  return (
    <AdminShell title="Feedback">
      <StartRound active={active} />

      <Section title="Rating rounds">
        {rounds.isPending ? (
          <RowsSkeleton count={3} />
        ) : rounds.isError ? (
          <ErrorText>{rounds.error.message}</ErrorText>
        ) : rounds.data.length === 0 ? (
          <p className="text-[13px] text-hint">No rounds yet. Start one above.</p>
        ) : (
          <ul className="-mx-4 -my-1 divide-y divide-separator-subtle">
            {rounds.data.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-[14px] font-semibold">{r.question}</p>
                      {r.status === "active" && <Badge tone="emerald">Live</Badge>}
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-hint">
                      {AUDIENCE_LABEL[r.audience]} · {formatDate(r.createdAt)} · {n(r.answered)} of {n(r.shown)} answered
                    </p>
                  </div>
                  <Average value={r.average} />
                  <ChevronRight className="size-4 shrink-0 text-hint" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {openId && <RoundSheet id={openId} onClose={() => setOpenId(null)} />}
    </AdminShell>
  );
}

function Average({ value }: { value: number | null }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-[14px] font-semibold">
      <Star className={cx("size-4", value !== null ? "fill-accent text-accent" : "text-separator")} />
      {value !== null ? value.toFixed(1) : "—"}
    </span>
  );
}

/** Start a round: the question, who gets it, then confirm (starting stops the live one). */
function StartRound({ active }: { active: AdminFeedbackRound | null }) {
  const [question, setQuestion] = useState(DEFAULT_FEEDBACK_QUESTION);
  const [audience, setAudience] = useState<(typeof FEEDBACK_AUDIENCES)[number]>("everyone");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const count = useFeedbackAudience(audience);
  const start = useStartFeedback();
  const stop = useStopFeedback();
  const valid = question.trim().length >= 5 && question.trim().length <= 140;

  return (
    <>
      {active && (
        <Section title="Live now">
          <p className="text-[14px] font-semibold">{active.question}</p>
          <p className="mt-1 text-[13px] text-hint">
            {AUDIENCE_LABEL[active.audience]} · since {formatDateTime(active.createdAt)} · {n(active.answered)} answered, {n(active.skipped)} said not now
          </p>
          {stop.error && <ErrorText>{stop.error.message}</ErrorText>}
          <div className="mt-3">
            <Button variant="secondary" loading={stop.isPending} onClick={() => stop.mutate(active.id, { onSuccess: () => haptic.success() })}>
              Stop asking
            </Button>
          </div>
        </Section>
      )}

      <Section
        title={active ? "Start a new round" : "Ask for a rating"}
        description="People in the group see a 1 to 5 star pop-up with a comment box the next time they open the Mini App. Each person answers once; Not now asks again once, a day later. People who joined in the last day aren't asked yet."
      >
        <label className="block text-[12px] font-medium text-hint">
          Question
          <input
            value={question}
            maxLength={140}
            onChange={(e) => {
              setDone(false);
              setQuestion(e.target.value);
            }}
            className="mt-1 h-11 w-full rounded-lg border border-separator px-3 text-[15px] text-text outline-none focus:border-ink"
          />
        </label>
        <p className="mt-4 text-[12px] font-medium text-hint">Who</p>
        <div className="mt-1.5">
          <ChipGroup>
            {FEEDBACK_AUDIENCES.map((a) => (
              <Chip
                key={a}
                selected={audience === a}
                onClick={() => {
                  setDone(false);
                  setConfirm(false);
                  setAudience(a);
                }}
              >
                {AUDIENCE_LABEL[a]}
              </Chip>
            ))}
          </ChipGroup>
        </div>
        <p className="mt-2 text-[12px] text-hint">{count.data ? `${n(count.data.count)} people in this group` : "Counting…"}</p>

        {start.error && <ErrorText>{start.error.message}</ErrorText>}
        {done ? (
          <p className="mt-4 text-[13px] font-medium text-emerald-700">Started. People in the group see it the next time they open the app.</p>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            {confirm ? (
              <>
                <Button
                  variant="accent"
                  loading={start.isPending}
                  onClick={() =>
                    start.mutate(
                      { question: question.trim(), audience },
                      {
                        onSuccess: () => {
                          haptic.success();
                          setConfirm(false);
                          setDone(true);
                        },
                        onError: () => haptic.error(),
                      },
                    )
                  }
                >
                  {active ? "Yes, stop the live one and start" : "Yes, start asking"}
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)} disabled={start.isPending}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button disabled={!valid} onClick={() => setConfirm(true)}>
                Start asking
              </Button>
            )}
          </div>
        )}
      </Section>
    </>
  );
}

/** One round: the numbers, the stars, and every comment (filter by stars). */
function RoundSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const round = useFeedbackRound(id);
  const [only, setOnly] = useState<number | null>(null);

  return (
    <Sheet title="Rating results" onClose={onClose}>
      {round.isPending ? (
        <RowsSkeleton count={4} />
      ) : round.isError ? (
        <ErrorText>{round.error.message}</ErrorText>
      ) : (
        <Results r={round.data} only={only} setOnly={setOnly} />
      )}
    </Sheet>
  );
}

function Results({ r, only, setOnly }: { r: AdminFeedbackDetail; only: number | null; setOnly: (s: number | null) => void }) {
  const max = Math.max(1, ...r.stars);
  const shownList = r.responses.filter((x) => only === null || x.stars === only);
  const withText = shownList.filter((x) => x.comment);
  return (
    <div>
      <p className="text-[15px] font-semibold">{r.question}</p>
      <p className="mt-0.5 text-[12px] text-hint">
        {AUDIENCE_LABEL[r.audience]} · {formatDate(r.createdAt)}
        {r.stoppedAt ? ` to ${formatDate(r.stoppedAt)}` : " · live"}
      </p>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <Card className="p-3">
          <p className="text-[11px] font-medium text-hint">Average</p>
          <p className="mt-0.5 flex items-center gap-1 text-xl font-bold">
            <Star className="size-4 fill-accent text-accent" />
            {r.average !== null ? r.average.toFixed(1) : "—"}
          </p>
        </Card>
        <Card className="p-3">
          <p className="text-[11px] font-medium text-hint">Answered</p>
          <p className="mt-0.5 text-xl font-bold">{n(r.answered)}</p>
          <p className="text-[11px] text-hint">{pct(r.answered, r.shown)} of {n(r.shown)} who saw it</p>
        </Card>
        <Card className="p-3">
          <p className="text-[11px] font-medium text-hint">Not now</p>
          <p className="mt-0.5 text-xl font-bold">{n(r.skipped)}</p>
        </Card>
      </div>

      {/* Stars, 5 to 1: tap a row to see only those answers. */}
      <ul className="mt-4 flex flex-col gap-1.5">
        {[5, 4, 3, 2, 1].map((s) => {
          const v = r.stars[s - 1];
          const on = only === s;
          return (
            <li key={s}>
              <button type="button" onClick={() => setOnly(on ? null : s)} className={cx("flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left", on && "bg-pill")}>
                <span className="flex w-9 shrink-0 items-center gap-0.5 text-[13px] font-semibold">
                  {s}
                  <Star className="size-3.5 fill-accent text-accent" />
                </span>
                <span className="h-2 flex-1 rounded-full bg-pill">
                  <span className="block h-full rounded-full bg-ink" style={{ width: `${(v / max) * 100}%` }} />
                </span>
                <span className="w-14 shrink-0 text-right text-[12px] text-hint">
                  {n(v)} · {pct(v, r.answered)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex items-baseline justify-between">
        <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
          <MessageSquareText className="size-4 text-hint" />
          {only ? `${only}-star answers` : "What people said"}
        </h3>
        {only !== null && (
          <button type="button" className="text-[12px] font-medium text-hint underline" onClick={() => setOnly(null)}>
            Show all
          </button>
        )}
      </div>
      {shownList.length === 0 ? (
        <p className="mt-2 text-[13px] text-hint">No answers {only ? "with that many stars " : ""}yet.</p>
      ) : (
        <>
          <p className="mt-1 text-[12px] text-hint">
            {n(withText.length)} with a comment, {n(shownList.length - withText.length)} stars only
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {[...withText, ...shownList.filter((x) => !x.comment)].map((a) => (
              <li key={a.id} className="rounded-xl border border-separator-subtle px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star key={s} className={cx("size-3.5", s <= a.stars ? "fill-accent text-accent" : "text-separator")} />
                    ))}
                  </span>
                  <span className="text-[11px] text-hint">{formatDateTime(a.answeredAt)}</span>
                </div>
                {a.comment && <p className="mt-2 whitespace-pre-line break-words text-[14px]">{a.comment}</p>}
                <Link href={`/app/admin/users?user=${a.user.id}`} className="mt-2 flex items-center gap-1 text-[12px] text-hint">
                  <span className="truncate">
                    {a.user.name} · {PLAN_NAME[a.user.plan]} · joined {formatDate(a.user.joinedAt)}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
