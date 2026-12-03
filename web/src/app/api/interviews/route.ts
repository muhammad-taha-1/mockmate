import { z } from "zod";
import { getSessionUserId, jsonError } from "@/lib/api";
import { createInterview, listInterviews } from "@/lib/interviews";
import { createInterviewSchema } from "@/lib/schemas";

/**
 * POST /api/interviews: create an interview from the setup form.
 * 201 { id, roomName } | 400 invalid body | 401 signed out
 */
export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return jsonError(401, "Sign in to create an interview.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "The request body must be JSON.");
  }

  const parsed = createInterviewSchema.safeParse(body);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    // The first message is enough for the form to show; the full map helps when debugging with curl
    const message = Object.values(fieldErrors).flat()[0] ?? formErrors[0] ?? "Invalid interview settings.";
    return jsonError(400, message, { fieldErrors });
  }

  const interview = await createInterview(userId, parsed.data);
  return Response.json(interview, { status: 201 });
}

/** GET /api/interviews: the signed-in user's interviews, newest first */
export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return jsonError(401, "Sign in to see your interviews.");

  return Response.json({ interviews: await listInterviews(userId) });
}
