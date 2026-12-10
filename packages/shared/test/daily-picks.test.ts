import { describe, expect, it } from "vitest";
import { dailyPickSlides, pickDailyJobs, type PickableJob } from "../src/daily-picks";

const now = new Date("2026-12-10T13:00:00Z");
let n = 0;
const job = (over: Partial<PickableJob> = {}): PickableJob => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  title: "Accountant",
  professionId: `p${n}`,
  functionId: `f${n % 5}`,
  fieldOfStudyIds: ["accounting"],
  educationLevel: "bachelor",
  experienceMin: 3,
  workMode: "onsite",
  employerType: "local_private",
  isOverseas: false,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  deadline: new Date("2026-12-20T00:00:00Z"),
  summary: "A long enough summary of what the job is about, for the score.",
  qualityFlags: [],
  firstSeenAt: new Date("2026-12-10T08:00:00Z"),
  ...over,
});

describe("pickDailyJobs", () => {
  it("fills each slide from its own kind of job, each job once", () => {
    const ngo = Array.from({ length: 6 }, () => job({ employerType: "ngo" }));
    const entry = Array.from({ length: 6 }, () => job({ experienceMin: 0, fieldOfStudyIds: ["any_field"] }));
    const paid = Array.from({ length: 6 }, (_, i) => job({ salaryMax: 20_000 + i * 10_000 }));
    const g = pickDailyJobs([...ngo, ...entry, ...paid], { now });
    expect(g.intl).toHaveLength(4);
    expect(g.intl.every((id) => ngo.some((j) => j.id === id))).toBe(true);
    expect(g.pay[0]).toBe(paid[5]!.id); // highest pay first
    expect(g.open.every((id) => entry.some((j) => j.id === id))).toBe(true);
    const all = [...g.intl, ...g.open, ...g.pay];
    expect(new Set(all).size).toBe(all.length);
  });
  it("skips closed, unpaid, repeated and absurd-pay jobs", () => {
    const closed = job({ employerType: "ngo", deadline: new Date("2026-12-09T00:00:00Z") });
    const unpaid = job({ experienceMin: 0, fieldOfStudyIds: [], qualityFlags: ["unpaid"] });
    const seen = job({ employerType: "embassy" });
    const absurd = job({ salaryMax: 50_000_000 });
    const g = pickDailyJobs([closed, unpaid, seen, absurd], { now, exclude: new Set([seen.id]) });
    expect([...g.intl, ...g.open, ...g.pay]).toEqual([]);
  });
});

describe("dailyPickSlides", () => {
  it("cover, one slide per non-empty group, closing slide", () => {
    const s = dailyPickSlides({ intl: ["a"], open: [], pay: ["b", "c"] }, now);
    expect(s).toEqual(["/og/slide/cover?n=3&d=2026-12-10", "/og/slide/intl?ids=a", "/og/slide/pay?ids=b,c", "/og/slide/cta"]);
  });
});
