import Link from "next/link";

export default function AssessmentNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        No assessment here
      </h1>
      <p className="text-lg text-muted-foreground">
        That assessment does not belong to this module.
      </p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to your topics
      </Link>
    </div>
  );
}
