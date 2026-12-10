import { describe, expect, it } from "vitest";
import { routeForStartParam } from "../src/lib/telegram";

const id = "3f2b8c1e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";

describe("routeForStartParam", () => {
  it("opens jobs, and Subscribe opens the job with the paywall", () => {
    expect(routeForStartParam(`job_${id}`)).toBe(`/app/jobs/${id}`);
    expect(routeForStartParam(`pay_${id}`)).toBe(`/app/jobs/${id}?subscribe=1`);
    expect(routeForStartParam("plans")).toBe("/app/plans");
  });
  it("ignores anything else", () => {
    expect(routeForStartParam("pay_nope")).toBeNull();
    expect(routeForStartParam(null)).toBeNull();
    expect(routeForStartParam("whatever")).toBeNull();
  });
});
