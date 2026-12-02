import { describe, expect, it } from "vitest";
import { addisDay, lastDays } from "../src/creators/creators.rules";

describe("creator stats days", () => {
  it("uses the Addis Ababa date (UTC+3)", () => {
    expect(addisDay(new Date("2026-12-01T20:59:59Z"))).toBe("2026-12-01");
    expect(addisDay(new Date("2026-12-01T21:00:00Z"))).toBe("2026-12-02");
  });
  it("lists the last n days ending today, oldest first", () => {
    const days = lastDays(new Date("2026-12-02T08:00:00Z"), 3);
    expect(days).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });
});
