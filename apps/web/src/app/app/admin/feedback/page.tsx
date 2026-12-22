"use client";

import { ChevronRight, ListChecks, MessageSquareText, Plus, Star, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  DEFAULT_CHOICE_OPTIONS,
  DEFAULT_CHOICE_QUESTION,
  DEFAULT_FEEDBACK_QUESTION,
  FEEDBACK_AUDIENCES,
  FEEDBACK_OPTIONS_MAX,
  FEEDBACK_OPTIONS_MIN,
  FEEDBACK_OPTION_CHARS,
  PLAN_NAME,
  type AdminFeedbackDetail,
  type AdminFeedbackRound,
  type FeedbackKind,
} from "@ethio/shared";
import { AdminShell } from "@/components/admin/AdminShell";
import { useFeedbackAudience, useFeedbackRound, useFeedbackRounds, useStartFeedback, useStopFeedback, useUpdateFeedback } from "@/components/admin/hooks";
import { RowsSkeleton } from "@/components/skeletons";
import { Badge, Button, Card, Chip, ChipGroup, ErrorText, Section, Sheet, Toggle, cx } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/plans";
import { haptic } from "@/lib/telegram";

/**
 * Admin → Feedback: ask a group something the next time they open the Mini App, either a question with your own
 * choices or a 1–5 star rating with a comment box. Change or stop a live one, and read the answers: a bar per
 * choice (or the average and stars), and who said what.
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
  const active = rounds.data?.filter((r) => r.status === "active") ?? [];

  return (
    <AdminShell title="Feedback">
      <StartRound active={active} />

      <Section title="All rounds">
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
                  {r.kind === "choice" ? <ListChecks className="size-4 shrink-0 text-hint" /> : <Average value={r.average} />}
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

/** A live round: its numbers, the close button switch, one more choice, stop. */
function LiveRound({ round }: { round: AdminFeedbackRound }) {
  const update = useUpdateFeedback();
  const stop = useStopFeedback();
  const [label, setLabel] = useState("");
  const busy = update.isPending;
  const error = update.error ?? stop.error;

  return (
    <Section title={round.kind === "choice" ? "Live question" : "Live rating"}>
      <p className="text-[14px] font-semibold">{round.question}</p>
      <p className="mt-1 text-[13px] text-hint">
        {AUDIENCE_LABEL[round.audience]} · since {formatDateTime(round.createdAt)} · {n(round.answered)} of {n(round.shown)} answered, {n(round.skipped)} closed it
      </p>
      {round.kind === "choice" && (
        <>
          <p className="mt-3 text-[13px]">{[...round.options.map((o) => o.label), ...(round.allowOther ? ["Other"] : [])].join(" · ")}</p>
          {round.options.length < FEEDBACK_OPTIONS_MAX && (
            <div className="mt-2 flex gap-2">
              <input
                value={label}
                maxLength={FEEDBACK_OPTION_CHARS}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Add another choice"
                aria-label="Add another choice"
                className="h-11 min-w-0 flex-1 rounded-lg border border-separator px-3 text-[15px] outline-none focus:border-ink"
              />
              <Button variant="secondary" className="h-11 w-auto px-4" disabled={!label.trim() || busy} onClick={() => update.mutate({ id: round.id, addOption: label.trim() }, { onSuccess: () => setLabel("") })}>
                Add
              </Button>
            </div>
          )}
        </>
      )}
      <div className="mt-4">
        <Toggle checked={round.allowClose} onChange={(allowClose) => !busy && update.mutate({ id: round.id, allowClose })} label="Close button" description={CLOSE_HELP} />
      </div>
      {error && <ErrorText>{error.message}</ErrorText>}
      <div className="mt-4">
        <Button variant="secondary" loading={stop.isPending} onClick={() => stop.mutate(round.id, { onSuccess: () => haptic.success() })}>
          Stop asking
        </Button>
      </div>
    </Section>
  );
}

const CLOSE_HELP = "On: a small X at the top right. Off: they have to answer to continue.";

/** Start a round: the kind, the question (and its choices), who gets it, then confirm (starting stops the live one of that kind). */
function StartRound({ active }: { active: AdminFeedbackRound[] }) {
  const [kind, setKind] = useState<FeedbackKind>("choice");
  const [question, setQuestion] = useState(DEFAULT_CHOICE_QUESTION);
  const [options, setOptions] = useState<string[]>(DEFAULT_CHOICE_OPTIONS);
  const [allowOther, setAllowOther] = useState(true);
  const [allowClose, setAllowClose] = useState(false);
  const [audience, setAudience] = useState<(typeof FEEDBACK_AUDIENCES)[number]>("everyone");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const count = useFeedbackAudience(kind, audience);
  const start = useStartFeedback();
  const labels = options.map((o) => o.trim()).filter(Boolean);
  const repeated = new Set(labels.map((l) => l.toLowerCase())).size !== labels.length;
  const valid = question.trim().length >= 5 && question.trim().length <= 140 && (kind === "stars" || (labels.length >= FEEDBACK_OPTIONS_MIN && !repeated));
  const replaces = active.some((r) => r.kind === kind);
  /** Any change to the form takes back the "Started" note and the confirm step. */
  const edited = () => {
    setDone(false);
    setConfirm(false);
  };
  const pickKind = (k: FeedbackKind) => {
    if (k === kind) return;
    edited();
    setKind(k);
    setQuestion(k === "choice" ? DEFAULT_CHOICE_QUESTION : DEFAULT_FEEDBACK_QUESTION);
    setAllowClose(k === "stars");
  };

  return (
    <>
      {active.map((r) => (
        <LiveRound key={r.id} round={r} />
      ))}

      <Section
        title="Ask something new"
        description={
          kind === "choice"
            ? "People in the group see your question as soon as they open the Mini App, whichever button they opened it from. They pick one choice, once. New people see it right after they set up."
            : "People in the group see a 1 to 5 star pop-up with a comment box a few seconds after they open the Mini App, never within a day of a question. Each person answers once. People who joined in the last day aren't asked yet."
        }
      >
        <ChipGroup>
          <Chip selected={kind === "choice"} onClick={() => pickKind("choice")}>
            Question with choices
          </Chip>
          <Chip selected={kind === "stars"} onClick={() => pickKind("stars")}>
            Star rating
          </Chip>
        </ChipGroup>
        <label className="mt-4 block text-[12px] font-medium text-hint">
          Question
          <input
            value={question}
            maxLength={140}
            onChange={(e) => {
              edited();
              setQuestion(e.target.value);
            }}
            className="mt-1 h-11 w-full rounded-lg border border-separator px-3 text-[15px] text-text outline-none focus:border-ink"
          />
        </label>
        {kind === "choice" && (
          <div className="mt-4">
            <p className="text-[12px] font-medium text-hint">Choices</p>
            <ul className="mt-1.5 flex flex-col gap-2">
              {options.map((o, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input
                    value={o}
                    maxLength={FEEDBACK_OPTION_CHARS}
                    onChange={(e) => {
                      edited();
                      setOptions(options.map((x, j) => (j === i ? e.target.value : x)));
                    }}
                    placeholder={`Choice ${i + 1}`}
                    aria-label={`Choice ${i + 1}`}
                    className="h-11 min-w-0 flex-1 rounded-lg border border-separator px-3 text-[15px] outline-none focus:border-ink"
                  />
                  <button
                    type="button"
                    aria-label={`Remove choice ${i + 1}`}
                    disabled={options.length <= FEEDBACK_OPTIONS_MIN}
                    onClick={() => {
                      edited();
                      setOptions(options.filter((_, j) => j !== i));
                    }}
                    className="grid size-9 shrink-0 place-items-center rounded-lg text-hint disabled:opacity-30"
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            {options.length < FEEDBACK_OPTIONS_MAX && (
              <button
                type="button"
                onClick={() => {
                  edited();
                  setOptions([...options, ""]);
                }}
                className="mt-2 inline-flex h-9 items-center gap-1.5 text-[13px] font-semibold text-accent-strong"
              >
                <Plus className="size-4" />
                Add a choice
              </button>
            )}
            {repeated && <ErrorText>Two choices are the same.</ErrorText>}
            <div className="mt-3">
              <Toggle
                checked={allowOther}
                onChange={(v) => {
                  edited();
                  setAllowOther(v);
                }}
                label="Add Other"
                description="Last in the list, with an optional line to say what."
              />
            </div>
          </div>
        )}
        <div className="mt-4">
          <Toggle
            checked={allowClose}
            onChange={(v) => {
              edited();
              setAllowClose(v);
            }}
            label="Close button"
            description={CLOSE_HELP}
          />
        </div>
        <p className="mt-4 text-[12px] font-medium text-hint">Who</p>
        <div className="mt-1.5">
          <ChipGroup>
            {FEEDBACK_AUDIENCES.map((a) => (
              <Chip
                key={a}
                selected={audience === a}
                onClick={() => {
                  edited();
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
                      { kind, question: question.trim(), audience, allowClose, ...(kind === "choice" ? { options: labels, allowOther } : {}) },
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
                  {replaces ? "Yes, stop the live one and start" : "Yes, start asking"}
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

/** One round: the numbers, a bar per star or choice (tap one to filter), and every answer. */
function RoundSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const round = useFeedbackRound(id);
  const [only, setOnly] = useState<string | null>(null);

  return (
    <Sheet title="Results" onClose={onClose}>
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

function Results({ r, only, setOnly }: { r: AdminFeedbackDetail; only: string | null; setOnly: (s: string | null) => void }) {
  const choice = r.kind === "choice";
  // Choices most picked first; stars 5 to 1.
  const bars = choice
    ? [...r.choices].sort((a, b) => b.count - a.count).map((c) => ({ key: c.id, label: c.label, count: c.count }))
    : [5, 4, 3, 2, 1].map((s) => ({ key: String(s), label: String(s), count: r.stars[s - 1]! }));
  const max = Math.max(1, ...bars.map((b) => b.count));
  const labelOf = new Map(r.choices.map((c) => [c.id, c.label]));
  const shownList = r.responses.filter((x) => only === null || (choice ? x.choice : String(x.stars)) === only);
  const withText = shownList.filter((x) => x.comment);
  return (
    <div>
      <p className="text-[15px] font-semibold">{r.question}</p>
      <p className="mt-0.5 text-[12px] text-hint">
        {AUDIENCE_LABEL[r.audience]} · {formatDate(r.createdAt)}
        {r.stoppedAt ? ` to ${formatDate(r.stoppedAt)}` : " · live"}
      </p>

      <div className={cx("mt-4 grid gap-2", choice ? "grid-cols-2" : "grid-cols-3")}>
        {!choice && (
          <Card className="p-3">
            <p className="text-[11px] font-medium text-hint">Average</p>
            <p className="mt-0.5 flex items-center gap-1 text-xl font-bold">
              <Star className="size-4 fill-accent text-accent" />
              {r.average !== null ? r.average.toFixed(1) : "—"}
            </p>
          </Card>
        )}
        <Card className="p-3">
          <p className="text-[11px] font-medium text-hint">Answered</p>
          <p className="mt-0.5 text-xl font-bold">{n(r.answered)}</p>
          <p className="text-[11px] text-hint">{pct(r.answered, r.shown)} of {n(r.shown)} who saw it</p>
        </Card>
        <Card className="p-3">
          <p className="text-[11px] font-medium text-hint">Closed it</p>
          <p className="mt-0.5 text-xl font-bold">{n(r.skipped)}</p>
        </Card>
      </div>

      {/* The graph: tap a row to see only those answers. */}
      <ul className="mt-4 flex flex-col gap-1.5">
        {bars.map((b) => {
          const on = only === b.key;
          const bar = (
            <span className="h-2 flex-1 rounded-full bg-neutral-200/70">
              <span className="block h-full rounded-full bg-ink" style={{ width: `${(b.count / max) * 100}%` }} />
            </span>
          );
          const numbers = (
            <span className="min-w-14 shrink-0 text-right text-[12px] text-hint">
              {n(b.count)} · {pct(b.count, r.answered)}
            </span>
          );
          return (
            <li key={b.key}>
              <button type="button" aria-pressed={on} onClick={() => setOnly(on ? null : b.key)} className={cx("w-full rounded-lg px-1.5 py-1 text-left", on && "bg-pill")}>
                {choice ? (
                  <>
                    <span className="block break-words text-[13px] font-semibold">{b.label}</span>
                    <span className="mt-1 flex items-center gap-2.5">
                      {bar}
                      {numbers}
                    </span>
                  </>
                ) : (
                  <span className="flex items-center gap-2.5">
                    <span className="flex w-9 shrink-0 items-center gap-0.5 text-[13px] font-semibold">
                      {b.label}
                      <Star className="size-3.5 fill-accent text-accent" />
                    </span>
                    {bar}
                    {numbers}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex items-baseline justify-between">
        <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
          <MessageSquareText className="size-4 text-hint" />
          {only === null ? "What people said" : choice ? labelOf.get(only) : `${only}-star answers`}
        </h3>
        {only !== null && (
          <button type="button" className="text-[12px] font-medium text-hint underline" onClick={() => setOnly(null)}>
            Show all
          </button>
        )}
      </div>
      {shownList.length === 0 ? (
        <p className="mt-2 text-[13px] text-hint">No answers {only !== null ? "like that " : ""}yet.</p>
      ) : (
        <>
          <p className="mt-1 text-[12px] text-hint">
            {n(withText.length)} with a comment, {n(shownList.length - withText.length)} without
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {[...withText, ...shownList.filter((x) => !x.comment)].map((a) => (
              <li key={a.id} className="rounded-xl border border-separator-subtle px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  {choice ? (
                    <span className="min-w-0 truncate text-[13px] font-semibold">{labelOf.get(a.choice ?? "") ?? "—"}</span>
                  ) : (
                    <span className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star key={s} className={cx("size-3.5", s <= (a.stars ?? 0) ? "fill-accent text-accent" : "text-separator")} />
                      ))}
                    </span>
                  )}
                  <span className="shrink-0 text-[11px] text-hint">{formatDateTime(a.answeredAt)}</span>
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
