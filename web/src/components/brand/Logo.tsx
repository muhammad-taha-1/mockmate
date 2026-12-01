import { cn } from "@/lib/utils";

type Tone = "default" | "inverse";

/** The MockMate mark: four sound bars in a rounded tile */
export function LogoMark({ className, tone = "default" }: { className?: string; tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-[10px] shadow-sm",
        // "inverse" is for dark teal surfaces like the login showcase panel
        tone === "default"
          ? "bg-primary text-primary-foreground"
          : "bg-[oklch(0.96_0.012_180)] text-[oklch(0.27_0.045_185)]",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="size-[60%]" fill="currentColor" aria-hidden="true">
        <rect x="3" y="9" width="3" height="6" rx="1.5" />
        <rect x="8" y="5" width="3" height="14" rx="1.5" />
        <rect x="13" y="7" width="3" height="10" rx="1.5" />
        <rect x="18" y="10" width="3" height="4" rx="1.5" />
      </svg>
    </span>
  );
}

export function Logo({ className, tone = "default" }: { className?: string; tone?: Tone }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark tone={tone} />
      <span className="font-heading text-2xl leading-none">MockMate</span>
    </span>
  );
}
