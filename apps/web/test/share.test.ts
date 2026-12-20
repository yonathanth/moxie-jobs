import { describe, expect, it } from "vitest";
import { jobShareText } from "../src/lib/share";

const job = { title: "Program Officer", company: "UNICEF", employerLabel: "UN / AU / Embassy", premium: true, location: "Addis Ababa", deadline: null };

describe("jobShareText", () => {
  it("names the employer of a premium job too", () => {
    expect(jobShareText(job)).toContain("Program Officer at UNICEF");
  });
  it("falls back to the kind of employer when the post names no one", () => {
    expect(jobShareText({ ...job, company: null })).toContain("Program Officer at UN / AU / Embassy");
  });
  it("names the company of a regular job", () => {
    expect(jobShareText({ ...job, premium: false, company: "Ethio Telecom", employerLabel: null })).toContain("Program Officer at Ethio Telecom");
  });
});
