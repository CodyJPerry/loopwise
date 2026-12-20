import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { NewProgramForm } from "@/components/programs/new-program-form";
import { settled } from "@/lib/settled";
import { listSubjects } from "@/server/services/library";

export const dynamic = "force-dynamic";

export default async function NewProgramPage() {
  // Suggestions only: the form still works if the library cannot be read.
  const subjects = (await settled(listSubjects(), "library subjects")) ?? [];

  return (
    <div className="space-y-10">
      <header className="reveal space-y-3">
        <Link
          href="/programs"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Programs
        </Link>
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          New program
        </h1>
        <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
          A subject worked through as ordered courses. Each course becomes a topic when you start
          it, and the next one opens when it is completed.
        </p>
      </header>

      <NewProgramForm subjects={subjects.map((s) => s.subject)} />
    </div>
  );
}
