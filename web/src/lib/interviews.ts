import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { CreateInterviewInput } from "@/lib/schemas";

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
