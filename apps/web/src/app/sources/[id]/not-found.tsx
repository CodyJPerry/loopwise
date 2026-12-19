import Link from "next/link";

export default function SourceNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl tracking-[-0.02em]">Nothing to read here</h1>
      <p className="text-lg text-muted-foreground italic">
        That source does not exist, or its topic was deleted.
      </p>
      <Link href="/" className="underline decoration-margin underline-offset-4">
        Back to all topics
      </Link>
    </div>
  );
}
