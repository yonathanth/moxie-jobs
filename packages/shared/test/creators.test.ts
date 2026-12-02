import { describe, expect, it } from "vitest";
import { creatorCodeFromParam, creatorCreateSchema, creatorCut, creatorLink, earnsCommission, formatShare } from "../src/creators";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("creatorCodeFromParam", () => {
  it("reads c_<code>, case-insensitively", () => {
    expect(creatorCodeFromParam("c_abebe")).toBe("abebe");
    expect(creatorCodeFromParam("C_Abebe_TV")).toBe("abebe_tv");
  });
  it("ignores other start params and bad codes", () => {
    expect(creatorCodeFromParam("job_123")).toBeNull();
    expect(creatorCodeFromParam("plans")).toBeNull();
    expect(creatorCodeFromParam("c_")).toBeNull();
    expect(creatorCodeFromParam("c_ab")).toBeNull();
    expect(creatorCodeFromParam("c_has-dash")).toBeNull();
    expect(creatorCodeFromParam(undefined)).toBeNull();
  });
});

describe("creatorCut", () => {
  it("takes the share of what was paid, rounded down", () => {
    expect(creatorCut(199, 2000)).toBe(39); // 39.8
    expect(creatorCut(499, 1250)).toBe(62); // 62.375
    expect(creatorCut(100, 10_000)).toBe(100);
  });
  it("never goes negative or above the payment", () => {
    expect(creatorCut(199, 0)).toBe(0);
    expect(creatorCut(0, 2000)).toBe(0);
    expect(creatorCut(100, 20_000)).toBe(100);
  });
});

describe("earnsCommission", () => {
  const joined = new Date("2026-01-31T10:00:00Z");
  it("earns within the window and not after", () => {
    expect(earnsCommission(joined, new Date("2026-06-01T00:00:00Z"), 12)).toBe(true);
    expect(earnsCommission(joined, new Date("2027-01-31T09:59:59Z"), 12)).toBe(true);
    expect(earnsCommission(joined, new Date("2027-01-31T10:00:00Z"), 12)).toBe(false);
  });
  it("0 months means forever", () => {
    expect(earnsCommission(joined, new Date("2035-01-01T00:00:00Z"), 0)).toBe(true);
  });
  it("never for payments before joining", () => {
    expect(earnsCommission(joined, new Date("2026-01-01T00:00:00Z"), 0)).toBe(false);
  });
});

describe("creator links and schemas", () => {
  it("builds the bot link", () => {
    expect(creatorLink("@gurshabot", "abebe")).toBe("https://t.me/gurshabot?start=c_abebe");
  });
  it("lowercases codes and rejects bad ones", () => {
    expect(creatorCreateSchema.parse({ name: "Abebe", code: "Abebe_TV", shareBps: 2000 }).code).toBe("abebe_tv");
    expect(creatorCreateSchema.safeParse({ name: "Abebe", code: "a b", shareBps: 2000 }).success).toBe(false);
    expect(creatorCreateSchema.safeParse({ name: "Abebe", code: "abebe", shareBps: 10_001 }).success).toBe(false);
  });
  it("formats the share", () => {
    expect(formatShare(2000)).toBe("20%");
    expect(formatShare(1250)).toBe("12.5%");
  });
  it("defaults the earning window to 12 months", () => {
    expect(DEFAULT_SETTINGS.creators.earnMonths).toBe(12);
  });
});
