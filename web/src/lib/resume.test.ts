import { describe, expect, it } from "vitest";
import { makePdf } from "@/test/pdf";
import { cleanResumeText, hasPdfSignature, parseResumePdf, ResumeParseError } from "./resume";

describe("cleanResumeText", () => {
  it("collapses ragged PDF spacing", () => {
    const raw = "Jane   Doe\t\tEngineer  \r\n\r\n\r\n\r\n  Skills:  Go, Postgres ";
    expect(cleanResumeText(raw).text).toBe("Jane Doe Engineer\n\nSkills: Go, Postgres");
  });

  it("leaves short text untouched and unflagged", () => {
    expect(cleanResumeText("Short resume", 100)).toEqual({ text: "Short resume", truncated: false });
  });

  it("caps long text at a word break near the limit", () => {
    // The last space before 40 is at 37, within the final 10%, so it cuts there
    const { text, truncated } = cleanResumeText(`${"a".repeat(37)} bbbbbbbbbb`, 40);
    expect(truncated).toBe(true);
    expect(text).toBe("a".repeat(37));
  });

  it("hard-cuts when there's no break near the limit", () => {
    const { text, truncated } = cleanResumeText("x".repeat(50), 20);
    expect(truncated).toBe(true);
    expect(text).toHaveLength(20);
  });
});

describe("hasPdfSignature", () => {
  it("finds %PDF- at the start or after a little junk", () => {
    expect(hasPdfSignature(new TextEncoder().encode("%PDF-1.7\n..."))).toBe(true);
    expect(hasPdfSignature(new TextEncoder().encode("\n\n  %PDF-1.4"))).toBe(true);
  });

  it("rejects other files, whatever their name says", () => {
    expect(hasPdfSignature(new TextEncoder().encode("PK\u0003\u0004 a zip/docx"))).toBe(false);
    expect(hasPdfSignature(new Uint8Array())).toBe(false);
  });
});

describe("parseResumePdf", () => {
  it("extracts and joins text from every page", async () => {
    const result = await parseResumePdf(makePdf(["Jane Doe\nBackend engineer", "Skills: Go, Postgres"]));
    expect(result.pageCount).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.text).toBe("Jane Doe\nBackend engineer\n\nSkills: Go, Postgres");
  });

  it("returns empty text for a scan (no text layer)", async () => {
    const result = await parseResumePdf(makePdf([null]));
    expect(result.text).toBe("");
  });

  it("turns a damaged file into a user-facing error", async () => {
    const error = await parseResumePdf(new TextEncoder().encode("%PDF-1.4\nnot really")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResumeParseError);
    expect((error as Error).message).toMatch(/may be damaged/);
  });
});
