/** Pure date helpers for creator stats (Addis Ababa days, UTC+3, no daylight saving). Unit-tested. */

const EAT_OFFSET_MS = 3 * 3_600_000;

/** The Addis Ababa date of an instant, YYYY-MM-DD. */
export function addisDay(at: Date): string {
  return new Date(at.getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

/** The last `n` Addis Ababa dates ending today, oldest first. */
export function lastDays(now: Date, n: number): string[] {
  const today = new Date(`${addisDay(now)}T00:00:00Z`).getTime();
  return Array.from({ length: n }, (_, i) => new Date(today - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}
