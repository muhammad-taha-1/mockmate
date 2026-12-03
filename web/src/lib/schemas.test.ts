import { describe, expect, it } from "vitest";
import { createInterviewSchema } from "./schemas";

const valid = { role: "BACKEND", level: "SENIOR", type: "SYSTEM_DESIGN", durationMin: 20 };

describe("createInterviewSchema", () => {
  it("accepts a minimal valid body", () => {
    expect(createInterviewSchema.parse(valid)).toEqual({ ...valid, jobDescription: undefined, resumeText: undefined });
  });

  it("trims optional text and turns blank strings into undefined", () => {
    const parsed = createInterviewSchema.parse({ ...valid, jobDescription: "  Build APIs  ", resumeText: "   " });
    expect(parsed.jobDescription).toBe("Build APIs");
    expect(parsed.resumeText).toBeUndefined();
  });

  it.each([
    ["an unknown role", { role: "DATA" }],
    ["a lowercase enum value", { level: "senior" }],
    ["a duration that isn't offered", { durationMin: 25 }],
    ["a duration sent as a string", { durationMin: "20" }],
    ["a job description over the limit", { jobDescription: "x".repeat(10_001) }],
    ["resume text over the limit", { resumeText: "x".repeat(15_001) }],
  ])("rejects %s", (_name, override) => {
    expect(createInterviewSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    expect(createInterviewSchema.safeParse({ ...valid, role: undefined }).success).toBe(false);
  });

  it("drops fields that aren't part of the form", () => {
    const parsed = createInterviewSchema.parse({ ...valid, userId: "someone-else", status: "GRADED" });
    expect(parsed).not.toHaveProperty("userId");
    expect(parsed).not.toHaveProperty("status");
  });
});
