import { z } from "zod";
import { requireInternalAuth } from "@/lib/internal-auth";
import { saveInterviewerNote } from "@/lib/interviews";
import { interviewerNoteSchema } from "@/lib/schemas";

/**
 * POST /api/internal/sessions/[id]/notes: save one of the interviewer's
 * private notes (Phase 8's save_note and give_hint tools). The grader reads
 * them in Phase 11; the candidate never sees them.
 * Agent-only: needs the shared x-internal-secret header.
 *
 * 201 { saved: true } | 400 invalid body | 401 | 404 unknown session.
 * Sending the same note id again is a no-op that still answers 201, so the
 * agent can retry freely.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/internal/sessions/[id]/notes">) {
  const denied = requireInternalAuth(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request body must be JSON." }, { status: 400 });
  }

  const parsed = interviewerNoteSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid note.", details: z.flattenError(parsed.error) }, { status: 400 });
  }

  const { id } = await ctx.params;
  const saved = await saveInterviewerNote(id, parsed.data);
  if (!saved) return Response.json({ error: "Session not found" }, { status: 404 });

  return Response.json({ saved: true }, { status: 201 });
}
