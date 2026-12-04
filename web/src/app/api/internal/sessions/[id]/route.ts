import { requireInternalAuth } from "@/lib/internal-auth";
import { getInterviewForAgent } from "@/lib/interviews";

/**
 * GET /api/internal/sessions/[id]: the interview's settings for the agent
 * (role, level, type, duration, job post, resume text, question plan).
 * Agent-only: needs the shared x-internal-secret header.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/internal/sessions/[id]">) {
  const denied = requireInternalAuth(request);
  if (denied) return denied;

  const { id } = await ctx.params;
  const session = await getInterviewForAgent(id);
  if (!session) return Response.json({ error: "Session not found" }, { status: 404 });

  return Response.json({ session });
}
