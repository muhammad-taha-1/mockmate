import { ArrowRight, Clock3, FileText, MessagesSquare } from "lucide-react";
import { Suspense } from "react";
import { VoiceBars } from "@/components/brand/VoiceBars";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession } from "@/lib/auth";

// Phase 3 placeholder: the real start flow and the interview list arrive in
// Phase 4, which replaces the disabled button and the empty state below.
export default function DashboardPage() {
  return (
    <div className="grid gap-12">
      <section>
        <Suspense fallback={<Skeleton className="h-14 w-80 max-w-full" />}>
          <Greeting />
        </Suspense>
        <p className="mt-3 max-w-xl text-lg text-muted-foreground">
          Practice out loud with an interviewer who listens, follows up and tells you how you did.
        </p>
      </section>

      <section className="relative overflow-hidden rounded-3xl border bg-card p-8 shadow-sm sm:p-10">
        <VoiceBars className="pointer-events-none absolute top-1/2 right-10 hidden h-28 -translate-y-1/2 text-primary/25 md:flex" />
        <div className="relative max-w-md">
          <Badge variant="secondary" className="mb-4">
            Coming in the next build step
          </Badge>
          <h2 className="font-heading text-4xl leading-tight">Start a mock interview</h2>
          <p className="mt-3 text-muted-foreground">
            Pick a role, a level and a format. Paste a job post if you want questions tailored to it.
          </p>
          <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <li className="flex items-center gap-2">
              <Clock3 className="size-4 text-primary" /> 10–30 minutes
            </li>
            <li className="flex items-center gap-2">
              <MessagesSquare className="size-4 text-primary" /> Voice only
            </li>
            <li className="flex items-center gap-2">
              <FileText className="size-4 text-primary" /> Scored report
            </li>
          </ul>
          <Button size="lg" className="mt-8 h-11 gap-2 rounded-xl px-5" disabled>
            Set up an interview
            <ArrowRight />
          </Button>
        </div>
      </section>

      <section>
        <h2 className="font-heading text-3xl">Past interviews</h2>
        <div className="mt-5 flex flex-col items-center rounded-3xl border border-dashed px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <MessagesSquare className="size-5" />
          </span>
          <p className="mt-4 font-medium">No interviews yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Your first mock interview takes 15 minutes. You&apos;ll get a scored report at the end.
          </p>
        </div>
      </section>
    </div>
  );
}

async function Greeting() {
  const session = await getSession();
  const firstName = session?.user.name?.split(" ")[0];
  return (
    <h1 className="font-heading text-5xl leading-[1.05] sm:text-6xl">
      {firstName ? (
        <>
          Good to see you, <em className="text-primary">{firstName}</em>.
        </>
      ) : (
        "Good to see you."
      )}
    </h1>
  );
}
