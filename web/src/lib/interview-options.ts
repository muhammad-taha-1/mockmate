// The choices on the setup form, their display labels and the input limits.
// Shared by the browser (what to show, fast feedback) and the server (what to
// accept). Keep it free of server imports so client components can use it:
// generated/prisma/enums is plain constants, safe in the browser.

import { InterviewType, JobRole, SeniorityLevel, type SessionStatus } from "@/generated/prisma/enums";

export const DURATIONS = [10, 15, 20, 30] as const;
export type DurationMin = (typeof DURATIONS)[number];

export const JOB_DESCRIPTION_MAX_CHARS = 10_000;
/** Resume text is capped so it can't crowd out the rest of the interviewer's prompt */
export const RESUME_MAX_CHARS = 15_000;
export const RESUME_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export type Option<T extends string | number> = { value: T; label: string; hint?: string };

// Records keyed by the Prisma enum make TypeScript flag a missing label if a
// value is ever added to the schema.
const ROLE_LABELS: Record<JobRole, Omit<Option<JobRole>, "value">> = {
  FRONTEND: { label: "Frontend", hint: "UI, browsers, React" },
  BACKEND: { label: "Backend", hint: "APIs, data, services" },
  FULLSTACK: { label: "Fullstack", hint: "A bit of everything" },
};

const LEVEL_LABELS: Record<SeniorityLevel, Omit<Option<SeniorityLevel>, "value">> = {
  JUNIOR: { label: "Junior", hint: "0–2 years" },
  MID: { label: "Mid-level", hint: "2–5 years" },
  SENIOR: { label: "Senior", hint: "5+ years" },
};

const TYPE_LABELS: Record<InterviewType, Omit<Option<InterviewType>, "value">> = {
  TECHNICAL: { label: "Technical", hint: "Concepts and trade-offs" },
  BEHAVIORAL: { label: "Behavioral", hint: "Stories from your work" },
  SYSTEM_DESIGN: { label: "System design", hint: "Design something big" },
  MIXED: { label: "Mixed", hint: "A bit of each" },
};

function toOptions<T extends string>(values: Record<string, T>, labels: Record<T, Omit<Option<T>, "value">>) {
  return Object.values(values).map((value) => ({ value, ...labels[value] }));
}

export const ROLE_OPTIONS: Option<JobRole>[] = toOptions(JobRole, ROLE_LABELS);
export const LEVEL_OPTIONS: Option<SeniorityLevel>[] = toOptions(SeniorityLevel, LEVEL_LABELS);
export const TYPE_OPTIONS: Option<InterviewType>[] = toOptions(InterviewType, TYPE_LABELS);
export const DURATION_OPTIONS: Option<DurationMin>[] = DURATIONS.map((value) => ({ value, label: `${value} min` }));

export const roleLabel = (role: JobRole) => ROLE_LABELS[role].label;
export const levelLabel = (level: SeniorityLevel) => LEVEL_LABELS[level].label;
export const typeLabel = (type: InterviewType) => TYPE_LABELS[type].label;

/** "Senior Backend" */
export function interviewTitle(interview: { role: JobRole; level: SeniorityLevel }): string {
  return `${levelLabel(interview.level)} ${roleLabel(interview.role)}`;
}

export const STATUS_LABELS: Record<SessionStatus, string> = {
  CREATED: "Not started",
  READY: "Not started",
  IN_PROGRESS: "In progress",
  COMPLETED: "Finished",
  GRADING: "Grading",
  GRADED: "Graded",
  ERROR: "Didn't finish",
};

/** Interviews that haven't been joined yet, so the mic check / room can still open */
export function canStart(status: SessionStatus): boolean {
  return status === "CREATED" || status === "READY";
}
