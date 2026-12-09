import { getSession } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { canStart } from "@/lib/interview-options";
import { ensureQuestionPlan, getInterview } from "@/lib/interviews";
import { createInterviewToken, livekitConfig } from "@/lib/livekit";

/**
 * POST /api/interviews/[id]/token: a LiveKit join token for this interview's
 * room. Joining with it also dispatches the AI interviewer into the room.
 *
 * Returns `{ serverUrl, participantToken }`, the shape livekit-client's
 * TokenSource expects, so the browser can hand it straight to useSession.
 *
 * POST rather than GET: every call mints a new credential, and a GET could be
 * prefetched or cached by something between here and the browser.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/interviews/[id]/token">) {
  const session = await getSession();
  if (!session) return jsonError(401, "Sign in to join this interview.");

  const { id } = await ctx.params;
  const interview = await getInterview(session.user.id, id);
  if (!interview) return jsonError(404, "Interview not found.");

  // Each interview runs once. Without this check you could rejoin a finished
  // interview and the agent would start it again.
  if (!canStart(interview.status)) {
    return jsonError(409, "This interview has already been run. Set up a new one to practice again.");
  }

  const config = livekitConfig();
  if (!config) {
    console.error("LIVEKIT_API_KEY, LIVEKIT_API_SECRET or NEXT_PUBLIC_LIVEKIT_URL is not set");
    return jsonError(503, "Interviews are unavailable right now.");
  }

  // The agent reads the plan as soon as it joins, so it must exist first.
  // Usually the room page's /plan request already wrote it and this returns
  // at once; if that request is still running, this waits for the same one.
  try {
    await ensureQuestionPlan(interview);
  } catch (error) {
    console.error(`question plan for ${id} failed`, error);
    return jsonError(502, "Couldn't prepare your questions. Try again in a moment.");
  }

  const participantToken = await createInterviewToken({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    userId: session.user.id,
    userName: session.user.name,
    interviewId: interview.id,
    roomName: interview.roomName,
  });

  return Response.json(
    { serverUrl: config.serverUrl, participantToken },
    // A credential: never store it in any cache
    { headers: { "Cache-Control": "no-store" } },
  );
}
