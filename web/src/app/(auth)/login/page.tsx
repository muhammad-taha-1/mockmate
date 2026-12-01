import { AudioLines, ChartNoAxesColumn, CircleAlert, MessagesSquare } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SignInButton } from "@/components/auth/SignInButton";
import { Logo } from "@/components/brand/Logo";
import { VoiceBars } from "@/components/brand/VoiceBars";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession, signInProviders } from "@/lib/auth";
import { getSafeRedirect } from "@/lib/safe-redirect";

export const metadata: Metadata = {
  title: "Sign in · MockMate",
};

// NextAuth sends sign-in failures here as ?error=<code> (pages.error in src/lib/auth.ts)
const ERROR_MESSAGES: Record<string, string> = {
  OAuthAccountNotLinked: "That email is already linked to a different sign-in method.",
  AccessDenied: "Access was denied. Please try again.",
  Configuration: "Sign-in is misconfigured on the server. Check the auth environment variables.",
};
const DEFAULT_ERROR = "Something went wrong signing in. Please try again.";

const FEATURES = [
  { icon: AudioLines, title: "A real conversation", text: "Speak your answers. It listens, waits and replies." },
  { icon: MessagesSquare, title: "Follow-up questions", text: "Vague answers get probed, just like the real thing." },
  { icon: ChartNoAxesColumn, title: "A scored report", text: "Every score is backed by a quote from your answers." },
];

// Everything outside the Suspense boundary is static and prerendered, so it
// shows instantly. Only the sign-in options read the request (query string
// and session cookie); with Cache Components on, that has to happen inside a
// <Suspense> boundary.
export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="grid flex-1 lg:grid-cols-[1.05fr_1fr]">
      <ShowcasePanel />

      <section className="relative flex flex-col px-6 py-8 sm:px-10">
        <div className="flex items-center justify-between lg:justify-end">
          <Logo className="lg:hidden" />
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="font-heading text-5xl leading-[1.05]">Welcome back</h1>
          <p className="mt-3 text-muted-foreground">Sign in to start a mock interview or review your past reports.</p>

          <div className="mt-10">
            <Suspense fallback={<SignInOptionsSkeleton />}>
              <SignInOptions searchParams={props.searchParams} />
            </Suspense>
          </div>

          <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
            MockMate only reads your name, email and profile picture. Your interviews are private to your account.
          </p>
        </div>
      </section>
    </main>
  );
}

/** The left half: what MockMate is, shown on large screens */
function ShowcasePanel() {
  return (
    <aside className="relative hidden overflow-hidden bg-[oklch(0.27_0.045_185)] text-[oklch(0.96_0.012_180)] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      {/* Soft light from the top corner, so the panel isn't a flat slab */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_15%_0%,oklch(0.5_0.08_182/0.55),transparent_70%)]"
      />

      <Logo tone="inverse" className="relative" />

      <div className="relative max-w-lg">
        <h2 className="font-heading text-6xl leading-[1.02] xl:text-7xl">
          Rehearse the interview <em className="text-[oklch(0.85_0.09_178)]">before</em> it counts.
        </h2>
        <p className="mt-6 max-w-md text-lg text-[oklch(0.96_0.012_180/0.75)]">
          An AI interviewer that talks with you out loud, asks follow-ups and grades you honestly.
        </p>

        <figure className="mt-10 rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur-sm">
          <div className="flex items-center gap-4">
            <VoiceBars className="h-10 text-[oklch(0.85_0.09_178)]" />
            <span className="text-xs tracking-widest text-[oklch(0.96_0.012_180/0.6)] uppercase">Interviewer</span>
          </div>
          <blockquote className="mt-4 font-heading text-2xl leading-snug">
            &ldquo;You said you&apos;d cache it. How would you keep that cache from serving stale prices?&rdquo;
          </blockquote>
        </figure>
      </div>

      <ul className="relative grid gap-5 xl:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3 xl:flex-col xl:gap-2">
            <Icon className="mt-0.5 size-5 shrink-0 text-[oklch(0.85_0.09_178)]" />
            <div>
              <p className="text-sm font-medium">{title}</p>
              <p className="mt-0.5 text-sm text-[oklch(0.96_0.012_180/0.65)]">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

async function SignInOptions({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { callbackUrl, error } = await searchParams;
  const redirectTo = getSafeRedirect(callbackUrl);

  // Already signed in: skip the login screen
  if (await getSession()) {
    redirect(redirectTo);
  }

  const errorMessage = typeof error === "string" ? (ERROR_MESSAGES[error] ?? DEFAULT_ERROR) : null;

  return (
    <div className="grid gap-3">
      {errorMessage && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {errorMessage}
        </p>
      )}
      {signInProviders.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No sign-in providers are configured. Set GITHUB_ID/GITHUB_SECRET or GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET in
          web/.env.
        </p>
      ) : (
        signInProviders.map((provider) => (
          <SignInButton key={provider.id} provider={provider} callbackUrl={redirectTo} />
        ))
      )}
    </div>
  );
}

function SignInOptionsSkeleton() {
  return (
    <div className="grid gap-3">
      <Skeleton className="h-11 w-full rounded-xl" />
      <Skeleton className="h-11 w-full rounded-xl" />
    </div>
  );
}
