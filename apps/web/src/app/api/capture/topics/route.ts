import { NextResponse } from "next/server";
import { errorResponse } from "@/server/http";
import { listCaptureTopics } from "@/server/services/sources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(await listCaptureTopics());
  } catch (error) {
    return errorResponse(error);
  }
}
