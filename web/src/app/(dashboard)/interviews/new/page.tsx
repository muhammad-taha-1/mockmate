import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SetupForm } from "@/components/interview/SetupForm";

export const metadata: Metadata = {
  title: "Set up an interview · MockMate",
};

// Nothing here reads the request (the layout already guards the session), so
// the whole page prerenders. The form is a client component that talks to
// the API with fetch.
export default function NewInterviewPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Dashboard
      </Link>
      <h1 className="mt-6 font-heading text-5xl leading-[1.05]">Set up your interview</h1>
      <p className="mt-3 max-w-xl text-lg text-muted-foreground">
        Tell the interviewer what you&apos;re preparing for. You&apos;ll check your mic on the next screen.
      </p>
      <div className="mt-10">
        <SetupForm />
      </div>
    </div>
  );
}
