"use client";

import { Check, ChevronDown, Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { levelFromRms, rms, smoothLevel, SPEECH_LEVEL } from "@/lib/audio-level";
import { cn } from "@/lib/utils";

type Status = "idle" | "requesting" | "live" | "denied" | "no-device" | "busy" | "lost" | "unsupported" | "error";
type Device = { deviceId: string; label: string };

/** Remembers the chosen mic across visits. Phase 5 publishes from the same device. */
export const MIC_DEVICE_STORAGE_KEY = "mockmate.micDeviceId";

// The same processing InterviewCall asks LiveKit for when it publishes the
// mic, so the level you see in the check matches what the interviewer gets.
// Echo cancellation stops the interviewer's voice (from your speakers)
// leaking back into your mic and being transcribed as you.
export const MIC_PROCESSING = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
} satisfies MediaTrackConstraints;

const ERROR_TEXT: Partial<Record<Status, string>> = {
  denied:
    "Microphone access is blocked. Click the icon at the left of the address bar, allow the microphone, then try again.",
  "no-device": "No microphone found. Plug one in (or connect your headset) and try again.",
  busy: "Your microphone is in use by another app, or the system blocked it. Close other apps using it and try again.",
  lost: "Your microphone was disconnected. Plug it back in or try again to use another one.",
  unsupported: "This browser can't access a microphone here. Use a recent Chrome, Edge, Firefox or Safari.",
  error: "Something went wrong starting your microphone. Try again.",
};

/** getUserMedia rejects with a DOMException whose `name` says what went wrong */
function statusForError(error: unknown): Status {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError") return "no-device";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  return "error";
}

/**
 * Opens the mic. A remembered device that's since been unplugged makes the
 * exact-id request fail with OverconstrainedError; fall back to the default.
 */
async function openMic(deviceId?: string): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { ...MIC_PROCESSING, deviceId: { exact: deviceId } } : MIC_PROCESSING,
    });
  } catch (error) {
    if (deviceId && error instanceof DOMException && error.name === "OverconstrainedError") {
      return navigator.mediaDevices.getUserMedia({ audio: MIC_PROCESSING });
    }
    throw error;
  }
}

function readSavedDevice(): string | undefined {
  try {
    return localStorage.getItem(MIC_DEVICE_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined; // storage blocked (private mode, site data cleared)
  }
}

function saveDevice(deviceId: string) {
  try {
    localStorage.setItem(MIC_DEVICE_STORAGE_KEY, deviceId);
  } catch {
    // Not remembering the device is fine
  }
}

/**
 * Asks for the microphone, shows a live input level and lets you pick a
 * device. Nothing is recorded or sent anywhere: the audio goes from the mic
 * into an AnalyserNode, which only measures it.
 *
 *   mic ──▶ MediaStream ──▶ MediaStreamSource ──▶ AnalyserNode ──▶ (nowhere)
 *                                                      │
 *                          requestAnimationFrame ◀─────┘ samples → RMS → meter
 *
 * The analyser is deliberately not connected to the speakers, or you'd hear
 * yourself (and could get feedback).
 */
export function MicCheck({ onReadyChange }: { onReadyChange?: (ready: boolean, deviceId: string | null) => void }) {
  const [status, setStatus] = useState<Status>("idle");
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [heard, setHeard] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const frameRef = useRef<number | null>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const levelRef = useRef(0);
  // Bumped on every start/stop. An async start that finishes after a newer
  // one began (or after unmount) sees a stale id and throws its stream away,
  // instead of leaving a second mic stream running in the background.
  const runRef = useRef(0);

  const stop = useCallback(() => {
    runRef.current++;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop()); // turns the browser's mic indicator off
    streamRef.current = null;
    void contextRef.current?.close();
    contextRef.current = null;
    levelRef.current = 0;
    if (fillRef.current) fillRef.current.style.transform = "scaleX(0)";
  }, []);

  const refreshDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    // Labels are only filled in once the page has mic permission
    const inputs = all
      .filter((device) => device.kind === "audioinput")
      .map((device, i) => ({ deviceId: device.deviceId, label: device.label || `Microphone ${i + 1}` }));
    setDevices(inputs);
    return inputs;
  }, []);

  const start = useCallback(
    async (requestedId?: string) => {
      stop();
      const runId = runRef.current;
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus("unsupported");
        return;
      }
      setStatus("requesting");
      setHeard(false);

      let stream: MediaStream;
      try {
        stream = await openMic(requestedId);
      } catch (error) {
        if (runId === runRef.current) setStatus(statusForError(error));
        return;
      }
      if (runId !== runRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024; // samples per read: ~21 ms of audio at 48 kHz
      context.createMediaStreamSource(stream).connect(analyser);
      // A context created without a click (auto-start below) can begin suspended
      void context.resume();
      streamRef.current = stream;
      contextRef.current = context;

      const [track] = stream.getAudioTracks();
      const actualId = track.getSettings().deviceId ?? requestedId ?? null;
      setDeviceId(actualId);
      if (actualId) saveDevice(actualId);
      // The track ends if the device is unplugged mid-check
      track.addEventListener("ended", () => {
        if (runId !== runRef.current) return;
        stop();
        setStatus("lost");
      });
      await refreshDevices();
      if (runId !== runRef.current) return;
      setStatus("live");

      // Read the newest samples once per screen refresh. The meter is updated
      // straight through the DOM (not React state), since re-rendering the
      // component 60 times a second would be wasted work.
      const samples = new Float32Array(analyser.fftSize);
      let heardSpeech = false;
      const tick = () => {
        analyser.getFloatTimeDomainData(samples);
        levelRef.current = smoothLevel(levelRef.current, levelFromRms(rms(samples)));
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${levelRef.current})`;
        if (!heardSpeech && levelRef.current > SPEECH_LEVEL) {
          heardSpeech = true;
          setHeard(true);
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      frameRef.current = requestAnimationFrame(tick);
    },
    [stop, refreshDevices],
  );

  // If the browser already has permission (you've been here before), start
  // the check straight away instead of making you click again.
  useEffect(() => {
    let cancelled = false;
    navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((permission) => {
        if (!cancelled && permission.state === "granted") void start(readSavedDevice());
      })
      .catch(() => {
        // Firefox and older Safari don't support querying "microphone"; wait for the click
      });
    return () => {
      cancelled = true;
      stop();
    };
  }, [start, stop]);

  // Plugging in a headset adds a device; unplugging the one in use ends its
  // track (handled above). Either way, keep the list current.
  useEffect(() => {
    if (status !== "live") return;
    const onDeviceChange = () => void refreshDevices();
    navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
  }, [status, refreshDevices]);

  useEffect(() => {
    onReadyChange?.(status === "live", deviceId);
  }, [status, deviceId, onReadyChange]);

  const live = status === "live";
  const errorText = ERROR_TEXT[status];

  return (
    <div className="rounded-2xl border bg-card p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-xl",
            errorText ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground",
          )}
        >
          {errorText ? <MicOff className="size-5" /> : <Mic className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">Microphone</p>
          <p className="mt-0.5 text-sm text-muted-foreground" aria-live="polite">
            {status === "idle" && "Your browser will ask for permission. Nothing is recorded during this check."}
            {status === "requesting" && "Waiting for permission…"}
            {live && !heard && "Say something. The bar should move as you speak."}
            {live && heard && (
              <span className="inline-flex items-center gap-1.5 text-primary">
                <Check className="size-4" /> We can hear you.
              </span>
            )}
            {errorText}
          </p>
        </div>
      </div>

      {live ? (
        <div className="mt-5 grid gap-4">
          {/* Segmented look: a CSS mask cuts the bar into blocks, so the fill is still one element.
              Hidden from screen readers: a value changing 60 times a second is noise there, and the
              "We can hear you" line above (aria-live) says the same thing once. */}
          <div
            aria-hidden="true"
            className="relative h-3 overflow-hidden rounded-full bg-muted [mask-image:repeating-linear-gradient(90deg,black_0_7px,transparent_7px_10px)]"
          >
            <div
              ref={fillRef}
              className="absolute inset-0 origin-left bg-primary will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
          </div>

          {devices.length > 1 && (
            <div className="relative">
              <label htmlFor="mic-device" className="sr-only">
                Input device
              </label>
              <select
                id="mic-device"
                value={deviceId ?? ""}
                onChange={(event) => void start(event.target.value)}
                className="h-10 w-full appearance-none truncate rounded-lg border border-input bg-transparent pr-9 pl-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              >
                {devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
            </div>
          )}
        </div>
      ) : (
        status !== "unsupported" && (
          <Button
            type="button"
            className="mt-5 h-10 rounded-xl px-4"
            variant={status === "idle" ? "default" : "outline"}
            disabled={status === "requesting"}
            onClick={() => void start(readSavedDevice())}
          >
            {status === "idle" || status === "requesting" ? "Allow microphone" : "Try again"}
          </Button>
        )
      )}
    </div>
  );
}
