import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  getInterview: vi.fn(),
  ensureQuestionPlan: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => (mocks.userId ? { user: { id: mocks.userId } } : null),
}));
vi.mock("@/lib/interviews", () => ({
  getInterview: mocks.getInterview,
  ensureQuestionPlan: mocks.ensureQuestionPlan,
}));

const { POST } = await import("./route");

const call = (id = "abc") =>
  POST(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  mocks.userId = "user-1";
  vi.clearAllMocks();
  mocks.ensureQuestionPlan.mockResolvedValue(undefined);
});

describe("POST /api/interviews/[id]/plan", () => {
  it("401s when signed out", async () => {
    mocks.userId = null;
    expect((await call()).status).toBe(401);
  });

  it("404s for someone else's interview", async () => {
    mocks.getInterview.mockResolvedValue(null);
    expect((await call("theirs")).status).toBe(404);
    expect(mocks.getInterview).toHaveBeenCalledWith("user-1", "theirs");
    expect(mocks.ensureQuestionPlan).not.toHaveBeenCalled();
  });

  it("409s for an interview that has already run", async () => {
    mocks.getInterview.mockResolvedValue({ id: "abc", status: "COMPLETED" });
    expect((await call()).status).toBe(409);
    expect(mocks.ensureQuestionPlan).not.toHaveBeenCalled();
  });

  it("writes the plan and answers without revealing it", async () => {
    const interview = { id: "abc", status: "CREATED" };
    mocks.getInterview.mockResolvedValue(interview);
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ready: true });
    expect(mocks.ensureQuestionPlan).toHaveBeenCalledWith(interview);
  });

  it("502s when Claude fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getInterview.mockResolvedValue({ id: "abc", status: "CREATED" });
    mocks.ensureQuestionPlan.mockRejectedValue(new Error("overloaded"));
    expect((await call()).status).toBe(502);
  });
});
