import { describe, expect, it } from "vitest";
import { routeForStartParam, startParamForPath } from "../src/lib/telegram";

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

describe("startParamForPath (back from Chapa's page)", () => {
  const id = "0b1c2d3e-4f50-4a61-8b72-9c83ad94be05";
  it("leads back to the screen they paid from", () => {
    for (const path of [`/app/jobs/${id}`, `/app/cvs/${id}`, "/app/cvs", "/app/plans", "/app/preferences", "/app"]) {
      expect(routeForStartParam(startParamForPath(path))).toBe(path);
    }
    expect(routeForStartParam(startParamForPath("/app/jobs"))).toBe("/app/jobs?scope=for_you");
    expect(routeForStartParam(startParamForPath("/app/cvs/new"))).toBe("/app/cvs");
  });
  it("ignores values that aren't ours", () => {
    expect(routeForStartParam("toString")).toBeNull();
    expect(routeForStartParam("cv_x")).toBeNull();
  });
});
