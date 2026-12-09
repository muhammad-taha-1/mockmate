import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  buildPlanPrompt,
  generateQuestionPlan,
  MAX_FOLLOW_UPS,
  normalizePlan,
  PlanGenerationError,
  planShape,
  PLANNER_MODEL,
  type PlanInput,
  type PlannedQuestion,
} from "./question-plan";

const input = (overrides: Partial<PlanInput> = {}): PlanInput => ({
  role: "BACKEND",
  level: "MID",
  type: "TECHNICAL",
  durationMin: 15,
  jobDescription: null,
  resumeText: null,
  ...overrides,
});

const q = (overrides: Partial<PlannedQuestion> = {}): PlannedQuestion => ({
  index: 0,
  question: "How would you cache this?",
  category: "technical",
  whatGoodLooksLike: "Mentions invalidation.",
  followUps: ["What happens on a cache miss?"],
  hint: "Think about stale data.",
  targetMinutes: 3,
  ...overrides,
});

describe("planShape", () => {
  it("fits intro + 4 questions + closing into 15 minutes", () => {
    expect(planShape(input())).toEqual({ mainQuestions: 4, resumeQuestions: 0, coreMinutes: 12 });
  });

  it("scales with the duration, capped", () => {
    expect(planShape(input({ durationMin: 10 })).mainQuestions).toBe(2);
    expect(planShape(input({ durationMin: 20 })).mainQuestions).toBe(5);
    expect(planShape(input({ durationMin: 30 })).mainQuestions).toBe(8);
  });

  it("gives system design a few big problems instead of many small ones", () => {
    expect(planShape(input({ type: "SYSTEM_DESIGN", durationMin: 15 })).mainQuestions).toBe(2);
    expect(planShape(input({ type: "SYSTEM_DESIGN", durationMin: 30 })).mainQuestions).toBe(3);
  });

  it("asks about the resume only when there is one, more in longer interviews", () => {
    expect(planShape(input({ resumeText: "   " })).resumeQuestions).toBe(0);
    expect(planShape(input({ resumeText: "DocuMind" })).resumeQuestions).toBe(1);
    expect(planShape(input({ resumeText: "DocuMind", durationMin: 20 })).resumeQuestions).toBe(2);
  });
});

describe("buildPlanPrompt", () => {
  it("states the interview, the question count and the timing", () => {
    const prompt = buildPlanPrompt(input());
    expect(prompt).toContain("15-minute mock interview for a mid backend engineer");
    expect(prompt).toContain("Write 6 questions: the intro, 4 main questions, then the closing.");
    expect(prompt).toContain("no job post or resume");
  });

  it("wraps the job post and resume in tags and asks for resume questions", () => {
    const prompt = buildPlanPrompt(input({ jobDescription: "Kafka, Go", resumeText: "Built TitanVoice" }));
    expect(prompt).toContain("<job_post>\nKafka, Go\n</job_post>");
    expect(prompt).toContain("<resume>\nBuilt TitanVoice\n</resume>");
    expect(prompt).toContain('1 of the main questions have category "resume"');
    expect(prompt).toContain("At least half of the technical");
    expect(prompt).not.toContain("no job post or resume");
  });
});

describe("normalizePlan", () => {
  it("renumbers, trims follow-ups and moves the closing to the end", () => {
    const plan = normalizePlan(
      {
        questions: [
          q({ index: 7, category: "closing", question: "Any questions for me?" }),
          q({ index: 3, category: "intro", question: "  Tell me about yourself.  " }),
          q({ index: 9, followUps: ["a", " ", "b", "c", "d"] }),
        ],
      },
      15,
    );
    expect(plan.questions.map((x) => [x.index, x.category])).toEqual([
      [0, "intro"],
      [1, "technical"],
      [2, "closing"],
    ]);
    expect(plan.questions[0].question).toBe("Tell me about yourself.");
    expect(plan.questions[1].followUps).toEqual(["a", "b", "c"].slice(0, MAX_FOLLOW_UPS));
  });

  it("adds a closing question when the model left it out, and keeps only one", () => {
    expect(normalizePlan({ questions: [q()] }, 15).questions.at(-1)?.category).toBe("closing");
    const twice = normalizePlan(
      { questions: [q(), q({ category: "closing" }), q({ category: "closing", question: "Second?" })] },
      15,
    );
    expect(twice.questions.filter((x) => x.category === "closing")).toHaveLength(1);
  });

  it("keeps the minutes sensible", () => {
    const plan = normalizePlan({ questions: [q({ targetMinutes: 0 }), q({ targetMinutes: 99 })] }, 15);
    expect(plan.questions.map((x) => x.targetMinutes).slice(0, 2)).toEqual([0.5, 15]);
  });

  it("rejects a plan with nothing to ask", () => {
    expect(() => normalizePlan({ questions: [q({ question: " " }), q({ category: "closing" })] }, 15)).toThrow();
  });
});

/** A fake Anthropic client whose beta.messages.parse resolves to `response` */
function fakeClient(response: object) {
  const parse = vi.fn().mockResolvedValue(response);
  return { client: { beta: { messages: { parse } } } as unknown as Anthropic, parse };
}

describe("generateQuestionPlan", () => {
  it("asks Sonnet for structured output and returns the normalized plan", async () => {
    const { client, parse } = fakeClient({
      stop_reason: "end_turn",
      parsed_output: { questions: [q({ category: "intro" }), q(), q({ category: "closing" })] },
    });
    const plan = await generateQuestionPlan(input(), client);

    expect(plan.questions.map((x) => x.index)).toEqual([0, 1, 2]);
    const params = parse.mock.calls[0][0];
    expect(params.model).toBe(PLANNER_MODEL);
    expect(params.output_config.format.type).toBe("json_schema");
    expect(params.fallbacks).toBe("default");
  });

  it("throws on a refusal or an empty reply", async () => {
    const refused = fakeClient({ stop_reason: "refusal", stop_details: { category: "cyber" }, parsed_output: null });
    await expect(generateQuestionPlan(input(), refused.client)).rejects.toThrow(PlanGenerationError);

    const cutOff = fakeClient({ stop_reason: "max_tokens", parsed_output: null });
    await expect(generateQuestionPlan(input(), cutOff.client)).rejects.toThrow(/max_tokens/);
  });
});
