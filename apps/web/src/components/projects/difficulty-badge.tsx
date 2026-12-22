import { PROJECT_DIFFICULTIES, type ProjectDifficulty } from "@/lib/project-view";
import { cn } from "@/lib/utils";
import { DIFFICULTY_LABEL, DIFFICULTY_TONE } from "./project-labels";

/**
 * Difficulty as a label plus five pips (filled up to the level), so the level reads without
 * colour. Newbie to Guru, as Frontend Mentor ranks challenges.
 */
export function DifficultyBadge({
  difficulty,
  className,
}: {
  difficulty: ProjectDifficulty;
  className?: string;
}) {
  const level = PROJECT_DIFFICULTIES.indexOf(difficulty) + 1;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-bold",
        className,
      )}
    >
      <span aria-hidden className="flex gap-0.5">
        {PROJECT_DIFFICULTIES.map((d, i) => (
          <span
            key={d}
            className={cn(
              "h-2.5 w-1.5 rounded-sm",
              i < level ? DIFFICULTY_TONE[difficulty] : "bg-muted",
            )}
          />
        ))}
      </span>
      {DIFFICULTY_LABEL[difficulty]}
      <span className="sr-only">difficulty, level {level} of 5</span>
    </span>
  );
}
