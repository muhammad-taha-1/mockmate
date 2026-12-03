import { ArrowRight, Clock3, FileText, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { VoiceBars } from "@/components/brand/VoiceBars";
import { InterviewCard } from "@/components/dashboard/InterviewCard";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession } from "@/lib/auth";
import { listInterviews } from "@/lib/interviews";
import { cn } from "@/lib/utils";

// The heading, the call to action and the section titles are static, so they
// prerender and show instantly. The greeting and the interview list read the
// session, so each streams in behind its own <Suspense> boundary.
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
          <Link
            href="/interviews/new"
            className={cn(buttonVariants({ size: "lg" }), "mt-8 h-11 gap-2 rounded-xl px-5")}
          >
            Set up an interview
            <ArrowRight />
          </Link>
        </div>
      </section>

      <section>
        <h2 className="font-heading text-3xl">Past interviews</h2>
        <div className="mt-5">
          <Suspense fallback={<InterviewListSkeleton />}>
            <InterviewList />
          </Suspense>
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

async function InterviewList() {
  const session = await getSession();
  // The layout redirects signed-out visitors; this only satisfies the types
  if (!session) return null;

  const interviews = await listInterviews(session.user.id);
  if (interviews.length === 0) {
    return <EmptyState />;
  }
  return (
    <ul className="grid gap-3">
      {interviews.map((interview) => (
        <li key={interview.id}>
          <InterviewCard interview={interview} />
        </li>
      ))}
    </ul>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
        <MessagesSquare className="size-5" />
      </span>
      <p className="mt-4 font-medium">No interviews yet</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        Your first mock interview takes 15 minutes. You&apos;ll get a scored report at the end.
      </p>
    </div>
  );
}

function InterviewListSkeleton() {
  return (
    <div className="grid gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-[74px] rounded-2xl" />
      ))}
    </div>
  );
}
