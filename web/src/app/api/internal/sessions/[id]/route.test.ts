import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_SECRET_HEADER } from "@/lib/internal-auth";

const getInterviewForAgent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/interviews", () => ({ getInterviewForAgent }));

const { GET } = await import("./route");

const SECRET = "s".repeat(64);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function request(secret?: string) {
  const headers = new Headers();
  if (secret) headers.set(INTERNAL_SECRET_HEADER, secret);
  return new Request("http://localhost/api/internal/sessions/abc", { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("INTERNAL_API_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/internal/sessions/[id]", () => {
  it("401s without the shared secret, before reading the database", async () => {
    expect((await GET(request(), ctx("abc"))).status).toBe(401);
    expect((await GET(request("wrong"), ctx("abc"))).status).toBe(401);
    expect(getInterviewForAgent).not.toHaveBeenCalled();
  });

  it("404s for an unknown session", async () => {
    getInterviewForAgent.mockResolvedValue(null);
    expect((await GET(request(SECRET), ctx("nope"))).status).toBe(404);
  });

  it("returns the session config", async () => {
    getInterviewForAgent.mockResolvedValue({ id: "abc", role: "BACKEND" });
    const response = await GET(request(SECRET), ctx("abc"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ session: { id: "abc", role: "BACKEND" } });
    expect(getInterviewForAgent).toHaveBeenCalledWith("abc");
  });
});
