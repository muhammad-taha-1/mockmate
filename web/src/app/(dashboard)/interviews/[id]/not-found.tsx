import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

// Shown for a missing interview and for someone else's (both are 404s)
export default function InterviewNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
      <h1 className="font-heading text-4xl">Interview not found</h1>
      <p className="mt-3 text-muted-foreground">It may have been deleted, or the link is wrong.</p>
      <Link href="/" className={buttonVariants({ className: "mt-8 h-10 rounded-xl px-4" })}>
        Back to the dashboard
      </Link>
    </div>
  );
}
