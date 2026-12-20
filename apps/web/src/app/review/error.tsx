"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function ReviewError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <h1 className="font-display text-4xl tracking-[-0.02em]">The review did not load</h1>
      <p className="text-lg text-muted-foreground italic">
        Something went wrong reading today&apos;s review. Your answers so far are saved; the server
        log has the details.
      </p>
      <div className="flex items-center gap-4">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
        <Link href="/" className="underline decoration-margin underline-offset-4">
          Back to all topics
        </Link>
      </div>
    </div>
  );
}
