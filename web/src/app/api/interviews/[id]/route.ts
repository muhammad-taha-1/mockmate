import { getSessionUserId, jsonError } from "@/lib/api";
import { getInterview } from "@/lib/interviews";

/**
 * GET /api/interviews/[id]: one of the signed-in user's interviews.
 * Someone else's interview gets the same 404 as a missing one.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/interviews/[id]">) {
  const userId = await getSessionUserId();
  if (!userId) return jsonError(401, "Sign in to see this interview.");

  const { id } = await ctx.params;
  const interview = await getInterview(userId, id);
  if (!interview) return jsonError(404, "Interview not found.");

  return Response.json({ interview });
}
