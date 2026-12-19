import { tokensMatch } from "@/server/security";

// Pure decision logic for src/proxy.ts, kept free of Next.js types so it can be unit tested.

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CAPTURE_PREFIX = "/api/capture";

export type GuardRequest = {
  method: string;
  pathname: string;
  host: string | null;
  origin: string | null;
  secFetchSite: string | null;
  token: string | null;
};

export type GuardConfig = { port: number; captureToken: string | undefined };

export type GuardDecision =
  { allow: true } | { allow: false; status: 401 | 403 | 421; message: string };

/** The only Host values the app answers to. Everything else is DNS rebinding or a misroute. */
export function allowedHosts(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
}

/** The only Origins allowed to make mutating browser requests (pages and server actions). */
export function allowedOrigins(port: number): Set<string> {
  return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
}

function isCapturePath(pathname: string): boolean {
  return pathname === CAPTURE_PREFIX || pathname.startsWith(`${CAPTURE_PREFIX}/`);
}

export function decideRequest(req: GuardRequest, config: GuardConfig): GuardDecision {
  // 1. Host allow-list on every request: blocks DNS rebinding, where a hostile site's domain
  //    resolves to 127.0.0.1 and the browser treats the local app as same-origin with it.
  if (!req.host || !allowedHosts(config.port).has(req.host.toLowerCase())) {
    return { allow: false, status: 421, message: "Misdirected request: unexpected Host header." };
  }

  // 2. Capture routes (extension): shared secret on every method. The extension's Origin is
  //    chrome-extension://..., so the Origin check does not apply here.
  if (isCapturePath(req.pathname)) {
    if (!tokensMatch(req.token, config.captureToken)) {
      return { allow: false, status: 401, message: "Missing or invalid X-Loopwise-Token." };
    }
    return { allow: true };
  }

  // 3. Everything else that mutates (API routes and server actions, which are POSTs to pages):
  //    only the app's own origin. A request with no Origin header (curl, scripts) is not a
  //    browser CSRF vector, so it is allowed.
  if (MUTATING_METHODS.has(req.method.toUpperCase())) {
    if (req.origin !== null && !allowedOrigins(config.port).has(req.origin)) {
      return { allow: false, status: 403, message: "Cross-origin request rejected." };
    }
    if (req.secFetchSite === "cross-site") {
      return { allow: false, status: 403, message: "Cross-site request rejected." };
    }
  }

  return { allow: true };
}
