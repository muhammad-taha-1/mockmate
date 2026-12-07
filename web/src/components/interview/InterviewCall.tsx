"use client";

import {
  BarVisualizer,
  RoomAudioRenderer,
  useAgent,
  useAudioPlayback,
  useSession,
  useTrackToggle,
} from "@livekit/components-react";
import { ConnectionState, Room, Track, TokenSource, type TokenSourceResponseObject } from "livekit-client";
import { Mic, MicOff, PhoneOff, RotateCcw, Volume2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { CaptionsToggle, LiveCaptions, useCaptionsPreference } from "@/components/interview/LiveCaptions";
import { MIC_PROCESSING } from "@/components/interview/MicCheck";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** How long to wait for the interviewer to join before showing an error */
const AGENT_JOIN_TIMEOUT_MS = 20_000;

/**
 * The live call: joins the interview's LiveKit room, publishes your mic and
 * plays the interviewer's voice.
 *
 *   browser ──POST /api/interviews/[id]/token──▶ Next.js   (signed JWT + dispatch)
 *      │
 *      └──── WebRTC (audio both ways) ────▶ LiveKit server ◀──── Python agent
 *                                                │  dispatches "interviewer"
 *                                                └──────────────────▲
 *
 * Mounted only after "Start interview" is clicked, so connecting happens once
 * per mount. To retry, the parent remounts it with a new `key`.
 */
export function InterviewCall({
  interviewId,
  deviceId,
  onRetry,
}: {
  interviewId: string;
  deviceId: string | null;
  onRetry: () => void;
}) {
  // One Room per call. The capture defaults apply when the mic is published:
  // the device you picked in the mic check, with the same processing it used.
  // `ideal` (not `exact`) falls back to the default mic if that one's gone.
  const [room] = useState(
    () =>
      new Room({
        audioCaptureDefaults: { ...MIC_PROCESSING, deviceId: deviceId ? { ideal: deviceId } : undefined },
      }),
  );

  // Where useSession gets its credentials. Our route decides the room and the
  // agent from the interview id; the browser has no say in either.
  const tokenSource = useMemo(
    () =>
      TokenSource.custom(async () => {
        const response = await fetch(`/api/interviews/${interviewId}/token`, { method: "POST" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new CallError(data.error ?? "Couldn't start the interview.");
        return data as TokenSourceResponseObject;
      }),
    [interviewId],
  );

  const session = useSession(tokenSource, { room, agentConnectTimeoutMilliseconds: AGENT_JOIN_TIMEOUT_MS });
  const agent = useAgent(session);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const captions = useCaptionsPreference();
  // Has the interviewer joined at least once? Set during render (React's
  // "adjust state when a value changes" pattern) rather than in an effect.
  const [wasLive, setWasLive] = useState(false);
  if (agent.isConnected && !wasLive) setWasLive(true);

  // useEffectEvent: these read the latest `session` without being effect
  // dependencies. session.start's identity changes as the agent's state
  // changes, and depending on it would disconnect and reconnect each time.
  const connect = useEffectEvent((signal: AbortSignal) =>
    // The default mic options, plus the pre-connect buffer: what you say
    // while the agent is still joining is recorded and handed to it once it
    // arrives, instead of being lost.
    session.start({ signal, tracks: { microphone: { enabled: true, publishOptions: { preConnectBuffer: true } } } }),
  );
  const disconnect = useEffectEvent(() => session.end());

  useEffect(() => {
    const controller = new AbortController();
    connect(controller.signal).catch((cause: unknown) => {
      if (controller.signal.aborted) return; // we left on purpose
      setError(cause instanceof CallError ? cause.message : "Couldn't connect to the interview.");
    });
    // Leaving the page (or React's dev-mode double mount) hangs up
    return () => {
      controller.abort();
      void disconnect();
    };
  }, []);

  async function hangUp() {
    setEnded(true);
    await session.end();
  }

  if (ended) {
    return (
      <Panel title="Interview ended" body="Thanks for practicing. Your feedback report arrives in a later build step.">
        <Link href="/" className={buttonVariants({ className: "h-10 rounded-xl px-4" })}>
          Back to dashboard
        </Link>
      </Panel>
    );
  }

  // The agent never joined (worker not running, or it crashed on startup),
  // or the room connection itself failed
  if (agent.state === "failed" || error) {
    return (
      <Panel
        title="Couldn't reach your interviewer"
        body={
          error ?? "The interviewer didn't join. Check that the agent is running (npm run dev:agent), then try again."
        }
        tone="error"
      >
        <Button type="button" className="h-10 gap-2 rounded-xl px-4" onClick={onRetry}>
          <RotateCcw /> Try again
        </Button>
      </Panel>
    );
  }

  // The connection dropped after the call was up (network gone, server
  // restarted). The room starts out "disconnected" too, so only count it once
  // the interviewer has actually been heard from.
  if (wasLive && session.connectionState === ConnectionState.Disconnected) {
    return (
      <Panel
        title="The call dropped"
        body="The connection to the interview was lost. You can rejoin to pick it back up."
        tone="error"
      >
        <Button type="button" className="h-10 gap-2 rounded-xl px-4" onClick={onRetry}>
          <RotateCcw /> Rejoin
        </Button>
      </Panel>
    );
  }

  return (
    <div className="rounded-2xl border bg-card p-5 sm:p-6">
      {/* Plays every remote audio track (the interviewer's voice) through hidden <audio> elements */}
      <RoomAudioRenderer room={room} />

      <BarVisualizer
        state={agent.state}
        track={agent.microphoneTrack}
        barCount={7}
        options={{ minHeight: 12, maxHeight: 100 }}
        className="flex h-40 items-center justify-center gap-2.5"
        aria-hidden="true"
      >
        {/* Template for each bar. LiveKit sets its height from the audio and marks
            the bars to light up for the current state with data-lk-highlighted. */}
        <span className="w-3.5 rounded-full bg-muted-foreground/25 transition-[height,background-color] duration-100 data-[lk-highlighted=true]:bg-primary" />
      </BarVisualizer>

      <p className="mt-4 text-center text-sm text-muted-foreground" aria-live="polite">
        {AGENT_STATE_LABELS[agent.state]}
      </p>

      <LiveCaptions room={room} visible={captions.visible} />

      <AudioUnlock room={room} />

      <div className="mt-6 flex items-center justify-center gap-3">
        <MuteButton room={room} disabled={!session.isConnected} />
        <CaptionsToggle visible={captions.visible} onToggle={captions.toggle} />
        <Button type="button" variant="destructive" className="h-11 gap-2 rounded-xl px-5" onClick={hangUp}>
          <PhoneOff /> End interview
        </Button>
      </div>
    </div>
  );
}

/** A token-route error whose message is safe to show as-is */
class CallError extends Error {}

const AGENT_STATE_LABELS: Record<ReturnType<typeof useAgent>["state"], string> = {
  disconnected: "Connecting…",
  connecting: "Connecting…",
  "pre-connect-buffering": "Your interviewer is joining…",
  initializing: "Your interviewer is joining…",
  idle: "Your interviewer is joining…",
  listening: "Listening…",
  thinking: "Thinking…",
  speaking: "Speaking…",
  failed: "",
};

function MuteButton({ room, disabled }: { room: Room; disabled: boolean }) {
  const { enabled, pending, toggle } = useTrackToggle({ source: Track.Source.Microphone, room });
  const Icon = enabled ? Mic : MicOff;
  return (
    <Button
      type="button"
      variant={enabled ? "outline" : "secondary"}
      className="h-11 gap-2 rounded-xl px-5"
      disabled={disabled || pending}
      aria-pressed={!enabled}
      onClick={() => void toggle()}
    >
      <Icon /> {enabled ? "Mute" : "Unmute"}
    </Button>
  );
}

/**
 * Browsers only play audio after the page has been clicked. "Start
 * interview" counts, so this rarely shows, but a reload straight into the
 * call (or a strict browser) can block the interviewer's voice.
 */
function AudioUnlock({ room }: { room: Room }) {
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  if (canPlayAudio) return null;
  return (
    <div className="mt-4 flex justify-center">
      <Button type="button" variant="outline" className="h-10 gap-2 rounded-xl" onClick={() => void startAudio()}>
        <Volume2 /> Click to hear the interviewer
      </Button>
    </div>
  );
}

function Panel({
  title,
  body,
  tone,
  children,
}: {
  title: string;
  body: string;
  tone?: "error";
  children: React.ReactNode;
}) {
  return (
    <div className={cn("rounded-2xl border bg-card p-6", tone === "error" && "border-destructive/30")}>
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      <div className="mt-5">{children}</div>
    </div>
  );
}
