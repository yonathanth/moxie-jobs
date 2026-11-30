import { describe, expect, it } from "vitest";
import { buildCard, type CardJob } from "../src/alert-card";

const job: CardJob = {
  id: "j1",
  title: "Finance Manager",
  company: "UNICEF",
  employerType: "international_org",
  locationIds: [],
  locationRaw: "Addis Ababa",
  workMode: null,
  isOverseas: false,
  country: null,
  experienceMin: 5,
  experienceMax: null,
  educationLevel: null,
  employmentType: null,
  positions: null,
  salaryRaw: null,
  genderReq: "any",
  deadline: null,
  applyMethod: "url",
  applyEmail: null,
  applyPhone: null,
  applyNotes: null,
  applyUrl: "https://example.org",
  applyTelegram: null,
  sourceUrl: "https://example.org",
  summary: "Leads the finance team. ".repeat(80),
  firstSeenAt: new Date("2026-11-30T08:00:00Z"),
};
const visible = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt);/g, "x").length;

describe("alert card", () => {
  it("keeps the whole summary without a limit", () => {
    const card = buildCard(job, { sourceTitle: "ReliefWeb", deliveryId: "d1" });
    expect(card.text).toContain(job.summary);
  });

  it("shortens the summary to fit a photo caption", () => {
    const card = buildCard(job, { sourceTitle: "ReliefWeb", deliveryId: "d1", maxChars: 1000 });
    expect(visible(card.text)).toBeLessThanOrEqual(1000);
    expect(card.text).toContain("…");
    expect(card.text).toContain("<i>via ReliefWeb</i>");
  });
});
