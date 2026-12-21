"use client";

import { useId } from "react";
import { FileUp, FileText, FileType2, GraduationCap, ListVideo, Play, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import type { ActionState } from "@/lib/action-state";
import { PROGRAM_DEPTHS, type ProgramDepth } from "@/lib/course-state";
import { DEPTH_COPY, DEPTH_KEYS, type DepthKey } from "@/lib/depths";
import { PROGRAM_DEPTH_COPY, depthHours } from "@/lib/program-view";
import type { IntakeKindName, IntakeShape, IntakeShapeOption } from "@/lib/intake";
import { cn } from "@/lib/utils";

/** What the add box holds: a classified text input, or a chosen file. */
export type PreviewKind = Exclude<IntakeKindName, "empty"> | "file";

export const KIND_LABEL: Record<PreviewKind, string> = {
  "youtube-video": "YouTube video",
  "youtube-playlist": "YouTube playlist",
  "course-outline": "Course outline",
  "pdf-link": "PDF link",
  article: "Article",
  "pasted-text": "Pasted text",
  subject: "Subject",
  file: "File",
};

const KIND_ICON: Record<PreviewKind, typeof Play> = {
  "youtube-video": Play,
  "youtube-playlist": ListVideo,
  "course-outline": GraduationCap,
  "pdf-link": FileType2,
  article: FileText,
  "pasted-text": Type,
  subject: GraduationCap,
  file: FileUp,
};

export const SHAPE_COPY: Record<IntakeShape, { label: string; blurb: string }> = {
  topic: {
    label: "Quick topic",
    blurb: "One concept map and learning path across the whole thing.",
  },
  program: {
    label: "Full program",
    blurb:
      "Claude drafts a goal, ordered courses and a capstone for this subject, sized to the depth. You review and edit it first.",
  },
  companion: {
    label: "Course companion",
    blurb: "Follows it in order: each part becomes a module you study right after it.",
  },
};

/** The subject's quick topic starts empty, so its blurb says where the sources come from. */
const SUBJECT_TOPIC_BLURB =
  "A topic named after it. Its page offers matching sources from your library to start from.";

export function shapeBlurb(kind: PreviewKind, shape: IntakeShape): string {
  return kind === "subject" && shape === "topic" ? SUBJECT_TOPIC_BLURB : SHAPE_COPY[shape].blurb;
}

const PILL =
  "relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";
const PILL_ON =
  "has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground";

/**
 * The inline preview under the add box: what Loopwise thinks the input is, the shapes that fit
 * (unavailable ones disabled and marked "Coming next"), the depth, and Build. Purely
 * presentational; the add box owns the state and the submit.
 */
export function IntakePreview({
  kind,
  title,
  meta,
  notice,
  shapes,
  shape,
  onShape,
  depth,
  onDepth,
  programDepth,
  onProgramDepth,
  pending,
  state,
}: {
  kind: PreviewKind;
  title: string;
  meta?: string;
  notice?: string | null;
  shapes: IntakeShapeOption[];
  shape: IntakeShape | null;
  onShape: (shape: IntakeShape) => void;
  depth: DepthKey;
  onDepth: (depth: DepthKey) => void;
  /** The companion's program depth (Overview, Working, Deep). */
  programDepth: ProgramDepth;
  onProgramDepth: (depth: ProgramDepth) => void;
  pending: boolean;
  state: ActionState;
}) {
  const id = useId();
  const Icon = KIND_ICON[kind];
  const buildable = shape !== null && shapes.some((s) => s.shape === shape && s.available);
  const program = shape === "program";
  const companion = shape === "companion" && buildable;
  // The companion's own sentence (the notice) already says what the shape does.
  const showBlurb = shape !== null && !(shape === "companion" && notice);

  const programDepthField = (
    <fieldset aria-describedby={`${id}-program-depth-blurb`}>
      <legend className="mb-2 text-sm font-semibold">Depth</legend>
      <div className="flex flex-wrap gap-2">
        {PROGRAM_DEPTHS.map((key) => (
          <label key={key} className={cn(PILL, "bg-card hover:border-primary/40", PILL_ON)}>
            <input
              type="radio"
              name="depth"
              value={key}
              checked={programDepth === key}
              onChange={() => onProgramDepth(key)}
              className="sr-only"
            />
            {PROGRAM_DEPTH_COPY[key].label}
          </label>
        ))}
      </div>
      <p id={`${id}-program-depth-blurb`} className="mt-2 text-sm text-muted-foreground">
        {PROGRAM_DEPTH_COPY[programDepth].blurb} ({depthHours(programDepth)})
      </p>
    </fieldset>
  );

  return (
    <div className="animate-in fade-in-0 slide-in-from-top-1 space-y-5 rounded-2xl bg-muted/70 p-4 duration-200 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-bold text-primary-foreground">
          <Icon aria-hidden className="size-3.5" />
          {KIND_LABEL[kind]}
        </span>
        {title && title !== KIND_LABEL[kind] ? (
          <strong className="min-w-0 text-[1.0625rem] leading-snug font-bold tracking-[-0.01em] break-words">
            {title}
          </strong>
        ) : null}
        {meta ? <span className="text-sm text-muted-foreground">{meta}</span> : null}
      </div>

      {notice ? <p className="text-[0.9375rem] text-foreground">{notice}</p> : null}

      {shapes.length > 0 ? (
        <fieldset className="space-y-2.5">
          <legend className="mb-2 text-sm font-semibold">Make it a</legend>
          <div role="radiogroup" aria-label="Shape" className="flex flex-wrap gap-2">
            {shapes.map((option) => (
              <label
                key={option.shape}
                className={cn(
                  PILL,
                  option.available
                    ? cn("bg-card hover:border-primary/40", PILL_ON)
                    : "cursor-not-allowed border-dashed border-locked text-ink-muted",
                )}
              >
                <input
                  type="radio"
                  name="shape"
                  value={option.shape}
                  checked={shape === option.shape}
                  disabled={!option.available}
                  onChange={() => onShape(option.shape)}
                  className="sr-only"
                />
                {SHAPE_COPY[option.shape].label}
                {!option.available && option.note ? (
                  <span className="rounded-full bg-status-busy/10 px-2 py-0.5 text-xs font-semibold text-status-busy">
                    {option.note}
                  </span>
                ) : null}
              </label>
            ))}
          </div>
          {shape && showBlurb ? (
            <p className="text-[0.9375rem] text-muted-foreground">{shapeBlurb(kind, shape)}</p>
          ) : null}
        </fieldset>
      ) : null}

      {companion ? (
        <div className="grid gap-5 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] sm:gap-6">
          <div>
            <label htmlFor={`${id}-subject`} className="mb-2 block text-sm font-semibold">
              Subject <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <input
              id={`${id}-subject`}
              name="subject"
              maxLength={40}
              autoComplete="off"
              placeholder="From the course page"
              aria-describedby={`${id}-subject-hint`}
              className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            />
            <p id={`${id}-subject-hint`} className="mt-1.5 text-xs text-muted-foreground">
              Leave it empty to use the subject the course page names.
            </p>
          </div>
          {programDepthField}
        </div>
      ) : null}

      {program && buildable ? programDepthField : null}

      {buildable && !program && !companion ? (
        <fieldset aria-describedby={`${id}-depth-blurb`}>
          <legend className="mb-2 text-sm font-semibold">Depth</legend>
          <div className="flex flex-wrap gap-2">
            {DEPTH_KEYS.map((key) => (
              <label key={key} className={cn(PILL, "bg-card hover:border-primary/40", PILL_ON)}>
                <input
                  type="radio"
                  name="depth"
                  value={key}
                  checked={depth === key}
                  onChange={() => onDepth(key)}
                  className="sr-only"
                />
                {DEPTH_COPY[key].label}
              </label>
            ))}
          </div>
          <p id={`${id}-depth-blurb`} className="mt-2 text-sm text-muted-foreground">
            {DEPTH_COPY[depth].blurb}
          </p>
        </fieldset>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" size="lg" disabled={!buildable || pending}>
          {pending
            ? companion
              ? "Reading the outline..."
              : "Building..."
            : program
              ? "Next: three quick questions"
              : companion
                ? "Build the companion"
                : "Build it"}
        </Button>
        {companion ? (
          <span className="text-sm text-muted-foreground">
            Reads the public course page once. Nothing is generated until you start a section.
          </span>
        ) : program ? (
          <span className="text-sm text-muted-foreground">
            Then Claude drafts the program for you to review. Nothing is created until you say so.
          </span>
        ) : buildable && !program ? (
          <span className="text-sm text-muted-foreground">
            Nothing is generated until you press Generate on the topic page.
          </span>
        ) : null}
        {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
      </div>
    </div>
  );
}
