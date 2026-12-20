import Link from "next/link";

export default function ModuleNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">No module here</h1>
      <p className="text-lg text-muted-foreground">
        That module does not belong to this topic, or the learning path was replaced.
      </p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to all topics
      </Link>
    </div>
  );
}
