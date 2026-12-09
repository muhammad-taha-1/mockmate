import { ArrowLeft, FileText, Link2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PreInterview } from "@/components/interview/PreInterview";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession } from "@/lib/auth";
import { canStart, interviewTitle, STATUS_LABELS, typeLabel } from "@/lib/interview-options";
import { getInterview } from "@/lib/interviews";

export const metadata: Metadata = {
  title: "Interview room · MockMate",
};

// The interview id is only known per request (no generateStaticParams), so
// with Cache Components everything that reads it sits inside <Suspense>. The
// back link outside it prerenders as part of the static shell.
export default function RoomPage({ params }: PageProps<"/interviews/[id]/room">) {
  return (
    <div className="mx-auto max-w-2xl">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Dashboard
      </Link>
      <Suspense fallback={<RoomSkeleton />}>
        <Room params={params} />
      </Suspense>
    </div>
  );
}

async function Room({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, session] = await Promise.all([params, getSession()]);
  if (!session) redirect("/login");

  // Ownership is checked inside getInterview: someone else's id is a 404
  const interview = await getInterview(session.user.id, id);
  if (!interview) notFound();

  return (
    <>
      <p className="mt-6 text-sm font-medium tracking-wide text-primary uppercase">Interview room</p>
      <h1 className="mt-2 font-heading text-5xl leading-[1.05]">{interviewTitle(interview)}</h1>
      <div className="mt-4 flex flex-wrap gap-2">
        <Badge variant="secondary">{typeLabel(interview.type)}</Badge>
        <Badge variant="secondary">{interview.durationMin} min</Badge>
        {interview.jobDescription && (
          <Badge variant="outline">
            <Link2 /> Job post added
          </Badge>
        )}
        {interview.resumeText && (
          <Badge variant="outline">
            <FileText /> Resume added
          </Badge>
        )}
      </div>

      <div className="mt-10">
        {canStart(interview.status) ? (
          <PreInterview interviewId={interview.id} planReady={interview.status === "READY"} />
        ) : (
          <div className="rounded-2xl border bg-card p-6">
            <p className="font-medium">This interview is {STATUS_LABELS[interview.status].toLowerCase()}.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Each interview runs once. Set up a new one to practice again.
            </p>
            <Link href="/interviews/new" className={buttonVariants({ className: "mt-5 h-10 rounded-xl px-4" })}>
              Set up a new interview
            </Link>
          </div>
        )}
      </div>
    </>
  );
}

function RoomSkeleton() {
  return (
    <div className="mt-6">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="mt-3 h-12 w-72 max-w-full" />
      <Skeleton className="mt-4 h-5 w-48" />
      <Skeleton className="mt-10 h-44 rounded-2xl" />
    </div>
  );
}
