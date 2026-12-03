import { getSessionUserId, jsonError } from "@/lib/api";
import { RESUME_MAX_BYTES } from "@/lib/interview-options";
import { hasPdfSignature, parseResumePdf, ResumeParseError } from "@/lib/resume";

/**
 * POST /api/resume/parse: multipart form with a `file` field (a PDF).
 * 200 { text, pageCount, truncated } | 400 bad file | 401 | 413 too large
 *
 * Stateless on purpose: the PDF is read in memory and dropped, and nothing is
 * saved. The browser keeps the text and sends it with POST /api/interviews.
 */
export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return jsonError(401, "Sign in to upload a resume.");

  // Reject oversized uploads before reading the body, when the size is declared.
  // Multipart adds a little framing around the file, so allow some slack.
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > RESUME_MAX_BYTES + 64 * 1024) {
    return jsonError(413, "That file is too large. The limit is 5 MB.");
  }

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return jsonError(400, "Send the resume as multipart form data with a `file` field.");
  }
  if (!(file instanceof File)) {
    return jsonError(400, "No file was uploaded.");
  }
  // The header can be missing or wrong, so check the real size too
  if (file.size > RESUME_MAX_BYTES) {
    return jsonError(413, "That file is too large. The limit is 5 MB.");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasPdfSignature(bytes)) {
    return jsonError(400, "Only PDF resumes are supported.");
  }

  try {
    const { text, pageCount, truncated } = await parseResumePdf(bytes);
    if (!text) {
      // A scanned resume is just images of text; there's nothing to extract without OCR
      return jsonError(400, "No text found in this PDF. It may be a scan. Try exporting it again as a text PDF.");
    }
    return Response.json({ text, pageCount, truncated });
  } catch (error) {
    if (error instanceof ResumeParseError) {
      return jsonError(400, error.message);
    }
    throw error;
  }
}
