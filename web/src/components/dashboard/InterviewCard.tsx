import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { canStart, interviewTitle, STATUS_LABELS, typeLabel } from "@/lib/interview-options";
import type { InterviewSummary } from "@/lib/interviews";
import { cn } from "@/lib/utils";

/** How long it actually ran, or the planned length if it hasn't run */
function durationText(interview: InterviewSummary): string {
  if (interview.startedAt && interview.endedAt) {
    const minutes = Math.max(1, Math.round((interview.endedAt.getTime() - interview.startedAt.getTime()) / 60_000));
    return `${minutes} min`;
  }
  return `${interview.durationMin} min`;
}

/**
 * Where a row leads. Unstarted interviews go to the mic check. The report
 * page arrives in Phase 11; until then other rows aren't links.
 */
function hrefFor(interview: InterviewSummary): string | null {
  return canStart(interview.status) ? `/interviews/${interview.id}/room` : null;
}

export function InterviewCard({ interview }: { interview: InterviewSummary }) {
  const href = hrefFor(interview);
  const score = interview.report?.overallScore;

  const body = (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{interviewTitle(interview)}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {typeLabel(interview.type)} · {durationText(interview)} ·{" "}
          <time dateTime={interview.createdAt.toISOString()}>{format(interview.createdAt, "MMM d, yyyy")}</time>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {score !== undefined ? (
          <span
            className="flex size-11 items-center justify-center rounded-xl bg-accent font-heading text-2xl text-accent-foreground"
            title="Overall score"
          >
            {Math.round(score)}
          </span>
        ) : (
          <Badge variant={interview.status === "ERROR" ? "destructive" : "secondary"}>
            {STATUS_LABELS[interview.status]}
          </Badge>
        )}
        {href && (
          <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        )}
      </div>
    </>
  );

  const className = "flex items-center gap-4 rounded-2xl border bg-card px-5 py-4";
  return href ? (
    <Link
      href={href}
      className={cn(
        className,
        "group transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
