import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { UserMenu } from "@/components/auth/UserMenu";
import { Logo } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession } from "@/lib/auth";

/**
 * The signed-in app: a header plus the page. The header frame is static and
 * prerenders; only the user menu (which reads the session cookie) streams in
 * behind a Suspense boundary, so {children} never waits on it.
 */
export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-6">
          <Link href="/" aria-label="MockMate home" className="rounded-lg">
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <Suspense fallback={<Skeleton className="h-8 w-36 rounded-full" />}>
              <HeaderUser />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-12 sm:py-16">{children}</main>
    </div>
  );
}

async function HeaderUser() {
  // The proxy already redirects signed-out users; checking again here keeps
  // the dashboard protected even if the proxy matcher changes.
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return (
    <UserMenu
      user={{
        name: session.user.name ?? null,
        email: session.user.email ?? null,
        image: session.user.image ?? null,
      }}
    />
  );
}
