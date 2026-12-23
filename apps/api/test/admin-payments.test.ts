import { describe, expect, it } from "vitest";
import { failLabel, itemLabel, methodLabel, paymentRow, paymentsWhere, rangeStart } from "../src/billing/admin-payments.service";

const now = new Date("2026-12-23T22:30:00Z"); // 01:30 on the 24th in Addis Ababa

describe("admin payments", () => {
  it("starts today at midnight in Addis Ababa", () => {
    expect(rangeStart("today", now)?.toISOString()).toBe("2026-12-23T21:00:00.000Z");
    expect(rangeStart("today", new Date("2026-12-23T10:00:00Z"))?.toISOString()).toBe("2026-12-22T21:00:00.000Z");
    expect(rangeStart("7d", now)?.toISOString()).toBe("2026-12-16T22:30:00.000Z");
    expect(rangeStart("all", now)).toBeNull();
  });

  it("never counts admin grants, and dates paid ones by the day the money came", () => {
    const from = new Date("2026-12-20T00:00:00Z");
    for (const s of ["all", "paid", "failed", "pending"] as const) expect(paymentsWhere(s, from)).toMatchObject({ provider: { not: "admin" }, amount: { gt: 0 } });
    expect(paymentsWhere("paid", from)).toMatchObject({ status: "paid", paidAt: { gte: from } });
    expect(paymentsWhere("failed", from)).toMatchObject({ status: { in: ["failed", "cancelled"] }, createdAt: { gte: from } });
  });

  it("words the item, wallet and reason", () => {
    expect(itemLabel("pro", "month")).toBe("Pro (1 month)");
    expect(itemLabel("cv_pack_m", "one_time")).toBe("Job hunt CV pack");
    expect(methodLabel("hosted:cbebank")).toBe("CBE Mobile Banking");
    expect(methodLabel("hosted")).toBe("Chapa's page");
    expect(methodLabel(null)).toBeNull();
    expect(failLabel("failed", "abandoned")).toBe("Left without paying");
    expect(failLabel("cancelled", null)).toBe("Cancelled on the phone");
    expect(failLabel("failed", "There isn't enough money in that account.")).toBe("Not enough money");
    expect(failLabel("failed", null)).toBe("Unknown reason");
  });

  it("marks a failed try that was paid afterwards", () => {
    const p = { id: "p", userId: "u", plan: "pro", period: "month", amount: 199, status: "failed", error: null, paymentVia: "telebirr", createdAt: new Date("2026-12-20T10:00:00Z"), paidAt: null, user: { firstName: "A", lastName: null, username: null } } as never;
    expect(paymentRow(p, new Date("2026-12-20T10:05:00Z"))).toMatchObject({ status: "failed", paidLater: true, name: "A" });
    expect(paymentRow(p, new Date("2026-12-19T10:00:00Z")).paidLater).toBe(false);
  });
});
