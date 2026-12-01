import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_SECRET_HEADER, requireInternalAuth, secretsMatch } from "./internal-auth";

const SECRET = "a".repeat(64);

function request(secret?: string): Request {
  const headers = new Headers();
  if (secret !== undefined) {
    headers.set(INTERNAL_SECRET_HEADER, secret);
  }
  return new Request("http://localhost/api/internal/ping", { headers });
}

describe("secretsMatch", () => {
  it("accepts the exact secret", () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
  });

  it("rejects a different secret of the same length", () => {
    expect(secretsMatch("b".repeat(64), SECRET)).toBe(false);
  });

  it("rejects a prefix or a longer value without throwing", () => {
    expect(secretsMatch(SECRET.slice(0, 10), SECRET)).toBe(false);
    expect(secretsMatch(`${SECRET}x`, SECRET)).toBe(false);
  });

  it("rejects missing values, even when both are empty", () => {
    expect(secretsMatch(null, SECRET)).toBe(false);
    expect(secretsMatch("", SECRET)).toBe(false);
    expect(secretsMatch("", "")).toBe(false);
    expect(secretsMatch(SECRET, undefined)).toBe(false);
  });
});

describe("requireInternalAuth", () => {
  beforeEach(() => {
    vi.stubEnv("INTERNAL_API_SECRET", SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("lets a request with the right header through", () => {
    expect(requireInternalAuth(request(SECRET))).toBeNull();
  });

  it("returns 401 without the header", async () => {
    const response = requireInternalAuth(request());
    expect(response?.status).toBe(401);
    expect(await response?.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 401 for a wrong secret", () => {
    expect(requireInternalAuth(request("wrong"))?.status).toBe(401);
  });

  it("fails closed when INTERNAL_API_SECRET isn't configured", () => {
    vi.stubEnv("INTERNAL_API_SECRET", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(requireInternalAuth(request(""))?.status).toBe(401);
    expect(console.error).toHaveBeenCalled();
  });
});
