"use client";

import { useActionState, useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, X } from "lucide-react";
import { IntakePreview, type PreviewKind } from "@/components/learn/intake-preview";
import { IDLE, type ActionState } from "@/lib/action-state";
import { COMPANION_SITE_LABEL } from "@/lib/companion";
import type { ProgramDepth } from "@/lib/course-state";
import { type DepthKey } from "@/lib/depths";
import { plural } from "@/lib/format";
import {
  classifyIntake,
  intakeNotice,
  provisionalTitle,
  shapesFor,
  type IntakeKind,
  type IntakeShape,
  type IntakeShapeOption,
} from "@/lib/intake";
import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES } from "@/lib/source-limits";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { useHotkey } from "@/lib/use-hotkey";
import { startCompanionFromUrlAction } from "@/server/actions/companion";
import {
  startFromLinkAction,
  startFromPasteAction,
  startFromSubjectAction,
} from "@/server/actions/intake";
import { cn } from "@/lib/utils";

/** Fired by a suggestion card to put a URL into the add box. */
const FILL_EVENT = "loopwise:add-box-fill";
const UPLOAD_LIMIT_MB = UPLOAD_MAX_BYTES / (1024 * 1024);
const UPLOAD_ROUTE = "/api/learn/upload";

/** Puts `value` into the add box on this page and focuses it. */
export function fillAddBox(value: string) {
  window.dispatchEvent(new CustomEvent<string>(FILL_EVENT, { detail: value }));
}

type Example = { label: string; value: string; comingNext?: boolean };

const EXAMPLES: Example[] = [
  {
    label: "Article",
    value: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Closures",
  },
  { label: "YouTube video", value: "https://www.youtube.com/watch?v=PkZNo7MFNFg" },
  { label: "Subject", value: "Rust ownership" },
  {
    label: "Playlist",
    value: "https://www.youtube.com/playlist?list=PLWKjhJtqVAbleDe3_ZA8h3AO2rXar-q2V",
    comingNext: true,
  },
];

/** A chosen file, read as one more kind of input. Uploads always make a quick topic. */
const FILE_SHAPES: IntakeShapeOption[] = [{ shape: "topic", available: true }];

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return undefined;
  }
}

function metaFor(kind: IntakeKind): string | undefined {
  switch (kind.kind) {
    case "pasted-text": {
      const words = kind.text.split(/\s+/).filter(Boolean).length;
      return plural(words, "word");
    }
    case "subject":
      return "a program or a quick topic";
    case "course-outline":
      if (kind.site) return `${COMPANION_SITE_LABEL[kind.site]} course`;
      return hostOf(kind.url);
    case "youtube-video":
    case "youtube-playlist":
    case "pdf-link":
    case "article":
      return hostOf(kind.url);
    default:
      return undefined;
  }
}

async function readUploadError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
    return body.error;
  }
  if (response.status === 413) return `That file is too large. The limit is ${UPLOAD_LIMIT_MB} MB.`;
  return `Upload failed (HTTP ${response.status}).`;
}

function uploadHref(body: unknown): string | null {
  if (body && typeof body === "object" && "href" in body && typeof body.href === "string") {
    return body.href.startsWith("/topics/") ? body.href : null;
  }
  return null;
}

/** Posts the file to the Learn upload route; on success, opens the new topic. */
async function uploadFile(
  chosen: File,
  depth: string,
  open: (href: string) => void,
): Promise<ActionState> {
  if (chosen.size === 0) return { status: "error", message: "That file is empty." };
  if (chosen.size > UPLOAD_MAX_BYTES) {
    return {
      status: "error",
      message: `That file is too large. The limit is ${UPLOAD_LIMIT_MB} MB.`,
    };
  }
  const body = new FormData();
  body.set("file", chosen);
  body.set("depth", depth);
  try {
    const response = await fetch(UPLOAD_ROUTE, { method: "POST", body });
    if (!response.ok) return { status: "error", message: await readUploadError(response) };
    const href = uploadHref(await response.json().catch(() => null));
    if (!href) return { status: "error", message: "The upload finished without a topic link." };
    open(href);
    return { status: "success", message: "Uploaded. Opening the topic..." };
  } catch {
    return { status: "error", message: "Could not reach the app. Is the dev server running?" };
  }
}

/**
 * Learn's one input: paste a link, add a file, paste text or name a subject. Every keystroke runs
 * `classifyIntake` (the single detector) and shows the preview; Build calls the matching start
 * action, which redirects to the new topic. The text is controlled state and the submit uses
 * `submitKeepingValues`, so a server error leaves everything as typed.
 */
export function AddBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const router = useRouter();
  const id = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [chosenShape, setChosenShape] = useState<IntakeShape | null>(null);
  const [depth, setDepth] = useState<DepthKey>("learn");
  const [programDepth, setProgramDepth] = useState<ProgramDepth>("working");
  const [dragging, setDragging] = useState(false);
  // The input a result belongs to: a message is shown only while the input is unchanged, so an
  // error about one file never sits under the next thing typed.
  const [submittedKey, setSubmittedKey] = useState<string | null>(null);

  const kind = classifyIntake(text);
  const previewKind: PreviewKind | null = file ? "file" : kind.kind === "empty" ? null : kind.kind;
  const shapes = file ? FILE_SHAPES : shapesFor(kind);
  const firstAvailable = shapes.find((s) => s.available)?.shape ?? null;
  // A choice that no longer fits the input (subject to link, say) falls back to the first shape.
  const shape =
    chosenShape && shapes.some((s) => s.shape === chosenShape && s.available)
      ? chosenShape
      : firstAvailable;

  const focusInput = useCallback(() => inputRef.current?.focus(), []);
  useHotkey("n", focusInput);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    function onFill(event: Event) {
      const value = (event as CustomEvent<string>).detail;
      if (typeof value !== "string") return;
      setFile(null);
      setText(value);
      setChosenShape(null);
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    window.addEventListener(FILL_EVENT, onFill);
    return () => window.removeEventListener(FILL_EVENT, onFill);
  }, []);

  const [state, dispatch, pending] = useActionState(
    async (prev: ActionState, formData: FormData): Promise<ActionState> => {
      if (file) {
        return uploadFile(file, String(formData.get("depth") ?? depth), (href) =>
          router.push(href),
        );
      }
      if (kind.kind === "course-outline" && shape === "companion") {
        formData.set("url", kind.url);
        return startCompanionFromUrlAction(prev, formData);
      }
      if (kind.kind === "subject" && shape === "program") {
        const params = new URLSearchParams({
          subject: kind.subject,
          depth: programDepth,
          step: "2",
        });
        router.push(`/programs/new?${params.toString()}`);
        return IDLE;
      }
      if (kind.kind === "subject") {
        formData.set("subject", kind.subject);
        return startFromSubjectAction(prev, formData);
      }
      if (kind.kind === "pasted-text") {
        formData.set("text", kind.text);
        return startFromPasteAction(prev, formData);
      }
      if (kind.kind !== "empty") {
        formData.set("url", kind.url);
        return startFromLinkAction(prev, formData);
      }
      return { status: "error", message: "Paste a link, add a file, or name a subject first." };
    },
    IDLE,
  );

  function chooseFile(chosen: File | null) {
    setFile(chosen);
    setChosenShape(null);
  }

  function clearFile() {
    chooseFile(null);
    if (fileRef.current) fileRef.current.value = "";
    inputRef.current?.focus();
  }

  const inputKey = file ? `file:${file.name}:${file.size}:${file.lastModified}` : text;
  const submit = submitKeepingValues(dispatch);
  const title = file
    ? provisionalTitle({ kind: "file", filename: file.name }) || file.name
    : provisionalTitle(kind);

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className={cn(
        "reveal relative rounded-3xl border border-border bg-card p-4 shadow-[0_1px_0_rgb(0_0_0/0.02),0_24px_48px_-32px_rgb(15_118_110/0.35)] transition-colors sm:p-6",
        dragging && "border-primary ring-3 ring-ring/30",
      )}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        const dropped = event.dataTransfer.files[0];
        if (!dropped) return;
        event.preventDefault();
        setDragging(false);
        chooseFile(dropped);
      }}
    >
      <form
        onSubmit={(event) => {
          setSubmittedKey(inputKey);
          submit(event);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <label
            id={`${id}-heading`}
            htmlFor={`${id}-input`}
            className="text-[0.9375rem] font-semibold"
          >
            Add something to learn
            <span className="font-normal text-muted-foreground">
              : a link, a video, a file, pasted text or a subject
            </span>
          </label>
          <span className="hidden text-sm text-muted-foreground sm:inline">
            Press <span className="kbd">N</span> to start typing
          </span>
        </div>

        {file ? (
          <div className="flex min-h-15 items-center gap-3 rounded-2xl border border-input bg-background px-4 py-3">
            <FileUp aria-hidden className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-lg font-semibold">{file.name}</span>
            <button
              type="button"
              onClick={clearFile}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X aria-hidden className="size-4" />
              <span className="sr-only">Remove {file.name}</span>
            </button>
          </div>
        ) : (
          <textarea
            ref={inputRef}
            id={`${id}-input`}
            rows={1}
            value={text}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste a link, or name a subject"
            onChange={(event) => {
              setText(event.target.value);
              setChosenShape(null);
            }}
            onKeyDown={(event) => {
              // Enter builds a link or a subject; pasted text keeps its line breaks (Shift+Enter
              // always adds one).
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              if (kind.kind === "pasted-text" || kind.kind === "empty") return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            className="field-sizing-content block max-h-64 min-h-15 w-full resize-none rounded-2xl border border-input bg-background px-4 py-4 text-lg leading-snug outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Try:</span>
          {EXAMPLES.map((example) => (
            <button
              key={example.label}
              type="button"
              onClick={() => fillAddBox(example.value)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-muted/50 px-3.5 text-sm transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {example.label}
              {example.comingNext ? (
                <span className="text-xs text-status-busy">coming next</span>
              ) : null}
            </button>
          ))}
          <input
            ref={fileRef}
            id={`${id}-file`}
            type="file"
            accept={UPLOAD_ACCEPT.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-dashed border-locked px-3.5 text-sm font-semibold transition-colors hover:border-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:ml-auto"
          >
            <FileUp aria-hidden className="size-4" />
            Add a file
          </button>
        </div>

        <div aria-live="polite">
          {previewKind ? (
            <IntakePreview
              kind={previewKind}
              title={title}
              meta={
                file
                  ? `${sizeLabel(file.size)}, ${UPLOAD_ACCEPT.join(" ")} up to ${UPLOAD_LIMIT_MB} MB`
                  : metaFor(kind)
              }
              notice={
                file || (kind.kind === "course-outline" && kind.site && shape !== "companion")
                  ? null
                  : intakeNotice(kind)
              }
              shapes={shapes}
              shape={shape}
              onShape={setChosenShape}
              depth={depth}
              onDepth={setDepth}
              programDepth={programDepth}
              onProgramDepth={setProgramDepth}
              pending={pending}
              state={submittedKey === inputKey ? state : IDLE}
            />
          ) : null}
        </div>
      </form>
    </section>
  );
}

/** A "Start from your sources" card: puts the entry's URL into the add box. */
export function SuggestionCard({
  title,
  url,
  blurb,
}: {
  title: string;
  url: string;
  blurb: string;
}) {
  return (
    <button
      type="button"
      onClick={() => fillAddBox(url)}
      className="group flex h-full w-full flex-col gap-1 rounded-2xl border border-border bg-card px-4.5 py-4 text-left transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <strong className="leading-snug font-bold group-hover:text-primary-hover">{title}</strong>
      <span className="text-sm text-muted-foreground">{blurb}</span>
      <span className="mt-auto pt-2 text-xs font-semibold text-primary">Use this source</span>
    </button>
  );
}
