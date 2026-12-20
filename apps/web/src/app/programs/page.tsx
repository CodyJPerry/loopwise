import Link from "next/link";
import { Plus } from "lucide-react";
import { SectionError } from "@/components/page-section";
import { ProgramCard } from "@/components/programs/program-card";
import { listPrograms } from "@/server/services/programs";
import { buttonVariants } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { settled } from "@/lib/settled";

export const dynamic = "force-dynamic";

export default async function ProgramsPage() {
  const programs = await settled(listPrograms(), "programs");
  const empty = programs !== null && programs.length === 0;

  return (
    <div className="space-y-10">
      <header className="reveal flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="space-y-2">
          <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
            Programs
          </h1>
          <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
            {programs && programs.length > 0
              ? `${plural(programs.length, "program")}. Each is a subject worked through as ordered courses.`
              : "A subject worked through as ordered courses, each opening when the one before it is completed."}
          </p>
        </div>
        {programs && programs.length > 0 ? (
          <Link href="/programs/new" className={buttonVariants({ variant: "outline" })}>
            <Plus aria-hidden />
            New program
          </Link>
        ) : null}
      </header>

      {programs === null ? (
        <SectionError what="program list" />
      ) : empty ? (
        <section
          aria-labelledby="programs-empty"
          className="reveal max-w-[40rem] rounded-xl border-[1.5px] border-dashed border-locked px-6 py-7"
          style={{ "--i": 1 } as React.CSSProperties}
        >
          <h2 id="programs-empty" className="text-[1.1875rem] font-bold tracking-[-0.01em]">
            No programs yet
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Pick a subject, choose how deep to go, and list the courses in order. Course 1 opens
            right away; you start it from sources in your library.
          </p>
          <Link href="/programs/new" className={buttonVariants({ size: "lg", className: "mt-5" })}>
            <Plus aria-hidden />
            Create a program
          </Link>
        </section>
      ) : (
        <ul aria-label="Your programs" className="grid gap-4 md:grid-cols-2">
          {programs.map((p, i) => (
            <ProgramCard key={p.id} program={p} index={i} />
          ))}
        </ul>
      )}
    </div>
  );
}
