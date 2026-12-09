import { getSession } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { canStart } from "@/lib/interview-options";
import { ensureQuestionPlan, getInterview } from "@/lib/interviews";

/**
 * POST /api/interviews/[id]/plan: writes this interview's question plan if it
 * doesn't have one yet, and answers once it's saved.
 *
 * The room page calls it the moment it opens, so Claude plans the questions
 * while you do the mic check. Answers `{ ready: true }`; the plan itself stays
 * on the server, since its rubric notes are for the grader, not the candidate.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/interviews/[id]/plan">) {
  const session = await getSession();
  if (!session) return jsonError(401, "Sign in to prepare this interview.");

  const { id } = await ctx.params;
  const interview = await getInterview(session.user.id, id);
  if (!interview) return jsonError(404, "Interview not found.");
  if (!canStart(interview.status)) {
    return jsonError(409, "This interview has already been run. Set up a new one to practice again.");
  }

  try {
    await ensureQuestionPlan(interview);
  } catch (error) {
    console.error(`question plan for ${id} failed`, error);
    return jsonError(502, "Couldn't prepare your questions. Try again in a moment.");
  }
  return Response.json({ ready: true });
}
