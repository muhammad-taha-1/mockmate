import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_SECRET_HEADER } from "@/lib/internal-auth";

const saveInterviewerNote = vi.hoisted(() => vi.fn());
vi.mock("@/lib/interviews", () => ({ saveInterviewerNote }));

const { POST } = await import("./route");

const SECRET = "s".repeat(64);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function request(body: unknown, secret: string | null = SECRET) {
  const headers = new Headers({ "content-type": "application/json" });
  if (secret) headers.set(INTERNAL_SECRET_HEADER, secret);
  return new Request("http://localhost/api/internal/sessions/abc/notes", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const NOTE = { id: "note_0123abcd", questionIndex: 1, note: "Clear on idempotency keys", signal: "STRONG" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("INTERNAL_API_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/internal/sessions/[id]/notes", () => {
  it("401s without the shared secret, before touching the database", async () => {
    expect((await POST(request(NOTE, null), ctx("abc"))).status).toBe(401);
    expect((await POST(request(NOTE, "wrong"), ctx("abc"))).status).toBe(401);
    expect(saveInterviewerNote).not.toHaveBeenCalled();
  });

  it("400s on a body that isn't JSON or isn't a note", async () => {
    expect((await POST(request("{nope"), ctx("abc"))).status).toBe(400);
    expect((await POST(request({ ...NOTE, signal: "AMAZING" }), ctx("abc"))).status).toBe(400);
    expect((await POST(request({ ...NOTE, note: "   " }), ctx("abc"))).status).toBe(400);
    expect((await POST(request({ ...NOTE, id: "x" }), ctx("abc"))).status).toBe(400);
    expect(saveInterviewerNote).not.toHaveBeenCalled();
  });

  it("404s for an unknown session", async () => {
    saveInterviewerNote.mockResolvedValue(false);
    expect((await POST(request(NOTE), ctx("nope"))).status).toBe(404);
  });

  it("saves the note with defaults filled in", async () => {
    saveInterviewerNote.mockResolvedValue(true);
    const response = await POST(request({ id: "hint_0123abcd", questionIndex: 0, note: "Gave the hint" }), ctx("abc"));
    expect(response.status).toBe(201);
    expect(saveInterviewerNote).toHaveBeenCalledWith("abc", {
      id: "hint_0123abcd",
      questionIndex: 0,
      note: "Gave the hint",
      signal: null,
      hintGiven: false,
    });
  });
});
