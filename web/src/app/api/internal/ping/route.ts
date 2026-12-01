import { requireInternalAuth } from "@/lib/internal-auth";

/**
 * GET /api/internal/ping: lets the agent confirm it can reach the web app and
 * that its INTERNAL_API_SECRET matches. 200 with the right header, 401 without.
 */
export function GET(request: Request) {
  const denied = requireInternalAuth(request);
  if (denied) return denied;
  return Response.json({ ok: true });
}
