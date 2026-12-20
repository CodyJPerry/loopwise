import { FileText, FileType2, Play } from "lucide-react";
import { displaySubject } from "@/lib/subjects";
import { KIND_LABEL, type LibraryKind } from "@/lib/library-view";
import { cn } from "@/lib/utils";

const KIND_ICON = { article: FileText, youtube: Play, pdf: FileType2 } as const;

/** The kind of source in words with an icon: Article, Video, PDF. */
export function KindTag({ kind, className }: { kind: LibraryKind; className?: string }) {
  const Icon = KIND_ICON[kind];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs text-ink-muted", className)}>
      <Icon aria-hidden className="size-3.5" />
      {KIND_LABEL[kind]}
    </span>
  );
}

/** Subject tags as small soft-teal chips. */
export function SubjectChips({ subjects, className }: { subjects: string[]; className?: string }) {
  if (subjects.length === 0) return null;
  return (
    <ul aria-label="Subjects" className={cn("flex flex-wrap gap-1.5", className)}>
      {subjects.map((s) => (
        <li
          key={s}
          className="rounded-full bg-teal-soft px-2.5 py-0.5 text-xs font-semibold text-teal-ink"
        >
          {displaySubject(s)}
        </li>
      ))}
    </ul>
  );
}
