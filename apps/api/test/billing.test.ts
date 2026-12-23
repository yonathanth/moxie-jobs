import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { amountCovers, chapaSignatureValid, chapaState, comparePayments, coveringGrant, failureMessage, merchantReference, netBirr, nextPlanPeriod, normalizePhone, offeredPayMethods, toCents } from "../src/billing/billing.rules";

const NOW = new Date("2026-11-21T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("nextPlanPeriod", () => {
  it("starts now for a free user", () => {
    const { start, end } = nextPlanPeriod({ plan: "free", planExpiresAt: null }, { plan: "pro", period: "month" }, NOW);
    expect(start).toEqual(NOW);
    expect(end).toEqual(new Date(NOW.getTime() + 30 * DAY));
  });

  it("extends a renewal of the same plan from its current end", () => {
    const expires = new Date(NOW.getTime() + 5 * DAY);
    const { start, end } = nextPlanPeriod({ plan: "pro", planExpiresAt: expires }, { plan: "pro", period: "week" }, NOW);
    expect(start).toEqual(expires);
    expect(end).toEqual(new Date(expires.getTime() + 7 * DAY));
  });

  it("starts an upgrade immediately", () => {
    const expires = new Date(NOW.getTime() + 5 * DAY);
    const { start } = nextPlanPeriod({ plan: "pro", planExpiresAt: expires }, { plan: "career", period: "quarter" }, NOW);
    expect(start).toEqual(NOW);
  });

  it("ignores an expired plan", () => {
    const { start } = nextPlanPeriod({ plan: "pro", planExpiresAt: new Date(NOW.getTime() - DAY) }, { plan: "pro", period: "month" }, NOW);
    expect(start).toEqual(NOW);
  });
});

describe("chapaState", () => {
  it("maps Chapa's statuses (verify: upper case, webhooks: lower case)", () => {
    expect(chapaState("SUCCESS")).toBe("paid");
    expect(chapaState("success")).toBe("paid");
    expect(chapaState("FAILED")).toBe("failed");
    expect(chapaState("BLOCKED")).toBe("failed");
    expect(chapaState("CANCELLED")).toBe("cancelled");
    expect(chapaState("PENDING")).toBe("pending");
    expect(chapaState("INCOMPLETE")).toBe("pending");
    expect(chapaState("AUTH_NEEDED")).toBe("pending");
    expect(chapaState(undefined)).toBe("pending");
  });
});

describe("amounts (Chapa v2 uses cents)", () => {
  it("converts Birr to cents", () => {
    expect(toCents(199)).toBe(19900);
    expect(toCents(99.5)).toBe(9950);
  });
  it("accepts the price, more (a fee), and a missing amount", () => {
    expect(amountCovers(199, 19900)).toBe(true);
    expect(amountCovers(199, "19900")).toBe(true);
    expect(amountCovers(199, "20398")).toBe(true);
    expect(amountCovers(199, null)).toBe(true);
  });
  it("rejects less than the price", () => {
    expect(amountCovers(199, 100)).toBe(false);
    expect(amountCovers(199, "199")).toBe(false); // Birr reported as cents would be 1.99 Br
  });
});

describe("normalizePhone", () => {
  it("accepts the usual ways people write Ethiopian numbers", () => {
    expect(normalizePhone("0912345678")).toBe("0912345678");
    expect(normalizePhone("+251 91 234 5678")).toBe("0912345678");
    expect(normalizePhone("251912345678")).toBe("0912345678");
    expect(normalizePhone("912345678")).toBe("0912345678");
    expect(normalizePhone("0712-345-678")).toBe("0712345678");
  });
  it("rejects anything else", () => {
    expect(normalizePhone("0812345678")).toBeNull();
    expect(normalizePhone("091234567")).toBeNull();
    expect(normalizePhone("hello")).toBeNull();
  });
});

describe("merchantReference", () => {
  it("fits Chapa's 20 characters and is stable", () => {
    const ref = merchantReference("8b0c6f0e-1d2a-4c3b-9e4f-5a6b7c8d9e0f");
    expect(ref).toBe("gj8b0c6f0e1d2a4c3b9e");
    expect(ref.length).toBeLessThanOrEqual(20);
  });
});

describe("chapaSignatureValid", () => {
  const secret = "whsec_test_0123456789abcdef";
  const body = Buffer.from('{"event":"payment.success","chapa_reference":"CHA123","amount":"19900"}');
  const sig = createHmac("sha256", secret).update(body).digest("hex");
  it("accepts Chapa's HMAC of the exact body", () => {
    expect(chapaSignatureValid(body, sig, secret)).toBe(true);
    expect(chapaSignatureValid(body, sig.toUpperCase(), secret)).toBe(true);
  });
  it("rejects a changed body, another secret, or no signature", () => {
    expect(chapaSignatureValid(Buffer.from(body.toString().replace("19900", "100")), sig, secret)).toBe(false);
    expect(chapaSignatureValid(body, sig, "another-secret-value")).toBe(false);
    expect(chapaSignatureValid(body, undefined, secret)).toBe(false);
    expect(chapaSignatureValid(body, "abc", secret)).toBe(false);
  });
});

describe("failureMessage", () => {
  it("says what happened in plain words", () => {
    expect(failureMessage("cancelled")).toMatch(/cancelled/);
    expect(failureMessage("failed", "INSUFFICIENT_BALANCE")).toMatch(/enough money/);
    expect(failureMessage("failed", "expired")).toMatch(/expired/);
    // Chapa's real wording when the telebirr prompt is declined (seen live, 2026-11-30).
    expect(failureMessage("failed", "The user cancels the payment of the USSD Push service.")).toMatch(/cancelled on your phone/);
    expect(failureMessage("failed", "something odd")).toBe("The payment didn't go through.");
  });
});

describe("comparePayments", () => {
  const id = "a9b6590b-9cd9-4096-8d00-000000000000";
  const ours = (status: string, providerTxnId: string | null = "CH1") => [{ id, status, amount: 199, providerTxnId }];
  const there = (status: string, chapaReference = "CH1", merchant: string | null = null) => [{ chapaReference, merchantReference: merchant, status }];
  const kinds = (a: ReturnType<typeof there>, b: ReturnType<typeof ours>) => comparePayments(a, b).map((m) => m.kind);

  it("finds money that came after we closed the payment", () => {
    expect(kinds(there("SUCCESS"), ours("failed"))).toEqual(["unrecorded"]);
    expect(kinds(there("SUCCESS"), ours("cancelled"))).toEqual(["unrecorded"]);
  });
  it("matches by our reference when we never saved Chapa's", () => {
    const [m] = comparePayments(there("SUCCESS", "CH9", merchantReference(id)), ours("failed", null));
    expect(m).toMatchObject({ kind: "unrecorded", payment: { id } });
  });
  it("flags paid ones the other side doesn't have", () => {
    expect(kinds(there("SUCCESS", "CH9"), [])).toEqual(["unknown"]);
    expect(kinds(there("FULLY_REFUNDED"), ours("paid"))).toEqual(["not_at_chapa"]);
  });
  it("lists closed ones Chapa is still waiting on", () => {
    expect(kinds(there("PENDING"), ours("failed"))).toEqual(["waiting"]);
  });
  it("is quiet when both agree, or we are still checking", () => {
    expect(kinds(there("SUCCESS"), ours("paid"))).toEqual([]);
    expect(kinds(there("FAILED"), ours("failed"))).toEqual([]);
    expect(kinds(there("INCOMPLETE"), ours("failed"))).toEqual([]);
    expect(kinds(there("SUCCESS"), ours("pending"))).toEqual([]);
    expect(kinds(there("FAILED", "CH9"), [])).toEqual([]);
  });
  it("leaves out the fee the customer pays", () => {
    expect(netBirr({ amountCents: 20398, feeCents: 498 })).toBe(199);
  });
});

describe("coveringGrant", () => {
  const at = (days: number) => new Date(NOW.getTime() + days * DAY);
  const payment = { plan: "pro", createdAt: at(0) };
  const grant = (plan: string, from: number) => ({ plan, createdAt: at(from), periodStart: at(from), periodEnd: at(from + 30) });

  it("is the same plan given after they tried to pay", () => {
    const g = grant("pro", 1);
    expect(coveringGrant(payment, [g], [])).toBe(g);
  });
  it("ignores earlier grants and other plans", () => {
    expect(coveringGrant(payment, [grant("pro", -1), grant("career", 1)], [])).toBeNull();
  });
  it("covers only one payment", () => {
    const g = grant("pro", 1);
    expect(coveringGrant(payment, [g], [{ periodStart: g.periodStart, periodEnd: g.periodEnd }])).toBeNull();
  });
});

describe("offeredPayMethods", () => {
  it("puts telebirr and CBE Mobile Banking first, anything new last, and leaves M-Pesa out", () => {
    const ids = ["awashbirr", "newbank", "mpesa", "telebirr", "cbebirr", "cbebank"].map((id) => ({ id }));
    expect(offeredPayMethods(ids).map((m) => m.id)).toEqual(["telebirr", "cbebank", "cbebirr", "awashbirr", "newbank"]);
  });
});
