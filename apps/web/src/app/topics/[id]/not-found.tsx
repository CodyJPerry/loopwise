import Link from "next/link";

export default function TopicNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl tracking-[-0.02em]">This page is blank</h1>
      <p className="text-lg text-muted-foreground italic">
        That topic does not exist, or it was deleted.
      </p>
      <Link href="/" className="underline decoration-margin underline-offset-4">
        Back to all topics
      </Link>
    </div>
  );
}
