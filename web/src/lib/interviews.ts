import { randomUUID } from "node:crypto";
import type { SessionStatus } from "@/generated/prisma/enums";
import { generateQuestionPlan, type PlanInput } from "@/lib/ai/question-plan";
import { prisma } from "@/lib/prisma";
import type { CreateInterviewInput, InterviewerNoteInput } from "@/lib/schemas";

// The data access layer for interviews. Every function takes the signed-in
// user's id and scopes its query by it, so "can this user see this row?" is
// answered in one place instead of being re-checked (or forgotten) per route.

/** The LiveKit room for an interview. The agent and the browser both join it by this name. */
export function roomNameFor(interviewId: string): string {
  return `interview_${interviewId}`;
}

/**
 * Creates an interview for `userId`.
 *
 * The room name contains the row's id, so the id has to exist before the
 * insert. Prisma's cuid() default is only generated inside create(), so we
 * pick the id ourselves (a random UUID) and save both in one atomic insert,
 * rather than inserting a placeholder and updating it afterwards.
 */
export function createInterview(userId: string, input: CreateInterviewInput) {
  const id = randomUUID();
  return prisma.interviewSession.create({
    data: { id, userId, roomName: roomNameFor(id), ...input },
    select: { id: true, roomName: true },
  });
}

/** The fields the dashboard list needs. Leaves out the large text columns. */
const summarySelect = {
  id: true,
  role: true,
  level: true,
  type: true,
  durationMin: true,
  status: true,
  startedAt: true,
  endedAt: true,
  createdAt: true,
  report: { select: { overallScore: true } },
} as const;

export type InterviewSummary = Awaited<ReturnType<typeof listInterviews>>[number];

/** The user's interviews, newest first */
export function listInterviews(userId: string, take = 50) {
  return prisma.interviewSession.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: summarySelect,
    take,
  });
}

/**
 * Everything the interviewer agent needs to run one interview, or null.
 *
 * The one function here that is *not* scoped by user: the agent has no user
 * session. Only call it from /api/internal/* routes, which check the shared
 * secret first. The agent learns the id from its dispatch metadata, which
 * only our token route writes.
 */
export async function getInterviewForAgent(id: string) {
  const interview = await prisma.interviewSession.findUnique({
    where: { id },
    select: {
      id: true,
      role: true,
      level: true,
      type: true,
      durationMin: true,
      jobDescription: true,
      resumeText: true,
      questionPlan: true,
      status: true,
      roomName: true,
      user: { select: { name: true } },
    },
  });
  if (!interview) return null;

  const { user, ...rest } = interview;
  // First name only: it's what an interviewer would call you
  const candidateName = user.name?.trim().split(/\s+/)[0] || null;
  return { ...rest, candidateName };
}

/**
 * Save one of the interviewer's private notes. Returns false if the
 * interview doesn't exist. Agent-only, like getInterviewForAgent.
 *
 * skipDuplicates makes a retried POST harmless: a note whose id is already
 * stored is left as it is.
 */
export async function saveInterviewerNote(sessionId: string, input: InterviewerNoteInput): Promise<boolean> {
  const exists = await prisma.interviewSession.findUnique({ where: { id: sessionId }, select: { id: true } });
  if (!exists) return false;

  await prisma.interviewerNote.createMany({ data: [{ ...input, sessionId }], skipDuplicates: true });
  return true;
}

/**
 * One interview, or null if it doesn't exist *or* belongs to someone else.
 * Callers answer both cases with a 404, so a stranger can't even learn that
 * an id exists (a 403 would confirm it).
 */
export function getInterview(userId: string, id: string) {
  return prisma.interviewSession.findFirst({
    where: { id, userId },
    omit: { questionPlan: true },
    include: { report: { select: { overallScore: true } } },
  });
}

// Plans being written right now, by interview id. Kept on globalThis (like the
// Prisma client) so dev hot reloads and separately bundled routes share one map.
const globalForPlans = globalThis as unknown as { planning?: Map<string, Promise<void>> };
const planning = (globalForPlans.planning ??= new Map());

/**
 * Makes sure the interview has a question plan, writing one if needed.
 *
 * A plan is written once, while the interview is CREATED; saving it moves
 * the interview to READY. The room page asks for it as soon as it opens (so
 * Claude works while you do the mic check), and the token route asks again
 * before letting you in. If the second request arrives while the first is
 * still writing, it waits for the same promise instead of paying for a
 * second plan.
 *
 * The map only dedupes within one server process. The status check in the
 * update is the real guard: a plan is only ever saved over CREATED, so two
 * processes racing can't overwrite a plan the agent has already read.
 */
export function ensureQuestionPlan(interview: PlanInput & { id: string; status: SessionStatus }): Promise<void> {
  if (interview.status !== "CREATED") return Promise.resolve();

  let pending = planning.get(interview.id);
  if (!pending) {
    pending = (async () => {
      const started = performance.now();
      const plan = await generateQuestionPlan(interview);
      await prisma.interviewSession.updateMany({
        where: { id: interview.id, status: "CREATED" },
        data: { questionPlan: plan, status: "READY" },
      });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      console.info(`question plan for ${interview.id}: ${plan.questions.length} questions in ${seconds}s`);
    })().finally(() => planning.delete(interview.id));
    planning.set(interview.id, pending);
  }
  return pending;
}
