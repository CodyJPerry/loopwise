import Link from "next/link";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { LockedCard } from "@/components/coach/locked-card";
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
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">Not open yet</h1>
      <LockedCard
        className="reveal px-6 py-6"
        title="This module is locked"
        reason={
          <div className="space-y-3">
            <p className="max-w-prose text-[0.9375rem]">{message}</p>
            <Link
              href={moduleHref}
              className="inline-block font-semibold text-primary hover:underline"
            >
              See the module and what opens it
            </Link>
          </div>
        }
      />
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
