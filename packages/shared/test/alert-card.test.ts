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

describe("locked alert card (over today's free limit)", () => {
  const free = { ...job, employerType: "local_private", company: "Abc PLC", summary: "Keeps the books. Send your CV to hr@abc.et.", applyMethod: "email", applyEmail: "hr@abc.et", applyUrl: null };
  it("shows the job, hides contacts and the source, and locks the apply button", () => {
    const card = buildCard(free, { sourceTitle: "Ethiojobs", deliveryId: "d1", webAppUrl: "https://app.example", locked: { dailyCap: 5 } });
    expect(card.text).toContain("Abc PLC");
    expect(card.text).toContain("Send your CV to [hidden].");
    expect(card.text).not.toContain("hr@abc.et");
    expect(card.text).not.toContain("via Ethiojobs");
    expect(card.text).toContain("Over today's 5 free alerts");
    expect(card.buttons.map((row) => row.map((b) => b.text))).toEqual([["Subscribe to see the email"], ["See details"]]);
    expect(card.buttons[0]![0]!.web_app!.url).toBe("https://app.example/app/jobs/j1?from=alert&subscribe=1");
  });

  it("never offers the how-to-apply callback without https", () => {
    const card = buildCard(free, { sourceTitle: "Ethiojobs", deliveryId: "d1", locked: { dailyCap: 5 } });
    expect(JSON.stringify(card.buttons)).not.toContain("ap:");
  });

  it("tags See details on normal cards so the tap is counted", () => {
    const card = buildCard(job, { sourceTitle: "ReliefWeb", deliveryId: "d1", webAppUrl: "https://app.example" });
    expect(card.buttons[0]![0]!.web_app!.url).toBe("https://app.example/app/jobs/j1?from=alert");
  });
});
