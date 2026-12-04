import { TokenVerifier } from "livekit-server-sdk";
import { describe, expect, it } from "vitest";
import { AGENT_NAME, createInterviewToken } from "./livekit";

const KEY = "devkey";
const SECRET = "a-test-secret-that-is-at-least-32-chars-long";

const input = {
  apiKey: KEY,
  apiSecret: SECRET,
  userId: "user-1",
  userName: "Ada Lovelace",
  interviewId: "abc",
  roomName: "interview_abc",
};

describe("createInterviewToken", () => {
  it("signs a token LiveKit accepts, scoped to one room", async () => {
    const claims = await new TokenVerifier(KEY, SECRET).verify(await createInterviewToken(input));

    expect(claims.sub).toBe("user-1"); // the participant identity
    expect(claims.name).toBe("Ada Lovelace");
    expect(claims.video).toMatchObject({
      room: "interview_abc",
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true, // the pre-connect audio buffer travels as a data byte stream
    });
  });

  it("dispatches the interviewer with the session id as metadata", async () => {
    const claims = await new TokenVerifier(KEY, SECRET).verify(await createInterviewToken(input));
    const agents = claims.roomConfig?.agents ?? [];

    expect(agents).toHaveLength(1);
    expect(agents[0].agentName).toBe(AGENT_NAME);
    expect(JSON.parse(agents[0].metadata)).toEqual({ sessionId: "abc" });
  });

  it("expires in 15 minutes", async () => {
    const claims = await new TokenVerifier(KEY, SECRET).verify(await createInterviewToken(input));
    expect(claims.exp! - claims.nbf!).toBe(15 * 60);
  });

  it("is rejected when signed with a different secret", async () => {
    const forged = await createInterviewToken({ ...input, apiSecret: "someone-elses-secret-also-32-chars-long" });
    await expect(new TokenVerifier(KEY, SECRET).verify(forged)).rejects.toThrow();
  });
});
