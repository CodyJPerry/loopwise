"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function ReviewError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        The review did not load
      </h1>
      <p className="text-lg text-muted-foreground">
        Something went wrong reading today&apos;s review. Your answers so far are saved; the server
        log has the details.
      </p>
      <div className="flex items-center gap-4">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
        <Link href="/topics" className="font-semibold text-primary hover:underline">
          Back to your topics
        </Link>
      </div>
    </div>
  );
}
