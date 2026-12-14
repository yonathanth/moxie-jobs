import { describe, expect, it } from "vitest";
import { dailyPickTimes, dailySlide, dailySlidePath, minutesOfDay, parseDailySlide, pickDailyJobs, type PickableJob } from "../src/daily-picks";

const now = new Date("2026-12-10T13:00:00Z");
let n = 0;
const job = (over: Partial<PickableJob> = {}): PickableJob => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  title: "Accountant",
  company: "Acme PLC",
  professionId: `p${n}`,
  functionId: `f${n % 5}`,
  fieldOfStudyIds: ["accounting"],
  educationLevel: "bachelor",
  experienceMin: 3,
  workMode: "onsite",
  employerType: "local_private",
  isOverseas: false,
  country: null,
  locationIds: ["addis_ababa"],
  locationRaw: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  salaryRaw: null,
  deadline: new Date("2026-12-20T00:00:00Z"),
  summary: "A long enough summary of what the job is about, for the score.",
  qualityFlags: [],
  firstSeenAt: new Date("2026-12-10T08:00:00Z"),
  ...over,
});

describe("pickDailyJobs", () => {
  it("three per set, each from its own kind of job, each job once", () => {
    const ngo = Array.from({ length: 6 }, (_, i) => job({ employerType: "ngo", company: `NGO ${i}` }));
    const paid = Array.from({ length: 6 }, (_, i) => job({ salaryMax: 20_000 + i * 10_000, company: `Company ${i}` }));
    const g = pickDailyJobs([...ngo, ...paid], { now });
    expect(g.intl).toHaveLength(3);
    expect(g.pay).toHaveLength(3);
    expect(g.intl.every((id) => ngo.some((j) => j.id === id))).toBe(true);
    expect(g.pay[0]).toBe(paid[5]!.id); // highest pay first
    const all = [...g.intl, ...g.pay];
    expect(new Set(all).size).toBe(all.length);
  });
  it("skips closed, unpaid, repeated, absurd-pay and unnamed NGO jobs", () => {
    const closed = job({ employerType: "ngo", deadline: new Date("2026-12-09T00:00:00Z") });
    const unpaid = job({ salaryMax: 30_000, qualityFlags: ["unpaid"] });
    const seen = job({ employerType: "embassy" });
    const absurd = job({ salaryMax: 50_000_000 });
    const unnamed = job({ employerType: "ngo", company: null });
    const g = pickDailyJobs([closed, unpaid, seen, absurd, unnamed], { now, exclude: new Set([seen.id]) });
    expect([...g.intl, ...g.pay]).toEqual([]);
  });
});

describe("daily slide", () => {
  it("pay slide's point is the pay; NGO slide's point is the employer; data survives the link", () => {
    const pay = dailySlide(job({ salaryRaw: "45,000 ETB per month", salaryMax: 45_000 }), "pay");
    expect(pay.point).toBe("45,000 ETB per month");
    const ngo = dailySlide(job({ employerType: "ngo", company: "Save the Children" }), "intl");
    expect(ngo.point).toBe("Save the Children");
    const path = dailySlidePath(ngo, () => "sig");
    const p = new URL(`https://x${path}`).searchParams.get("p")!;
    expect(parseDailySlide(p)).toEqual(ngo);
    expect(parseDailySlide("nonsense")).toBeNull();
  });
});

describe("pickDailyJobs variety", () => {
  it("one job per employer, NGOs before international companies, no hourly or one-off pay", () => {
    const telco = Array.from({ length: 3 }, () => job({ employerType: "foreign_company", company: "Safaricom Ethiopia" }));
    const ngo = job({ employerType: "ngo", company: "Save the Children" });
    const hourly = job({ salaryMax: 500, salaryPeriod: "hour" });
    const oneOff = job({ salaryMax: 60_000, salaryPeriod: "project" });
    const monthly = job({ salaryMax: 30_000, salaryPeriod: "month" });
    const g = pickDailyJobs([...telco, ngo, hourly, oneOff, monthly], { now });
    expect(g.intl).toEqual([ngo.id, telco[0]!.id]);
    expect(g.pay).toEqual([monthly.id]);
  });
});

describe("daily slide text", () => {
  it("collapses extra spaces and keeps every letter", () => {
    const s = dailySlide(job({ title: "Woreda-Level  Project   Coordinator", company: "Save  the Children", employerType: "ngo" }), "intl");
    expect(s.title).toBe("Woreda-Level Project Coordinator");
    expect(s.company).toBe("Save the Children");
  });
});

describe("dailyPickTimes", () => {
  it("saved times per set, else both at the old single hour", () => {
    expect(dailyPickTimes({ hourEat: 9 })).toEqual({ pay: "09:00", intl: "09:00" });
    expect(dailyPickTimes({ hourEat: 9, times: { pay: "12:30", intl: "19:00" } })).toEqual({ pay: "12:30", intl: "19:00" });
    expect(minutesOfDay("19:05")).toBe(1145);
  });
});
