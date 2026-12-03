import { z } from "zod";
import { InterviewType, JobRole, SeniorityLevel } from "@/generated/prisma/enums";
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
