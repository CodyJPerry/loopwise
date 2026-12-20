import Link from "next/link";

export default function PracticeSetNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        No practice set here
      </h1>
      <p className="text-lg text-muted-foreground">
        That practice set does not belong to this module, or it was removed.
      </p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to your topics
      </Link>
    </div>
  );
}
