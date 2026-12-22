import { FEEDBACK_OTHER, type FeedbackOption } from "@ethio/shared";

/** Which feedback pop-up a person sees now, and the choices of a question. Pure; unit-tested. */

const DAY = 24 * 3_600_000;
/** Closing it asks once more, at least a day later; after the second close it stops. */
const MAX_SKIPS = 2;
const ASK_AGAIN_AFTER_MS = DAY;
/** A rating and a question never reach the same person within a day of each other. */
const APART_MS = DAY;

export interface RoundLike {
  id: string;
  kind: string;
  allowClose: boolean;
}

export interface ResponseLike {
  requestId: string;
  shownAt: Date;
  skips: number;
  skippedAt: Date | null;
  answeredAt: Date | null;
}

/** Still to be answered by this person, and not closed too recently or too often. */
function isDue(round: RoundLike, mine: ResponseLike | undefined, now: Date): boolean {
  if (!mine) return true;
  if (mine.answeredAt) return false;
  // Closing no longer counts once the admin takes the close button away.
  if (!round.allowClose) return true;
  if (mine.skips >= MAX_SKIPS) return false;
  return !mine.skippedAt || now.getTime() - mine.skippedAt.getTime() >= ASK_AGAIN_AFTER_MS;
}

const lastSeen = (r: ResponseLike) => Math.max(r.shownAt.getTime(), r.skippedAt?.getTime() ?? 0, r.answeredAt?.getTime() ?? 0);

/**
 * The round to show: the question with choices first, then the star rating. Each waits until a day after any other
 * round they saw, except a question they were already shown and left unanswered: that one comes back at once.
 */
export function pickRound<R extends RoundLike>(active: R[], responses: ResponseLike[], now: Date): R | null {
  const ordered = [...active].sort((a, b) => Number(b.kind === "choice") - Number(a.kind === "choice"));
  for (const round of ordered) {
    const mine = responses.find((r) => r.requestId === round.id);
    if (!isDue(round, mine, now)) continue;
    const other = responses.some((r) => r.requestId !== round.id && now.getTime() - lastSeen(r) < APART_MS);
    if (other && !(mine && round.kind === "choice")) continue;
    return round;
  }
  return null;
}

/** The stored choices (`FeedbackRequest.options`). */
export function optionsOf(value: unknown): FeedbackOption[] {
  if (!Array.isArray(value)) return [];
  return value.filter((o): o is FeedbackOption => !!o && typeof o.id === "string" && typeof o.label === "string").map(({ id, label }) => ({ id, label }));
}

/** What people can pick: the choices, then "Other" when the round offers it. */
export function offeredOptions(round: { kind: string; options: unknown; allowOther: boolean }): FeedbackOption[] {
  if (round.kind !== "choice") return [];
  return [...optionsOf(round.options), ...(round.allowOther ? [{ id: FEEDBACK_OTHER, label: "Other" }] : [])];
}

/** Adds a choice; null when the label is already there. Choices are never removed, so the next number is free. */
export function addOption(current: FeedbackOption[], label: string): FeedbackOption[] | null {
  const text = label.trim();
  if (current.some((o) => o.label.toLowerCase() === text.toLowerCase())) return null;
  return [...current, { id: `o${current.length + 1}`, label: text }];
}

/** Labels → stored choices; null when two are the same. */
export function toOptions(labels: string[]): FeedbackOption[] | null {
  let list: FeedbackOption[] = [];
  for (const label of labels) {
    const next = addOption(list, label);
    if (!next) return null;
    list = next;
  }
  return list;
}
