"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function LearnError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em]">
        Learn did not load
      </h1>
      <p className="text-[1.0625rem] text-muted-foreground">
        Something went wrong reading what you are learning. The server log has the details.
      </p>
      <div className="flex items-center gap-4">
        <Button type="button" onClick={reset}>
          Reload Learn
        </Button>
        <Link
          href="/"
          className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          Back to Today
        </Link>
      </div>
    </div>
  );
}
