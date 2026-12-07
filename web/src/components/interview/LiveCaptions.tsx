"use client";

import { useTranscriptions } from "@livekit/components-react";
import type { Room } from "livekit-client";
import { Captions, CaptionsOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toCaptionLines } from "@/lib/captions";
import { cn } from "@/lib/utils";

const CAPTIONS_STORAGE_KEY = "mockmate.captions";

/**
 * Video-call style captions for both sides of the interview: the last few
 * lines, with your words greyed out until Deepgram settles on them.
 */
export function LiveCaptions({ room, visible }: { room: Room; visible: boolean }) {
  // Subscribes to the room's "lk.transcription" text streams. Called even
  // while hidden, so turning captions back on shows the current lines at once.
  const streams = useTranscriptions({ room });
  if (!visible) return null;

  const lines = toCaptionLines(streams, room.localParticipant.identity);
  return (
    // A fixed height keeps the buttons below from jumping as lines come and go.
    // No aria-live: interim results change several times a second, and a
    // screen reader announcing each one would talk over the interviewer.
    <div className="mt-5 h-28 rounded-xl bg-muted/50 px-4 py-3 text-sm">
      {lines.length === 0 ? (
        <p className="flex h-full items-center justify-center text-muted-foreground">
          Captions appear here once the conversation starts.
        </p>
      ) : (
        // Lines stack from the bottom. When wrapped lines overflow, the oldest
        // slides off the top, and the mask fades that edge out instead of
        // slicing a line in half.
        <div className="flex h-full flex-col justify-end gap-1.5 overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_1rem)]">
          {lines.map((line) => (
            <p key={line.id} className={cn("leading-snug", !line.final && "text-muted-foreground")}>
              <span className="font-medium text-muted-foreground">
                {line.speaker === "you" ? "You" : "Interviewer"}:{" "}
              </span>
              {line.text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Captions on or off, remembered between interviews. Off is "realistic
 * mode": in a real interview there's no transcript to lean on.
 */
export function useCaptionsPreference() {
  // The call only mounts after a click, never on the server, so reading
  // localStorage in the initial state can't cause a hydration mismatch.
  const [visible, setVisible] = useState(() => readPreference());
  function toggle() {
    setVisible(!visible);
    savePreference(!visible);
  }
  return { visible, toggle };
}

export function CaptionsToggle({ visible, onToggle }: { visible: boolean; onToggle: () => void }) {
  const Icon = visible ? Captions : CaptionsOff;
  return (
    <Button
      type="button"
      variant="outline"
      className="h-11 gap-2 rounded-xl px-4"
      aria-pressed={visible}
      onClick={onToggle}
      title={visible ? "Hide captions (realistic mode)" : "Show captions"}
    >
      <Icon /> <span className="sr-only sm:not-sr-only">Captions</span>
    </Button>
  );
}

function readPreference(): boolean {
  try {
    return localStorage.getItem(CAPTIONS_STORAGE_KEY) !== "off";
  } catch {
    return true; // storage blocked: default to on
  }
}

function savePreference(visible: boolean) {
  try {
    localStorage.setItem(CAPTIONS_STORAGE_KEY, visible ? "on" : "off");
  } catch {
    // Not remembering the choice is fine
  }
}
