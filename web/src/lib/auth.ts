import { PrismaAdapter } from "@auth/prisma-adapter";
import { getServerSession, type NextAuthOptions, type Session } from "next-auth";
import type { Provider } from "next-auth/providers/index";
import GitHubProvider from "next-auth/providers/github";
import GoogleProvider from "next-auth/providers/google";
import { connection } from "next/server";
import { cache } from "react";
import { sessionCookie } from "@/lib/auth-cookies";
import { prisma } from "@/lib/prisma";

export type SignInProvider = { id: "github" | "google"; name: string };

/**
 * Each provider is switched on only when both of its env vars are set, so the
 * app still runs (and the login page shows the remaining buttons) when one
 * hasn't been configured yet.
 *
 * allowDangerousEmailAccountLinking: signing in with Google after GitHub (or
 * the reverse) attaches the new Account to the existing User with the same
 * email instead of failing with OAuthAccountNotLinked. It's "dangerous" when a
 * provider doesn't verify emails, since anyone could claim yours. GitHub and
 * Google both only hand out verified emails, so it's safe with these two.
 */
function configuredProviders(): { providers: Provider[]; list: SignInProvider[] } {
  const providers: Provider[] = [];
  const list: SignInProvider[] = [];

  if (process.env.GITHUB_ID && process.env.GITHUB_SECRET) {
    providers.push(
      GitHubProvider({
        clientId: process.env.GITHUB_ID,
        clientSecret: process.env.GITHUB_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
    list.push({ id: "github", name: "GitHub" });
  }

  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    providers.push(
      GoogleProvider({
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
    list.push({ id: "google", name: "Google" });
  }

  return { providers, list };
}

const { providers, list } = configuredProviders();

/** The sign-in buttons the login page should show */
export const signInProviders: readonly SignInProvider[] = list;

export const authOptions: NextAuthOptions = {
  // The adapter saves users and their linked accounts in Postgres, so every
  // InterviewSession can reference a stable User.id.
  adapter: PrismaAdapter(prisma),
  // With an adapter, NextAuth defaults to database sessions. The proxy can only
  // read the session cookie (it can't query the DB on every request), so use
  // signed JWTs instead. NEXTAUTH_SECRET signs them.
  session: { strategy: "jwt" },
  // NextAuth merges this over its defaults, so only the session cookie changes
  cookies: { sessionToken: sessionCookie },
  providers,
  pages: {
    signIn: "/login",
    // Send OAuth errors back to the login page (as ?error=...) instead of
    // NextAuth's unstyled default error page.
    error: "/login",
  },
  callbacks: {
    // NextAuth puts the database User.id in the JWT's `sub` claim on sign-in.
    // Copy it onto the session so server code can scope queries by user.
    session({ session, token }) {
      if (token.sub) {
        session.user.id = token.sub;
      }
      return session;
    },
  },
};

/**
 * The current user's session in Server Components and Route Handlers, or null.
 * Wrapped in React's cache() so the header and the page share one lookup per
 * request instead of each decrypting the cookie.
 */
export const getSession = cache(async function getSession(): Promise<Session | null> {
  // getServerSession generates a random CSRF token (crypto.randomBytes) as it
  // runs. With Cache Components, Next.js rejects random values during
  // prerendering, since they'd be frozen into the cached page. connection()
  // marks this as per-request work, so prerendering stops here. Callers must
  // sit inside a <Suspense> boundary (or be a route handler).
  await connection();
  return getServerSession(authOptions);
});
