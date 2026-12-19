import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/config";
import { decideRequest } from "@/server/request-guard";

// Next.js 16 renamed "middleware" to "proxy". Runs on the Node.js runtime, so node:crypto works.
// Covers pages, server actions and API routes: Host allow-list, Origin guard, capture token.
// The decision logic lives in server/request-guard.ts so it can be unit tested.

export function proxy(request: NextRequest): NextResponse {
  const { port, captureToken } = getConfig();
  const decision = decideRequest(
    {
      method: request.method,
      pathname: request.nextUrl.pathname,
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      token: request.headers.get("x-loopwise-token"),
    },
    { port, captureToken },
  );
  if (decision.allow) return NextResponse.next();

  // Short plain-text body for misdirected hosts; JSON { error } for everything else.
  if (decision.status === 421) {
    return new NextResponse(`${decision.message}\n`, {
      status: 421,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return NextResponse.json({ error: decision.message }, { status: decision.status });
}

export const config = {
  // Everything except Next's static asset routes and the favicon.
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
