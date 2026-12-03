import { beforeEach, describe, expect, it, vi } from "vitest";

// The routes' collaborators are mocked: these tests cover what the route
// itself decides (auth, validation, status codes), not Prisma or NextAuth.
const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  createInterview: vi.fn(),
  listInterviews: vi.fn(),
  getInterview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => (mocks.userId ? { user: { id: mocks.userId } } : null),
}));
vi.mock("@/lib/interviews", () => ({
  createInterview: mocks.createInterview,
  listInterviews: mocks.listInterviews,
  getInterview: mocks.getInterview,
}));

const { GET: list, POST: create } = await import("./route");
const { GET: getOne } = await import("./[id]/route");

const validBody = { role: "FRONTEND", level: "JUNIOR", type: "BEHAVIORAL", durationMin: 10 };

function post(body: unknown) {
  return new Request("http://localhost/api/interviews", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.userId = "user-1";
  vi.clearAllMocks();
});

describe("POST /api/interviews", () => {
  it("401s when signed out, without touching the database", async () => {
    mocks.userId = null;
    const response = await create(post(validBody));
    expect(response.status).toBe(401);
    expect(mocks.createInterview).not.toHaveBeenCalled();
  });

  it("400s on a body that isn't JSON", async () => {
    const response = await create(post("{not json"));
    expect(response.status).toBe(400);
  });

  it("400s with a readable message and per-field errors on invalid settings", async () => {
    const response = await create(post({ ...validBody, durationMin: 45 }));
    const data = await response.json();
    expect(response.status).toBe(400);
    expect(data.error).toMatch(/Duration must be one of/);
    expect(data.fieldErrors).toHaveProperty("durationMin");
    expect(mocks.createInterview).not.toHaveBeenCalled();
  });

  it("creates the interview for the signed-in user only", async () => {
    mocks.createInterview.mockResolvedValue({ id: "abc", roomName: "interview_abc" });
    const response = await create(post({ ...validBody, userId: "someone-else" }));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "abc", roomName: "interview_abc" });
    expect(mocks.createInterview).toHaveBeenCalledWith("user-1", {
      ...validBody,
      jobDescription: undefined,
      resumeText: undefined,
    });
  });
});

describe("GET /api/interviews", () => {
  it("401s when signed out", async () => {
    mocks.userId = null;
    expect((await list()).status).toBe(401);
  });

  it("lists the signed-in user's interviews", async () => {
    mocks.listInterviews.mockResolvedValue([{ id: "abc" }]);
    const response = await list();
    expect(await response.json()).toEqual({ interviews: [{ id: "abc" }] });
    expect(mocks.listInterviews).toHaveBeenCalledWith("user-1");
  });
});

describe("GET /api/interviews/[id]", () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("404s when the interview isn't the user's (or doesn't exist)", async () => {
    mocks.getInterview.mockResolvedValue(null);
    const response = await getOne(new Request("http://localhost"), ctx("theirs"));
    expect(response.status).toBe(404);
    expect(mocks.getInterview).toHaveBeenCalledWith("user-1", "theirs");
  });

  it("returns the user's own interview", async () => {
    mocks.getInterview.mockResolvedValue({ id: "mine" });
    const response = await getOne(new Request("http://localhost"), ctx("mine"));
    expect(await response.json()).toEqual({ interview: { id: "mine" } });
  });
});
