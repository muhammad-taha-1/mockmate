import { cn } from "@/lib/utils";

// Fixed (not random) so server and client render the same markup
const BARS = [0.45, 0.7, 1, 0.8, 0.55, 0.9, 0.65, 1, 0.75, 0.5, 0.85, 0.6, 0.4];

/**
 * A decorative "someone is speaking" visualizer, pure CSS. Each bar scales on
 * the shared `voice` keyframes with its own delay, so they move out of step.
 * Motion stops for people who ask their OS to reduce it.
 */
export function VoiceBars({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex h-24 items-center gap-1.5", className)}>
      {BARS.map((height, i) => (
        <span
          key={i}
          className="w-1.5 origin-center animate-voice rounded-full bg-current motion-reduce:animate-none"
          style={{ height: `${height * 100}%`, animationDelay: `${(i * 0.13) % 1.1}s` }}
        />
      ))}
    </div>
  );
}
