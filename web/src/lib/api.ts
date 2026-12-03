import { getSession } from "@/lib/auth";

// Small helpers shared by the user-facing API routes (/api/*, not /api/internal/*)

/** A JSON error body: { error: message, ...extra } */
export function jsonError(status: number, message: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message, ...extra }, { status });
}

/**
 * The signed-in user's id, or null.
 *
 * The proxy doesn't cover /api routes (it would answer with a redirect to the
 * login page, which is useless to fetch()). So each route checks the session
 * itself and answers a missing one with a 401:
 *
 *   const userId = await getSessionUserId();
 *   if (!userId) return jsonError(401, "Sign in first.");
 */
export async function getSessionUserId(): Promise<string | null> {
  const session = await getSession();
  return session?.user.id ?? null;
}
