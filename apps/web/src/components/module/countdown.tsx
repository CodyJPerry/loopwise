"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { formatWait } from "@/server/progress/rules";

const TICK_MS = 30_000;

/**
 * Live "opens in 3 h 5 min". When the time comes it refreshes the page once, so the server
 * re-decides whether the retake is allowed (the cooldown is only one of its conditions).
 */
export function Countdown({ until, prefix }: { until: Date; prefix: string }) {
  const router = useRouter();
  const target = new Date(until).getTime();
  const [now, setNow] = useState(() => Date.now());
  // Refresh only if the wait ends while the page is open; an already-open retake needs nothing.
  const [startedWaiting] = useState(() => target - Date.now() > 0);
  const remaining = target - now;

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(TICK_MS, remaining + 500));
    return () => clearTimeout(timer);
  }, [now, remaining]);

  useEffect(() => {
    if (startedWaiting && remaining <= 0) router.refresh();
  }, [startedWaiting, remaining, router]);

  if (remaining <= 0) return <span>The cooldown is over.</span>;
  return (
    <time dateTime={new Date(target).toISOString()} suppressHydrationWarning>
      {prefix} {formatWait(remaining)}
    </time>
  );
}
