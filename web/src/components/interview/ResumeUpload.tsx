"use client";

import { FileText, LoaderCircle, Upload, X } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { RESUME_MAX_BYTES } from "@/lib/interview-options";
import { cn } from "@/lib/utils";

export type ParsedResume = { fileName: string; text: string; pageCount: number; truncated: boolean };

type State =
  { kind: "empty"; error?: string } | { kind: "parsing"; fileName: string } | { kind: "done"; resume: ParsedResume };

/** Quick checks before uploading. The server repeats them; these just save a round trip. */
function precheck(file: File): string | null {
  const looksLikePdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!looksLikePdf) return "Only PDF resumes are supported.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > RESUME_MAX_BYTES) return "That file is too large. The limit is 5 MB.";
  return null;
}

/**
 * Optional resume upload. The PDF goes to /api/resume/parse, which returns
 * the text and keeps nothing. Only that text travels on with the interview.
 */
export function ResumeUpload({
  onChange,
  onBusyChange,
}: {
  onChange: (resume: ParsedResume | null) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ kind: "empty" });
  const [dragging, setDragging] = useState(false);

  async function upload(file: File) {
    const problem = precheck(file);
    if (problem) {
      setState({ kind: "empty", error: problem });
      return;
    }

    setState({ kind: "parsing", fileName: file.name });
    onBusyChange(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/resume/parse", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error ?? "Couldn't read that resume. Try another file.");
      }
      const resume: ParsedResume = { fileName: file.name, ...data };
      setState({ kind: "done", resume });
      onChange(resume);
    } catch (error) {
      setState({ kind: "empty", error: error instanceof Error ? error.message : "Upload failed." });
      onChange(null);
    } finally {
      onBusyChange(false);
      // Clear the input so choosing the same file again still fires onChange
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void upload(file);
  }

  function remove() {
    setState({ kind: "empty" });
    onChange(null);
  }

  if (state.kind === "done") {
    const { resume } = state;
    return (
      <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <FileText className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{resume.fileName}</p>
          <p className="text-xs text-muted-foreground">
            {resume.pageCount} {resume.pageCount === 1 ? "page" : "pages"} · {resume.text.length.toLocaleString()}{" "}
            characters read
            {resume.truncated && " (trimmed to fit)"}
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={remove} aria-label="Remove resume">
          <X />
        </Button>
      </div>
    );
  }

  const parsing = state.kind === "parsing";
  return (
    <div>
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer items-center gap-3 rounded-xl border border-dashed px-4 py-4 transition-colors hover:border-primary/40 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
          dragging && "border-primary bg-accent/50",
          parsing && "pointer-events-none opacity-70",
        )}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          {parsing ? <LoaderCircle className="size-5 animate-spin" /> : <Upload className="size-5" />}
        </span>
        <span className="text-sm">
          {parsing ? (
            <>Reading {state.fileName}…</>
          ) : (
            <>
              <span className="font-medium">Choose a PDF</span>{" "}
              <span className="text-muted-foreground">or drop it here · up to 5 MB</span>
            </>
          )}
        </span>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          disabled={parsing}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </label>
      {state.kind === "empty" && state.error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
    </div>
  );
}
