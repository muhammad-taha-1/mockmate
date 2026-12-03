"use client";

import { ArrowRight, Hand, Headphones, MessageCircle } from "lucide-react";
import { useCallback, useState } from "react";
import { MicCheck } from "@/components/interview/MicCheck";
import { Button } from "@/components/ui/button";

const TIPS = [
  { icon: Headphones, text: "Use headphones, so the interviewer's voice doesn't echo back into your mic." },
  { icon: MessageCircle, text: "Speak naturally. Pausing to think is fine; it waits for you to finish." },
  { icon: Hand, text: "You can interrupt the interviewer at any time, just like a real call." },
];

/**
 * The screen before the call: mic check, tips, and the start button. The
 * button unlocks once the mic is live. Connecting to the room is Phase 5.
 */
export function PreInterview() {
  const [micReady, setMicReady] = useState(false);
  const [clicked, setClicked] = useState(false);

  // Stable identity, so MicCheck's effect only re-runs when the mic state changes
  const onReadyChange = useCallback((ready: boolean) => setMicReady(ready), []);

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
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {clicked
            ? "Connecting to the interviewer arrives in the next build step (Phase 5)."
            : micReady
              ? "Ready when you are."
              : "Allow your microphone to continue."}
        </p>
        <Button
          type="button"
          size="lg"
          className="h-11 gap-2 rounded-xl px-5"
          disabled={!micReady}
          onClick={() => setClicked(true)}
        >
          Start interview
          <ArrowRight />
        </Button>
      </div>
    </div>
  );
}
