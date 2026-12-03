"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";
import { OptionGroup } from "@/components/interview/OptionGroup";
import { ResumeUpload, type ParsedResume } from "@/components/interview/ResumeUpload";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { InterviewType, JobRole, SeniorityLevel } from "@/generated/prisma/enums";
import {
  DURATION_OPTIONS,
  JOB_DESCRIPTION_MAX_CHARS,
  LEVEL_OPTIONS,
  ROLE_OPTIONS,
  TYPE_OPTIONS,
  type DurationMin,
} from "@/lib/interview-options";
import type { CreateInterviewBody } from "@/lib/schemas";

/**
 * The interview setup form. Submitting POSTs to /api/interviews, which
 * validates everything again with the same Zod schema, then moves on to the
 * mic check for the new interview.
 */
export function SetupForm() {
  const router = useRouter();
  const [role, setRole] = useState<JobRole>("FULLSTACK");
  const [level, setLevel] = useState<SeniorityLevel>("MID");
  const [type, setType] = useState<InterviewType>("TECHNICAL");
  const [durationMin, setDurationMin] = useState<DurationMin>(15);
  const [jobDescription, setJobDescription] = useState("");
  const [resume, setResume] = useState<ParsedResume | null>(null);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An async transition stays pending through router.push, so the button
  // keeps its spinner until the next page has actually loaded.
  const [pending, startTransition] = useTransition();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const body: CreateInterviewBody = {
      role,
      level,
      type,
      durationMin,
      jobDescription,
      resumeText: resume?.text,
    };

    startTransition(async () => {
      try {
        const response = await fetch("/api/interviews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.error ?? "Couldn't create the interview. Please try again.");
        }
        router.push(`/interviews/${data.id}/room`);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Couldn't create the interview.";
        setError(message);
        toast.error(message);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-10">
      <div className="grid gap-8 rounded-3xl border bg-card/50 p-6 sm:p-8">
        <OptionGroup
          name="role"
          legend="Role"
          options={ROLE_OPTIONS}
          value={role}
          onChange={setRole}
          className="sm:grid-cols-3"
        />
        <OptionGroup
          name="level"
          legend="Level"
          options={LEVEL_OPTIONS}
          value={level}
          onChange={setLevel}
          className="sm:grid-cols-3"
        />
        <OptionGroup
          name="type"
          legend="Interview type"
          options={TYPE_OPTIONS}
          value={type}
          onChange={setType}
          className="grid-cols-2 sm:grid-cols-4"
        />
        <OptionGroup
          name="durationMin"
          legend="Length"
          options={DURATION_OPTIONS}
          value={durationMin}
          onChange={setDurationMin}
          className="grid-cols-2 sm:grid-cols-4"
        />
      </div>

      <div className="grid gap-8 rounded-3xl border bg-card/50 p-6 sm:p-8">
        <div>
          <p className="text-sm font-medium">
            Make it yours <span className="font-normal text-muted-foreground">· optional</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            The interviewer uses these to ask about your actual experience and the job you want.
          </p>
        </div>

        <div className="grid gap-2">
          <div className="flex items-baseline justify-between gap-4">
            <Label htmlFor="jobDescription">Job description</Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {jobDescription.length.toLocaleString()} / {JOB_DESCRIPTION_MAX_CHARS.toLocaleString()}
            </span>
          </div>
          <Textarea
            id="jobDescription"
            value={jobDescription}
            onChange={(event) => setJobDescription(event.target.value)}
            maxLength={JOB_DESCRIPTION_MAX_CHARS}
            placeholder="Paste the job post to get tailored questions"
            className="max-h-80 min-h-32 rounded-xl px-3.5 py-3"
          />
        </div>

        <div className="grid gap-2">
          <p className="text-sm font-medium">Resume</p>
          <ResumeUpload onChange={setResume} onBusyChange={setResumeBusy} />
          <p className="text-xs text-muted-foreground">We keep the text only. The PDF itself is never stored.</p>
        </div>
      </div>

      <div className="flex flex-col-reverse items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Next: a quick mic check. Nothing starts until you say so.</p>
        )}
        <Button type="submit" size="lg" className="h-11 gap-2 rounded-xl px-5" disabled={pending || resumeBusy}>
          {pending ? <LoaderCircle className="animate-spin" /> : null}
          {pending ? "Creating…" : "Continue to mic check"}
          {!pending && <ArrowRight />}
        </Button>
      </div>
    </form>
  );
}
