import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";

/** The name the Python worker registers under (agent/src/mockmate_agent/main.py). */
export const AGENT_NAME = "interviewer";

/**
 * How long the browser has to *join* with the token. LiveKit only checks
 * expiry when a participant connects; once you're in the room the server
 * hands the client fresh tokens itself, so a 30-minute interview doesn't get
 * cut off at minute 15.
 */
export const TOKEN_TTL = "15m";

/** What the agent receives as its job metadata. Parsed by models.JobMetadata in the agent. */
export type DispatchMetadata = { sessionId: string };

type InterviewTokenInput = {
  apiKey: string;
  apiSecret: string;
  /** Becomes the participant identity: the agent and the logs see who joined */
  userId: string;
  userName?: string | null;
  interviewId: string;
  roomName: string;
};

/**
 * Signs a join token for one interview room.
 *
 * The token is a JWT the browser shows LiveKit. LiveKit checks its signature
 * with the same API secret, so nothing in it can be edited client-side: the
 * room, the permissions, and which agent gets sent in.
 *
 * That last part is the room configuration. When the first participant joins
 * a room that doesn't exist yet, LiveKit creates it with this configuration,
 * which dispatches our "interviewer" worker with `{ sessionId }` as metadata.
 * Our worker registers with an agent name, which turns on *explicit
 * dispatch*: it never joins a room unless a token (or the API) asks for it.
 */
export async function createInterviewToken(input: InterviewTokenInput): Promise<string> {
  const token = new AccessToken(input.apiKey, input.apiSecret, {
    identity: input.userId,
    name: input.userName ?? undefined,
    ttl: TOKEN_TTL,
  });

  token.addGrant({
    room: input.roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    // Needed even though there's no chat: the pre-connect audio buffer (what
    // you said while the agent was joining) reaches the agent as a byte
    // stream over the data channel. Without this grant it's silently dropped.
    canPublishData: true,
  });

  const metadata: DispatchMetadata = { sessionId: input.interviewId };
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: AGENT_NAME, metadata: JSON.stringify(metadata) })],
  });

  return token.toJwt();
}

/** LiveKit settings from the environment, or null if any are missing. */
export function livekitConfig() {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
  if (!apiKey || !apiSecret || !serverUrl) return null;
  return { apiKey, apiSecret, serverUrl };
}
