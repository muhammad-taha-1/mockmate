import { z } from "zod";
import { InterviewType, JobRole, NoteSignal, SeniorityLevel } from "@/generated/prisma/enums";
import { DURATIONS, JOB_DESCRIPTION_MAX_CHARS, RESUME_MAX_CHARS } from "@/lib/interview-options";

/** Optional free text: trimmed, length-capped, and "" (or whitespace) becomes undefined */
function optionalText(max: number, what: string) {
  return z
    .string()
    .trim()
    .max(max, { error: `${what} is too long (max ${max.toLocaleString("en-US")} characters).` })
    .optional()
    .transform((value) => value || undefined);
}

/**
 * The body of POST /api/interviews.
 *
 * Everything from the browser is untrusted, even from our own form, since
 * anyone can send a request with curl. Parsing (not just checking) means the
 * route gets back a typed object containing only these fields, so extra keys
 * like `userId` or `status` can't sneak through into the database write.
 */
export const createInterviewSchema = z.object({
  role: z.enum(JobRole),
  level: z.enum(SeniorityLevel),
  type: z.enum(InterviewType),
  durationMin: z.literal(DURATIONS, { error: `Duration must be one of ${DURATIONS.join(", ")} minutes.` }),
  jobDescription: optionalText(JOB_DESCRIPTION_MAX_CHARS, "The job description"),
  resumeText: optionalText(RESUME_MAX_CHARS, "The resume text"),
});

/** What the browser sends */
export type CreateInterviewBody = z.input<typeof createInterviewSchema>;
/** What the route gets after parsing */
export type CreateInterviewInput = z.output<typeof createInterviewSchema>;

/**
 * The body of POST /api/internal/sessions/[id]/notes, a private note the
 * interviewer took mid-interview (its save_note and give_hint tools).
 *
 * The agent makes up the note's `id`. It retries a POST that failed on the
 * network, and with the id the same note can't be saved twice.
 */
export const interviewerNoteSchema = z.object({
  id: z.string().regex(/^[\w-]{8,64}$/, { error: "The note id must be 8-64 letters, digits, - or _." }),
  questionIndex: z.int().min(0).max(50),
  note: z.string().trim().min(1).max(2000),
  signal: z.enum(NoteSignal).nullable().default(null),
  hintGiven: z.boolean().default(false),
});

export type InterviewerNoteInput = z.output<typeof interviewerNoteSchema>;
