import { describe, expect, it } from "vitest";
import { getSafeRedirect } from "./safe-redirect";

describe("getSafeRedirect", () => {
  it("keeps same-origin paths, including query and hash", () => {
    expect(getSafeRedirect("/interviews/abc/room")).toBe("/interviews/abc/room");
    expect(getSafeRedirect("/interviews/abc/report?tab=2#q3")).toBe("/interviews/abc/report?tab=2#q3");
  });

  it("falls back when the value is missing or not a single string", () => {
    expect(getSafeRedirect(undefined)).toBe("/");
    expect(getSafeRedirect("")).toBe("/");
    expect(getSafeRedirect(["/interviews/new", "/"])).toBe("/");
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "dashboard",
  ])("rejects %s", (value) => {
    expect(getSafeRedirect(value)).toBe("/");
  });

  it("uses a custom fallback", () => {
    expect(getSafeRedirect("https://evil.example", "/interviews/new")).toBe("/interviews/new");
  });
});
