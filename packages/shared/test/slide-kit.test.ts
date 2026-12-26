import { describe, expect, it } from "vitest";
import { endSlidePath, parseEndSlide, pickDailyJobs, type PickableJob } from "../src/daily-picks";
import { closingSlide, coverSalary, coverSlide, ethiopianDate, pickSlidePhotos, slideJobProblem, slidePhotoBank, slidePost, slideTexts, STARTER_PHOTOS } from "../src/slide-kit";

const now = new Date("2026-12-25T09:00:00Z");
const DAY = 86_400_000;
const inDays = (n: number) => new Date(now.getTime() + n * DAY);
let n = 0;
const job = (over: Partial<PickableJob> = {}): PickableJob => ({
  id: `j${++n}`, title: "Accountant", company: `Company ${n}`, professionId: `p${n}`, functionId: `f${n}`, fieldOfStudyIds: [], educationLevel: "bachelor",
  experienceMin: 2, workMode: "onsite", employerType: "local_private", isOverseas: false, country: null, locationIds: ["addis_ababa"], locationRaw: null,
  salaryMin: null, salaryMax: null, salaryCurrency: "ETB", salaryPeriod: "month", salaryRaw: null, deadline: inDays(6), summary: null, qualityFlags: [], firstSeenAt: now, ...over,
});

describe("cover", () => {
  it("states the salary only over the minimum, unless the admin chose", () => {
    const at = (max: number) => [job({ salaryMax: 20_000 }), job({ salaryMax: max })];
    expect(coverSalary("pay", at(100_000), "auto", 50_000)).toBe(100_000);
    expect(coverSalary("pay", at(50_000), "auto", 50_000)).toBeNull();
    expect(coverSalary("pay", at(30_000), "salary", 50_000)).toBe(30_000);
    expect(coverSalary("pay", at(100_000), "plain", 50_000)).toBeNull();
    expect(coverSalary("intl", at(100_000), "auto", 50_000)).toBeNull();
    expect(coverSalary("pay", [job()], "salary", 50_000)).toBeNull();
  });
  it("Ethiopian dates, by the day in Addis Ababa", () => {
    expect(ethiopianDate(new Date("2026-12-14T09:00:00Z"))).toBe("ታኅሣሥ 5, 2019");
    expect(ethiopianDate(now)).toBe("ታኅሣሥ 16, 2019");
    expect(ethiopianDate(new Date("2026-09-11T09:00:00Z"))).toBe("መስከረም 1, 2019");
    expect(ethiopianDate(new Date("2026-12-24T22:00:00Z"))).toBe("ታኅሣሥ 16, 2019"); // 1 AM on the 25th
  });
  it("slides survive the link", () => {
    const t = slideTexts(null);
    for (const s of [coverSlide("pay", 100_000, STARTER_PHOTOS[0]!, t, now), closingSlide(STARTER_PHOTOS[1]!, t)]) {
      expect(parseEndSlide(new URL(`https://x${endSlidePath(s, () => "sig")}`).searchParams.get("p")!)).toEqual(s);
    }
    expect(parseEndSlide("nonsense")).toBeNull();
  });
});

describe("photos", () => {
  it("rests photos for 5 days, never reuses today's, and doesn't repeat inside a post", () => {
    const used: Record<string, string> = {};
    const a = pickSlidePhotos(STARTER_PHOTOS, used, now);
    for (const p of [a.cover!, a.closing!]) used[p.id] = now.toISOString();
    const b = pickSlidePhotos(STARTER_PHOTOS, used, new Date(now.getTime() + 3_600_000));
    expect(new Set([a.cover!.id, a.closing!.id, b.cover!.id, b.closing!.id]).size).toBe(4);
    expect(a.cover!.goodFor).toContain("cover");
    expect(a.closing!.goodFor).toContain("closing");
    expect(a.closing!.time).not.toBe(a.cover!.time);
    expect(b.short).toBe(false);
  });
  it("a small bank still gives photos, and says so", () => {
    const one = [{ ...STARTER_PHOTOS[0]! }];
    const r = pickSlidePhotos(one, { [one[0]!.id]: now.toISOString() }, now);
    expect([r.cover?.id, r.closing?.id, r.short]).toEqual([one[0]!.id, one[0]!.id, true]);
    expect(pickSlidePhotos([], {}, now)).toEqual({ cover: null, closing: null, short: true });
    expect(pickSlidePhotos([{ ...one[0]!, active: false }], {}, now).cover).toBeNull();
  });
  it("the bank applies an admin's changes and deletions", () => {
    const up = { id: "u1", builtin: false, time: "day" as const, goodFor: ["cover" as const], darkness: 0.7, active: true };
    const bank = slidePhotoBank([up, { ...STARTER_PHOTOS[0]!, darkness: 0.9 }, { ...STARTER_PHOTOS[1]!, deleted: true }]);
    expect(bank).toHaveLength(STARTER_PHOTOS.length);
    expect(bank[0]).toEqual(up);
    expect(bank[1]!.darkness).toBe(0.9);
    expect(bank.some((p) => p.id === STARTER_PHOTOS[1]!.id)).toBe(false);
  });
});

describe("title and caption", () => {
  const jobs = [
    job({ title: "General Manager", company: "Loza Nutritional Therapy Center P.L.C", salaryMax: 100_000, deadline: inDays(4) }),
    job({ title: "Marketing and Operations Manager", company: null, salaryMin: 40_000, salaryMax: 45_000 }),
    job({ title: "Civil Engineer", company: "Private client", salaryMax: 30_000 }),
  ];
  it("matches the approved example", () => {
    const p = slidePost("pay", jobs, { salary: 100_000, texts: slideTexts(null), turn: 0, now });
    expect(p.title).toBe("የዛሬው ከፍተኛ ደመወዝ፦ 100,000 ብር በወር | Gursha Jobs");
    expect(p.caption.startsWith("ዛሬ ከወጡ የስራ ማስታወቂያዎች መካከል ከፍተኛ ደመወዝ ያላቸውን ሶስቱን መርጠን አቅርበንልዎታል።\n\n1. General Manager – Loza Nutritional Therapy Center P.L.C\nደመወዝ፦ 100,000 ብር በወር\nቦታ፦ አዲስ አበባ\nየማመልከቻ ጊዜው በ4 ቀናት ውስጥ ይጠናቀቃል፤ ቶሎ ያመልክቱ\n\n2. Marketing and Operations Manager\nደመወዝ፦ 40,000 - 45,000 ብር በወር\n")).toBe(true);
    expect(p.caption).toContain("3. Civil Engineer\n");
    expect(p.caption).not.toMatch(/Private client|\{/);
    expect(p.caption.endsWith("#ስራ #ስራፍለጋ #AddisAbabaJobs #EthiopiaJobs #GurshaJobs")).toBe(true);
  });
  it("without a salary, NGO posts, wordings in turn, 5 hashtags at most", () => {
    const texts = slideTexts({ ask: "A\n\nB", tagsIntl: "#1 #2 #3 #4 #5 #6", howTo: "  " });
    const p = slidePost("intl", jobs.slice(0, 2), { salary: null, texts, turn: 1, now, fields: new Map([[jobs[0]!.functionId!, "Management"]]) });
    expect(p.title).toBe("የዛሬ የNGO እና International ስራዎች | Loza Nutritional Therapy Center P.L.C");
    expect(p.caption).toContain("ዘርፍ፦ Management");
    expect(p.caption).not.toContain("ደመወዝ፦");
    expect(p.caption).toContain("ሁለቱን");
    expect(p.caption.endsWith("\n\nB\n\n#1 #2 #3 #4 #5")).toBe(true);
    expect(texts.howTo).toContain("@gurshajobsbot");
    expect(slidePost("pay", jobs, { salary: null, texts, turn: 0, now }).title).toBe("የዛሬ ክፍት የስራ ማስታወቂያዎች በ Gursha Jobs");
  });
});

describe("job checks", () => {
  it("leaves out odd pay without an employer and jobs about to close, and lists them", () => {
    const odd = job({ title: "Paper Factory Worker", company: null, educationLevel: null, experienceMin: 0, salaryMax: 140_000 });
    const closing = job({ salaryMax: 90_000, deadline: inDays(1) });
    const good = [job({ salaryMax: 30_000 }), job({ salaryMax: 60_000 }), job({ salaryMax: 45_000 })];
    expect([slideJobProblem(odd, now), slideJobProblem(closing, now), slideJobProblem({ ...odd, company: "Acme" }, now)]).toEqual(["odd_pay", "closing_soon", null]);
    const g = pickDailyJobs([odd, closing, ...good], { now });
    expect(g.pay).toEqual([good[1]!.id, good[2]!.id, good[0]!.id]); // highest pay first
    expect(new Set(g.skipped.pay)).toEqual(new Set([odd.id, closing.id]));
  });
});
