"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { isInFlight, statusFingerprint } from "@/lib/live-status";
import type { TopicStatus } from "@/server/services/status";

const POLL_MS = 2000;

/**
 * Keeps the server-rendered topic page current while work is in flight. Polls the status
 * endpoint every 2 s, and only when something visible changed asks the router to re-render
 * the page. Stops by itself once nothing is in flight; pauses while the tab is hidden.
 */
export function LiveRefresh({ initial }: { initial: TopicStatus }) {
  const router = useRouter();
  const [lostContact, setLostContact] = useState(false);
  const fingerprint = statusFingerprint(initial);
  const active = isInFlight(initial);
  const { topicId } = initial;

  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    async function poll() {
      if (document.hidden) return schedule();
      try {
        const response = await fetch(`/api/topics/${topicId}/status`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = (await response.json()) as TopicStatus;
        if (cancelled) return;
        setLostContact(false);
        if (statusFingerprint(next) !== fingerprint) {
          router.refresh(); // new props re-run this effect with the new fingerprint
          return;
        }
      } catch {
        if (!cancelled) setLostContact(true);
      }
      schedule();
    }

    function schedule() {
      if (!cancelled) timer = setTimeout(poll, POLL_MS);
    }

    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, fingerprint, topicId, router]);

  if (!active) return null;
  return (
    <p
      role="status"
      className="fixed right-4 bottom-4 z-10 inline-flex items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 font-mono text-[0.7rem] tracking-wide text-muted-foreground shadow-sm backdrop-blur"
    >
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${lostContact ? "bg-status-failed" : "animate-pulse bg-status-busy"}`}
      />
      {lostContact
        ? "Lost contact with the app, still trying"
        : "Working, this page updates itself"}
    </p>
  );
}
