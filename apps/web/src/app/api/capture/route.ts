// Extension capture. The X-Loopwise-Token check happens in src/proxy.ts.
import { NextResponse, type NextRequest } from "next/server";
import { validateCapture } from "contracts/capture";
import { errorResponse } from "@/server/http";
import { addCaptureSource } from "@/server/services/sources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 5 * 1024 * 1024;

function tooLarge(): NextResponse {
  return NextResponse.json({ error: "That page is larger than 5 MB." }, { status: 413 });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return tooLarge();

  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return tooLarge();

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "The request body is not valid JSON." }, { status: 400 });
  }

  const checked = validateCapture(body);
  if (!checked.ok) {
    return NextResponse.json(
      { error: "The capture is not valid.", details: checked.errors },
      { status: 400 },
    );
  }

  try {
    const { id, topicId } = await addCaptureSource(checked.data);
    return NextResponse.json(
      { source_id: id, topic_id: topicId, topic_path: `/topics/${topicId}` },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
