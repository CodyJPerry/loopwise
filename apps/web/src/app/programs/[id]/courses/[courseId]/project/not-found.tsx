import Link from "next/link";

export default function ProjectNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.035em]">
        No such project
      </h1>
      <p className="text-lg text-muted-foreground">
        That course does not exist in this program, or it was deleted.
      </p>
      <Link href="/learn?show=programs" className="font-semibold text-primary hover:underline">
        Back to Learn
      </Link>
    </div>
  );
}
