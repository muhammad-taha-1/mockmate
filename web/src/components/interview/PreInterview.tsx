"use client";

import { ArrowRight, Hand, Headphones, LoaderCircle, MessageCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { InterviewCall } from "@/components/interview/InterviewCall";
import { MicCheck } from "@/components/interview/MicCheck";
import { Button } from "@/components/ui/button";

const TIPS = [
  { icon: Headphones, text: "Use headphones, so the interviewer's voice doesn't echo back into your mic." },
  { icon: MessageCircle, text: "Speak naturally. Pausing to think is fine; it waits for you to finish." },
  { icon: Hand, text: "You can interrupt the interviewer at any time, just like a real call." },
];

type PlanState = "preparing" | "ready" | "error";

/**
 * Asks the server to write the question plan as soon as the room opens, so
 * Claude works on it while you check your mic. `retry` asks again after an
 * error. React's dev mode runs effects twice, which sends two requests; the
 * server makes them share one plan (ensureQuestionPlan in lib/interviews.ts).
 */
function useQuestionPlan(interviewId: string, initiallyReady: boolean) {
  const [state, setState] = useState<PlanState>(initiallyReady ? "ready" : "preparing");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (initiallyReady) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/interviews/${interviewId}/plan`, { method: "POST" });
        if (!cancelled) setState(response.ok ? "ready" : "error");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [interviewId, initiallyReady, attempt]);

  const retry = useCallback(() => {
    setState("preparing");
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}

/**
 * The room page's interactive part: the mic check and tips, then the call
 * itself once you click "Start interview". The button unlocks once the mic
 * is live.
 */
export function PreInterview({ interviewId, planReady }: { interviewId: string; planReady: boolean }) {
  const plan = useQuestionPlan(interviewId, planReady);
  const [micReady, setMicReady] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  // Bumped by "Try again": a new key remounts InterviewCall, which connects afresh
  const [callKey, setCallKey] = useState<number | null>(null);

  // Stable identity, so MicCheck's effect only re-runs when the mic state changes
  const onReadyChange = useCallback((ready: boolean, id: string | null) => {
    setMicReady(ready);
    setDeviceId(id);
  }, []);

  // Unmounting MicCheck (below) stops its mic stream, so the call opens the
  // device fresh with LiveKit instead of two streams holding it at once
  if (callKey !== null) {
    return (
      <InterviewCall
        key={callKey}
        interviewId={interviewId}
        deviceId={deviceId}
        onRetry={() => setCallKey((key) => (key ?? 0) + 1)}
      />
    );
  }

  return (
    <div className="grid gap-6">
      <MicCheck onReadyChange={onReadyChange} />

      <ul className="grid gap-3 rounded-2xl border border-dashed p-5 sm:p-6">
        {TIPS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-3 text-sm text-muted-foreground">
            <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
            {text}
          </li>
        ))}
      </ul>

      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
          {plan.state === "preparing" && <LoaderCircle className="size-4 animate-spin" />}
          <ReadinessText micReady={micReady} plan={plan.state} />
          {plan.state === "error" && (
            <Button type="button" variant="link" className="h-auto p-0" onClick={plan.retry}>
              Try again
            </Button>
          )}
        </p>
        <Button
          type="button"
          size="lg"
          className="h-11 gap-2 rounded-xl px-5"
          disabled={!micReady || plan.state !== "ready"}
          onClick={() => setCallKey(0)}
        >
          Start interview
          <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

function ReadinessText({ micReady, plan }: { micReady: boolean; plan: PlanState }) {
  if (plan === "error") return "Couldn't prepare your questions.";
  if (!micReady)
    return plan === "preparing"
      ? "Preparing your questions. Check your mic meanwhile."
      : "Allow your microphone to continue.";
  return plan === "preparing" ? "Preparing your questions…" : "Ready when you are.";
}
