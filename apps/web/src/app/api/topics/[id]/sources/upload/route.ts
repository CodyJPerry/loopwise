// Multipart upload: field "file". Origin guard runs in src/proxy.ts.
import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/server/http";
import { checkUploadLength } from "@/server/upload-guard";
import { addUploadSource } from "@/server/services/sources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const rejection = checkUploadLength(request.headers.get("content-length"));
  if (rejection) return NextResponse.json({ error: rejection.error }, { status: rejection.status });

  try {
    const { id } = await params;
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
    const result = await addUploadSource(id, {
      filename: file.name,
      mimeType: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
    return NextResponse.json({ source_id: result.id }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
