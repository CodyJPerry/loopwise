import Link from "next/link";

export default function TopicNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        This page is blank
      </h1>
      <p className="text-lg text-muted-foreground">That topic does not exist, or it was deleted.</p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to all topics
      </Link>
    </div>
  );
}
