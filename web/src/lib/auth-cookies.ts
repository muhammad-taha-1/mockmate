/**
 * MockMate's own name for the NextAuth session cookie.
 *
 * Browsers scope cookies by host, not by port or app, so every NextAuth app
 * run on localhost shares the default `next-auth.session-token` cookie. A
 * cookie left behind by another app (DocuMind) is encrypted with a different
 * NEXTAUTH_SECRET, so reading it logs JWT_SESSION_ERROR "decryption operation
 * failed" on every request. A distinct name means MockMate never reads theirs.
 *
 * Kept in its own module so the proxy can use it without importing auth.ts,
 * which pulls in Prisma.
 */
const useSecureCookies = (process.env.NEXTAUTH_URL ?? "").startsWith("https://");

// The __Secure- prefix makes browsers refuse the cookie unless it's set over HTTPS
export const SESSION_COOKIE_NAME = `${useSecureCookies ? "__Secure-" : ""}mockmate.session-token`;

export const sessionCookie = {
  name: SESSION_COOKIE_NAME,
  options: {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: useSecureCookies,
  },
};
