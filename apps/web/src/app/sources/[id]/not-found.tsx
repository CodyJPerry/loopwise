import Link from "next/link";

export default function SourceNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        Nothing to read here
      </h1>
      <p className="text-lg text-muted-foreground">
        That source does not exist, or its topic was deleted.
      </p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to all topics
      </Link>
    </div>
  );
}
