import Link from "next/link";

export default function ModuleNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl tracking-[-0.02em]">No module here</h1>
      <p className="text-lg text-muted-foreground italic">
        That module does not belong to this topic, or the learning path was replaced.
      </p>
      <Link href="/" className="underline decoration-margin underline-offset-4">
        Back to all topics
      </Link>
    </div>
  );
}
