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

describe("locked apply", () => {
  it("labels the button by what subscribing reveals", async () => {
    const { lockedApplyLabel } = await import("../src/apply");
    expect(lockedApplyLabel("link")).toBe("Subscribe to apply");
    expect(lockedApplyLabel("email")).toBe("Subscribe to see the email");
    expect(lockedApplyLabel("phone")).toBe("Subscribe to see the number");
    expect(lockedApplyLabel("source")).toBe("Subscribe to see the source");
  });

  it("hides emails, links, handles and phone numbers, not years or pay", async () => {
    const { redactContacts, hasContact } = await import("../src/apply");
    expect(redactContacts("Send your CV to hr@abc.com.et or call 0911 234 567.")).toBe("Send your CV to [hidden] or call [hidden].");
    expect(redactContacts("Apply at https://abc.et/jobs/12 or www.abc.et, Telegram @abc_hr")).toBe("Apply at [hidden] or [hidden] Telegram [hidden]");
    expect(redactContacts("Call +251-911-234567 or (011) 551 2345")).toBe("Call [hidden] or [hidden]");
    expect(redactContacts("Salary 25,000 Br, 2015-2024 experience, 3 positions")).toBe("Salary 25,000 Br, 2015-2024 experience, 3 positions");
    expect(hasContact("Join t.me/abcjobs")).toBe(true);
    expect(hasContact("Five years of accounting")).toBe(false);
  });
});
