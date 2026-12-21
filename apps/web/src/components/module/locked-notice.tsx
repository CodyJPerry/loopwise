import Link from "next/link";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { LockedCard } from "@/components/coach/locked-card";
import { ServiceError } from "@/server/errors";
import { getReadingGate } from "@/server/services/lessons";

/**
 * Shown when a server-side guard refuses a locked module. The message comes from the service
 * (it names what to pass first), so the page never has to guess the reason.
 */
export function LockedNotice({
  message,
  moduleHref,
  crumbs,
  reading = false,
}: {
  message: string;
  moduleHref: string;
  crumbs: Crumb[];
  /** The module is open but its lessons are unread: point at the Lessons list, not the gate. */
  reading?: boolean;
}) {
  return (
    <div className="space-y-6">
      <Breadcrumbs items={crumbs} />
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">Not open yet</h1>
      <LockedCard
        className="reveal px-6 py-6"
        title={reading ? "Read the lessons first" : "This module is locked"}
        reason={
          <div className="space-y-3">
            <p className="max-w-prose text-[0.9375rem]">{message}</p>
            <Link
              href={reading ? `${moduleHref}#lessons` : moduleHref}
              className="inline-block font-semibold text-primary hover:underline"
            >
              {reading ? "Go to the lessons" : "See the module and what opens it"}
            </Link>
          </div>
        }
      />
    </div>
  );
}

/**
 * The reading gate's reason when it closed this module, else null. Call it after a "conflict"
 * from getModuleQuiz or getPracticeSet that is not a locked module: those throw while lessons are
 * unread, and the gate itself says why (unread, being written, could not be written).
 */
export async function readingGateReason(error: unknown, moduleId: string): Promise<string | null> {
  if (!(error instanceof ServiceError) || error.code !== "conflict") return null;
  const gate = await getReadingGate(moduleId).catch(() => null);
  if (!gate || gate.open) return null;
  return gate.reasons[0] ?? error.message;
}

/** Guards throw ServiceError("conflict") with "This module is locked. ..." for locked modules. */
export function isLockedError(error: unknown): error is ServiceError {
  return (
    error instanceof ServiceError &&
    error.code === "conflict" &&
    error.message.startsWith("This module is locked")
  );
}
