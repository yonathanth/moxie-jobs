import { describe, expect, it } from "vitest";
import { parseRetry, payFailReason, purchaseLabel, retryPath, winbackImage, winbackText } from "../src/winback";

describe("payFailReason", () => {
  it("reads billing's friendly messages", () => {
    expect(payFailReason("The payment was cancelled on your phone.")).toBe("cancelled");
    expect(payFailReason("The PIN or code was wrong.")).toBe("pin");
    expect(payFailReason("The prompt on your phone expired before it was approved.")).toBe("expired");
    expect(payFailReason("There wasn't enough money in the account.")).toBe("money");
    expect(payFailReason("That phone number isn't registered with this wallet.")).toBe("phone");
    expect(payFailReason("Invalid phone number for the selected payment method [INVALID_FORMAT]")).toBe("phone");
    expect(payFailReason("The payment didn't go through.")).toBe("other");
    expect(payFailReason(null)).toBe("other");
  });
});

describe("retry links", () => {
  it("round-trips plans and packs", () => {
    expect(retryPath("pro", "month")).toBe("/app/plans?retry=pro_month&src=winback");
    expect(parseRetry("pro_month")).toEqual({ kind: "plan", plan: "pro", period: "month" });
    expect(retryPath("cv_pack_m", "one_time")).toBe("/app/plans?retry=cv_pack_m&src=winback");
    expect(parseRetry("cv_pack_m")).toEqual({ kind: "pack", pack: "cv_pack_m" });
  });
  it("refuses what isn't sold", () => {
    expect(retryPath("pro", "week")).toBeNull();
    expect(retryPath("cv_new", "one_time")).toBeNull();
    expect(parseRetry("pro_week")).toBeNull();
    expect(parseRetry("admin")).toBeNull();
  });
});

describe("winbackText", () => {
  it("names the purchase and wallet, never emoji", () => {
    const t = winbackText({ reason: "pin", plan: "career", period: "quarter", method: "telebirr" });
    expect(t).toContain("Career (3 months)");
    expect(t).toContain("telebirr");
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(purchaseLabel("cv_pack_s", "one_time")).toBe("the Starter CV pack");
  });
});

describe("winbackImage", () => {
  it("builds a link from known values only", () => {
    expect(winbackImage({ reason: "pin", plan: "pro", period: "month", method: "telebirr", amount: 199 })).toBe("/og/msg/retry?r=pin&p=pro_month&a=199&w=telebirr");
    expect(winbackImage({ reason: "money", plan: "cv_pack_s", period: "one_time", method: null, amount: 99 })).toBe("/og/msg/retry?r=money&p=cv_pack_s&a=99");
  });
});
