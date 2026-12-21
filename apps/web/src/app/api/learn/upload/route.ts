// Multipart upload from the Learn add box. Creates a topic and queues the file for ingestion.
//
// Request (multipart/form-data, Content-Length required, Origin guard runs in src/proxy.ts):
//   file   required  the file (UPLOAD_ACCEPT types, at most UPLOAD_MAX_BYTES)
//   depth  optional  "skim" | "learn" | "master", default "learn"
//   title  optional  topic title; blank means the file name without its extension
// Success 201: { topic_id, source_id, href: "/topics/<topic_id>" }
// Error: { error: string } with 400 (bad input), 411 (no Content-Length), 413 (too large),
//        503 (queue unavailable) or 500.
import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { errorResponse } from "@/server/http";
import { startTopicFromUpload } from "@/server/services/intake";
import { DEPTHS, type Depth } from "@/server/services/topics";
import { checkUploadLength } from "@/server/upload-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_DEPTH: Depth = "learn";

function readDepth(value: FormDataEntryValue | null): Depth | null {
  if (value === null || value === "") return DEFAULT_DEPTH;
  return typeof value === "string" && (DEPTHS as readonly string[]).includes(value)
    ? (value as Depth)
    : null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejection = checkUploadLength(request.headers.get("content-length"));
  if (rejection) return NextResponse.json({ error: rejection.error }, { status: rejection.status });

  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Send the file as multipart form data." }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
    }
    const depth = readDepth(form.get("depth"));
    if (!depth) {
      return NextResponse.json({ error: "Pick a depth: skim, learn or master." }, { status: 400 });
    }
    const title = form.get("title");

    const { topicId, sourceId } = await startTopicFromUpload({
      upload: {
        filename: file.name,
        mimeType: file.type,
        bytes: Buffer.from(await file.arrayBuffer()),
      },
      depth,
      ...(typeof title === "string" && title.trim() ? { title } : {}),
    });
    revalidatePath("/learn");
    revalidatePath("/");
    return NextResponse.json(
      { topic_id: topicId, source_id: sourceId, href: `/topics/${topicId}` },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      const message = error.issues[0]?.message ?? "Check the form and try again.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
    return errorResponse(error);
  }
}
