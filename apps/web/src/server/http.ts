import { NextResponse } from "next/server";
import { ServiceError } from "@/server/errors";

const STATUS_BY_CODE = { not_found: 404, invalid: 400, conflict: 409, unavailable: 503 } as const;

/** ServiceError messages are written for the learner; anything else is logged and hidden. */
export function errorResponse(error: unknown): NextResponse {
  if (error instanceof ServiceError) {
    return NextResponse.json({ error: error.message }, { status: STATUS_BY_CODE[error.code] });
  }
  console.error("[api] unexpected error:", error);
  return NextResponse.json({ error: "Something went wrong on the server." }, { status: 500 });
}
