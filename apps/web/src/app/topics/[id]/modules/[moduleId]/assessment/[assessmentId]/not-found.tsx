import Link from "next/link";

export default function AssessmentNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl tracking-[-0.02em]">No assessment here</h1>
      <p className="text-lg text-muted-foreground italic">
        That assessment does not belong to this module.
      </p>
      <Link href="/" className="underline decoration-margin underline-offset-4">
        Back to all topics
      </Link>
    </div>
  );
}
