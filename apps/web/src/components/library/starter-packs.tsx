"use client";

import { useActionState } from "react";
import { PackagePlus } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import type { StarterPackSummary } from "@/lib/library-view";
import { importStarterPackAction } from "@/server/actions/library";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";

function PackRow({ pack }: { pack: StarterPackSummary }) {
  const [state, action, pending] = useActionState(
    importStarterPackAction.bind(null, pack.subject),
    IDLE,
  );
  const remaining = Math.max(0, pack.entryCount - pack.alreadyInLibrary);
  return (
    <li className="space-y-2 py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">{pack.label}</p>
          <p className="text-xs text-muted-foreground">
            {pack.entryCount} sources, {pack.alreadyInLibrary} already reviewed or in your library
          </p>
        </div>
        <form action={action}>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={pending || remaining === 0}
            aria-label={`Import the ${pack.label} starter pack`}
          >
            <PackagePlus aria-hidden />
            {pending ? "Importing..." : remaining === 0 ? "All imported" : "Import"}
          </Button>
        </form>
      </div>
      {state.status === "idle" ? null : <FormMessage state={state} />}
    </li>
  );
}

/** Suggested sources per subject. Importing proposes them; each still needs your approval. */
export function StarterPacks({ packs }: { packs: StarterPackSummary[] }) {
  if (packs.length === 0) return null;
  return (
    <section
      id="starter-packs"
      aria-labelledby="packs-heading"
      className="scroll-mt-24 rounded-2xl border border-border bg-card p-5 sm:p-6"
    >
      <h2 id="packs-heading" className="text-[1.0625rem] font-bold tracking-[-0.01em]">
        Starter packs
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">
        Imported sources wait for your review. URLs already in the library are skipped.
      </p>
      <ul className="divide-y divide-border">
        {packs.map((pack) => (
          <PackRow key={pack.subject} pack={pack} />
        ))}
      </ul>
    </section>
  );
}
