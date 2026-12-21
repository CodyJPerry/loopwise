"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NewProgramError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em]">
        The new program form did not load
      </h1>
      <p className="text-[1.0625rem] text-muted-foreground">
        Something went wrong opening the form. The server log has the details.
      </p>
      <div className="flex items-center gap-4">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
        <Link
          href="/learn?show=programs"
          className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          Back to Learn
        </Link>
      </div>
    </div>
  );
}
