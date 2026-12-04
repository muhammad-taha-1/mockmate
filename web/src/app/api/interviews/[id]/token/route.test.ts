import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the route decides: who may get a token, for which interviews, and
// what happens when LiveKit isn't configured. Token contents are covered in
// src/lib/livekit.test.ts.
const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  getInterview: vi.fn(),
  createInterviewToken: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => (mocks.userId ? { user: { id: mocks.userId, name: "Ada Lovelace" } } : null),
}));
vi.mock("@/lib/interviews", () => ({ getInterview: mocks.getInterview }));
vi.mock("@/lib/livekit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/livekit")>()),
  createInterviewToken: mocks.createInterviewToken,
}));

const { POST } = await import("./route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const call = (id = "abc") => POST(new Request("http://localhost", { method: "POST" }), ctx(id));

beforeEach(() => {
  mocks.userId = "user-1";
  vi.clearAllMocks();
  vi.stubEnv("LIVEKIT_API_KEY", "devkey");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
  vi.stubEnv("NEXT_PUBLIC_LIVEKIT_URL", "ws://localhost:7880");
  mocks.createInterviewToken.mockResolvedValue("signed.jwt");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/interviews/[id]/token", () => {
  it("401s when signed out", async () => {
    mocks.userId = null;
    expect((await call()).status).toBe(401);
    expect(mocks.createInterviewToken).not.toHaveBeenCalled();
  });

  it("404s for someone else's interview, checking ownership with the session user", async () => {
    mocks.getInterview.mockResolvedValue(null);
    expect((await call("theirs")).status).toBe(404);
    expect(mocks.getInterview).toHaveBeenCalledWith("user-1", "theirs");
    expect(mocks.createInterviewToken).not.toHaveBeenCalled();
  });

  it("409s for an interview that has already run", async () => {
    mocks.getInterview.mockResolvedValue({ id: "abc", roomName: "interview_abc", status: "COMPLETED" });
    expect((await call()).status).toBe(409);
    expect(mocks.createInterviewToken).not.toHaveBeenCalled();
  });

  it("503s when LiveKit isn't configured", async () => {
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getInterview.mockResolvedValue({ id: "abc", roomName: "interview_abc", status: "CREATED" });
    expect((await call()).status).toBe(503);
  });

  it("returns a token for the interview's own room, uncached", async () => {
    mocks.getInterview.mockResolvedValue({ id: "abc", roomName: "interview_abc", status: "READY" });
    const response = await call();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ serverUrl: "ws://localhost:7880", participantToken: "signed.jwt" });
    expect(mocks.createInterviewToken).toHaveBeenCalledWith({
      apiKey: "devkey",
      apiSecret: "secret",
      userId: "user-1",
      userName: "Ada Lovelace",
      interviewId: "abc",
      roomName: "interview_abc",
    });
  });
});
