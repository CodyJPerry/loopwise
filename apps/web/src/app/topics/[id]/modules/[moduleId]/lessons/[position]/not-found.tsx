import Link from "next/link";

export default function LessonNotFound() {
  return (
    <div className="mx-auto max-w-[68ch] space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">No lesson here</h1>
      <p className="text-lg text-muted-foreground">
        That lesson does not exist in this module, or its lessons are still being written.
      </p>
      <Link href="/topics" className="font-semibold text-primary hover:underline">
        Back to all topics
      </Link>
    </div>
  );
}
