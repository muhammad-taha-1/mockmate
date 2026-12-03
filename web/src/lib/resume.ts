import { PDFParse } from "pdf-parse";
import { RESUME_MAX_CHARS } from "@/lib/interview-options";

/** A parse failure with a message that's safe to show the user */
export class ResumeParseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ResumeParseError";
  }
}

// pdf.js identifies its errors by `name` (class names are minified in the bundle)
const USER_MESSAGES: Record<string, string> = {
  PasswordException: "This PDF is password-protected. Remove the password and upload it again.",
  InvalidPDFException: "This file couldn't be read as a PDF. It may be damaged.",
  FormatError: "This file couldn't be read as a PDF. It may be damaged.",
};

// Every PDF contains "%PDF-" near the start. pdf.js tolerates a little junk
// before it, so look within the first 1 KB rather than at byte 0 only.
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const SIGNATURE_SEARCH_WINDOW = 1024;

/**
 * True if the bytes look like a PDF. The browser-reported MIME type and the
 * file name are both chosen by the client, so the server checks content.
 */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, SIGNATURE_SEARCH_WINDOW) - PDF_SIGNATURE.length;
  for (let start = 0; start <= end; start++) {
    if (PDF_SIGNATURE.every((byte, i) => bytes[start + i] === byte)) {
      return true;
    }
  }
  return false;
}

/**
 * Tidies extracted resume text and caps its length.
 *
 * PDF text comes out with ragged spacing (columns, tab stops, trailing
 * spaces). Those characters carry no meaning for the interviewer but still
 * cost prompt tokens, so collapse them. The cap cuts at the last line or word
 * break before the limit, so the text never ends mid-word.
 */
export function cleanResumeText(raw: string, max = RESUME_MAX_CHARS): { text: string; truncated: boolean } {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v ]+/g, " ") // runs of spaces/tabs → one space
    .replace(/ *\n */g, "\n") // no spaces at line edges
    .replace(/\n{3,}/g, "\n\n") // at most one blank line in a row
    .trim();

  if (text.length <= max) {
    return { text, truncated: false };
  }
  const cut = text.slice(0, max);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  // Only back up to a break if it's reasonably close; otherwise keep the hard cut
  const end = lastBreak > max * 0.9 ? lastBreak : max;
  return { text: cut.slice(0, end).trimEnd(), truncated: true };
}

/**
 * Extracts plain text from a resume PDF. Only the text is kept; the file
 * itself is never written anywhere.
 */
export async function parseResumePdf(
  data: Uint8Array,
): Promise<{ text: string; pageCount: number; truncated: boolean }> {
  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText();
    // Built from pages rather than result.text, which inserts "-- 1 of 3 --"
    // markers between pages
    const raw = result.pages.map((page) => page.text).join("\n\n");
    return { ...cleanResumeText(raw), pageCount: result.total };
  } catch (error) {
    // Known problems with the file become user-facing errors. Anything else is
    // unexpected (a bug, or a broken environment), so rethrow it as-is to be
    // logged rather than blaming the user's PDF.
    const message = error instanceof Error ? USER_MESSAGES[error.name] : undefined;
    throw message ? new ResumeParseError(message, { cause: error }) : error;
  } finally {
    // Releases pdf.js's document and worker resources
    await parser.destroy();
  }
}
