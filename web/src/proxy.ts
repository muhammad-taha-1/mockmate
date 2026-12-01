import { withAuth } from "next-auth/middleware";
import { SESSION_COOKIE_NAME } from "@/lib/auth-cookies";

// Redirects signed-out visitors to /login?callbackUrl=<where they were going>.
// This is only a first gate: it checks that a valid session JWT exists and
// nothing more. Every page and API route must still call getSession() and
// check that the user owns whatever it reads or writes.
export const proxy = withAuth({
  // withAuth doesn't read authOptions, so the sign-in page is repeated here
  pages: { signIn: "/login" },
  // ...and so is the cookie name, or the proxy would look for the default one
  cookies: { sessionToken: { name: SESSION_COOKIE_NAME } },
});

export const config = {
  // Only the dashboard pages. /api/internal/* is deliberately not matched: the
  // Python agent has no user session, so those routes check the shared
  // secret instead (src/lib/internal-auth.ts). /api/auth and /login must stay
  // reachable while signed out.
  matcher: ["/", "/interviews/:path*"],
};
