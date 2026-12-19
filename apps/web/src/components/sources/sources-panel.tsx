"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { addPasteSourceAction, addUrlSourceAction } from "@/server/actions/sources";
import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES } from "@/lib/source-limits";

const labelClass = "mb-2 block font-mono text-xs tracking-wide text-muted-foreground uppercase";
const fieldClass = "bg-card/60 text-base md:text-base";

/** Clears the form after a successful submit so the next source starts blank. */
function useResetOnSuccess(state: ActionState) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "success") formRef.current?.reset();
  }, [state]);
  return formRef;
}

function LinkForm({ topicId }: { topicId: string }) {
  const [state, formAction, pending] = useActionState(addUrlSourceAction.bind(null, topicId), IDLE);
  const formRef = useResetOnSuccess(state);
  const id = useId();
  const error = fieldError(state, "url");

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <label htmlFor={`${id}-url`} className={labelClass}>
        Web page or YouTube link
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`${id}-url`}
          name="url"
          type="url"
          inputMode="url"
          required
          autoComplete="off"
          placeholder="https://"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-url-error` : undefined}
          className={`${fieldClass} h-9`}
        />
        <Button type="submit" size="lg" disabled={pending} className="px-4">
          {pending ? "Adding..." : "Add link"}
        </Button>
      </div>
      <FieldError id={`${id}-url-error`} message={error} />
      <FormMessage state={state} />
    </form>
  );
}

function PasteForm({ topicId }: { topicId: string }) {
  const [state, formAction, pending] = useActionState(
    addPasteSourceAction.bind(null, topicId),
    IDLE,
  );
  const formRef = useResetOnSuccess(state);
  const id = useId();
  const titleError = fieldError(state, "title");
  const textError = fieldError(state, "text");

  return (
    <form ref={formRef} action={formAction} className="space-y-4">
      <div>
        <label htmlFor={`${id}-title`} className={labelClass}>
          Title
        </label>
        <Input
          id={`${id}-title`}
          name="title"
          required
          maxLength={200}
          autoComplete="off"
          placeholder="Lesson 3: Closures"
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          className={`${fieldClass} h-9`}
        />
        <FieldError id={`${id}-title-error`} message={titleError} />
      </div>
      <div>
        <label htmlFor={`${id}-text`} className={labelClass}>
          Text
        </label>
        <Textarea
          id={`${id}-text`}
          name="text"
          required
          rows={8}
          placeholder="Paste notes, a lesson, a transcript..."
          aria-invalid={textError ? true : undefined}
          aria-describedby={textError ? `${id}-text-error` : undefined}
          className={`${fieldClass} max-h-96 font-sans leading-relaxed`}
        />
        <FieldError id={`${id}-text-error`} message={textError} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending} className="px-4">
          {pending ? "Adding..." : "Add text"}
        </Button>
        <FormMessage state={state} className="flex-1" />
      </div>
    </form>
  );
}

const UPLOAD_LIMIT_MB = UPLOAD_MAX_BYTES / (1024 * 1024);

async function readError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
    return body.error;
  }
  if (response.status === 413) return `That file is too large. The limit is ${UPLOAD_LIMIT_MB} MB.`;
  // No JSON body means the upload route did not answer (not built yet, or a framework error).
  return `Upload failed (HTTP ${response.status}). The upload route may not be available yet.`;
}

function UploadForm({ topicId }: { topicId: string }) {
  const router = useRouter();
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, setPending] = useState(false);
  const id = useId();

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || file.size === 0) {
      setState({ status: "error", message: "Choose a file first." });
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setState({
        status: "error",
        message: `That file is too large. The limit is ${UPLOAD_LIMIT_MB} MB.`,
      });
      return;
    }

    setPending(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch(`/api/topics/${topicId}/sources/upload`, {
        method: "POST",
        body,
      });
      if (!response.ok) {
        setState({ status: "error", message: await readError(response) });
        return;
      }
      form.reset();
      setState({ status: "success", message: "Uploaded. It will appear below as it is read." });
      router.refresh();
    } catch {
      setState({ status: "error", message: "Could not reach the app. Is the dev server running?" });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={upload} className="space-y-3">
      <label htmlFor={`${id}-file`} className={labelClass}>
        PDF, Markdown, text or HTML, up to {UPLOAD_LIMIT_MB} MB
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`${id}-file`}
          name="file"
          type="file"
          required
          accept={UPLOAD_ACCEPT.join(",")}
          className={`${fieldClass} h-9 cursor-pointer py-1.5 file:mr-3 file:font-mono file:text-xs file:tracking-wide file:uppercase`}
        />
        <Button type="submit" size="lg" disabled={pending} className="px-4">
          {pending ? "Uploading..." : "Upload"}
        </Button>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function SourcesPanel({ topicId }: { topicId: string }) {
  return (
    <Tabs defaultValue="link" className="gap-5">
      <TabsList variant="line" className="h-auto gap-5 p-0">
        {(["link", "upload", "paste"] as const).map((tab) => (
          <TabsTrigger
            key={tab}
            value={tab}
            className="flex-none px-0 pb-1.5 font-display text-lg capitalize after:bg-margin"
          >
            {tab}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="link">
        <LinkForm topicId={topicId} />
      </TabsContent>
      <TabsContent value="upload">
        <UploadForm topicId={topicId} />
      </TabsContent>
      <TabsContent value="paste">
        <PasteForm topicId={topicId} />
      </TabsContent>
    </Tabs>
  );
}
