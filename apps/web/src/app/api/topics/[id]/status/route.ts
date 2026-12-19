import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/server/http";
import { getTopicStatus } from "@/server/services/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    return NextResponse.json(await getTopicStatus(id));
  } catch (error) {
    return errorResponse(error);
  }
}
