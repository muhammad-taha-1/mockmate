import { createHash, timingSafeEqual } from "node:crypto";

/** The header the Python agent sends on every /api/internal/* request */
export const INTERNAL_SECRET_HEADER = "x-internal-secret";

// Hashing both sides first gives two equal-length buffers, which
// timingSafeEqual requires (it throws on a length mismatch). Comparing hashes
// also means the time taken doesn't reveal the secret's length.
function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * True if `provided` matches `expected`, compared in constant time.
 *
 * A plain `===` returns as soon as one character differs, so a wrong guess
 * that shares a longer prefix with the real secret takes slightly longer to
 * reject. With enough requests an attacker can measure that and recover the
 * secret one character at a time. timingSafeEqual always checks every byte.
 */
export function secretsMatch(provided: string | null | undefined, expected: string | undefined): boolean {
  // An unset secret must never match, not even an empty header
  if (!expected || !provided) {
    return false;
  }
  return timingSafeEqual(digest(provided), digest(expected));
}

/**
 * Gate for agent-only routes. Returns a 401 response to send back when the
 * request doesn't carry the shared INTERNAL_API_SECRET, or null when it does:
 *
 *   const denied = requireInternalAuth(request);
 *   if (denied) return denied;
 *
 * These routes are outside the NextAuth proxy (the agent has no user
 * session), so this check is their only protection. Every handler under
 * src/app/api/internal/ must call it first.
 */
export function requireInternalAuth(request: Request): Response | null {
  const expected = process.env.INTERNAL_API_SECRET;
  if (!expected) {
    // Fail closed, and say why in the server log rather than to the caller
    console.error("INTERNAL_API_SECRET is not set; rejecting internal API request");
  }
  if (secretsMatch(request.headers.get(INTERNAL_SECRET_HEADER), expected)) {
    return null;
  }
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}
