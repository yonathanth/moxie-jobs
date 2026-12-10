import { describe, expect, it } from "vitest";
import { applyRoute, applyTarget, hostOf, isJobBoardUrl } from "../src/apply";

const base = { applyMethod: "source", applyUrl: null, applyEmail: null, applyTelegram: null, applyPhone: null, sourceUrl: "https://t.me/somechannel/12" };

describe("apply routes", () => {
  it("goes straight to the employer when it can", () => {
    expect(applyRoute({ ...base, applyMethod: "url", applyUrl: "https://careers.example.com/apply/9" })).toEqual({ kind: "link", url: "https://careers.example.com/apply/9" });
    expect(applyRoute({ ...base, applyMethod: "telegram", applyTelegram: "@AcmeHR" })).toEqual({ kind: "link", url: "https://t.me/AcmeHR" });
    expect(applyRoute({ ...base, applyMethod: "email", applyEmail: "hr@acme.et" })).toEqual({ kind: "email", email: "hr@acme.et" });
    expect(applyRoute({ ...base, applyMethod: "phone", applyPhone: "0911 223344" })).toEqual({ kind: "phone", phone: "0911 223344" });
  });
  it("never treats a job board as the employer's page (older jobs too)", () => {
    const board = { ...base, applyMethod: "url", applyUrl: "https://www.hahu.jobs/jobs/123" };
    expect(applyRoute(board)).toEqual({ kind: "source" });
    expect(applyTarget(board)).toEqual({ url: base.sourceUrl, label: "View job" });
    expect(applyRoute(base)).toEqual({ kind: "source" });
  });
  it("reads hosts without URL()", () => {
    expect(hostOf("https://www.Ethiojobs.net/x?y=1")).toBe("ethiojobs.net");
    expect(hostOf("mailto:a@b.c")).toBeNull();
    expect(isJobBoardUrl("not a link")).toBe(true);
    expect(isJobBoardUrl("https://jobs.unicef.org/x")).toBe(false);
  });
});
