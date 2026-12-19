import Link from "next/link";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { ServiceError } from "@/server/errors";

/**
 * Shown when a server-side guard refuses a locked module. The message comes from the service
 * (it names what to pass first), so the page never has to guess the reason.
 */
export function LockedNotice({
  message,
  moduleHref,
  crumbs,
}: {
  message: string;
  moduleHref: string;
  crumbs: Crumb[];
}) {
  return (
    <div className="space-y-6">
      <Breadcrumbs items={crumbs} />
      <div className="reveal space-y-3 rounded-md border border-border bg-card/60 px-5 py-6">
        <p className="font-mono text-xs tracking-wide text-muted-foreground uppercase">○ Locked</p>
        <h1 className="font-display text-3xl tracking-[-0.02em]">Not open yet</h1>
        <p className="max-w-prose text-lg">{message}</p>
        <Link
          href={moduleHref}
          className="inline-block underline decoration-margin underline-offset-4"
        >
          See the module and what opens it
        </Link>
      </div>
    </div>
  );
}

/** Guards throw ServiceError("conflict") with "This module is locked. ..." for locked modules. */
export function isLockedError(error: unknown): error is ServiceError {
  return (
    error instanceof ServiceError &&
    error.code === "conflict" &&
    error.message.startsWith("This module is locked")
  );
}
