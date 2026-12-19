// Talks to the local Loopwise app. Parsing is pure; the fetch function is injected for tests.
import type { CapturePayload } from "contracts/capture";
import type { Depth, Topic } from "./types";

export const TOKEN_HEADER = "X-Loopwise-Token";
const REQUEST_TIMEOUT_MS = 15_000;
const SEND_TIMEOUT_MS = 60_000;

export type ApiErrorKind = "unreachable" | "unauthorized" | "rejected" | "server" | "malformed";

export interface ApiError {
  kind: ApiErrorKind;
  message: string;
  status?: number;
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

export interface CaptureReceipt {
  sourceId: string | null;
  topicId: string | null;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const DEPTHS: readonly Depth[] = ["skim", "learn", "master"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(bodyText: string): unknown {
  try {
    return JSON.parse(bodyText);
  } catch {
    return undefined;
  }
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return null;
}

/** Appends validation details such as `{ error, details: ["/text: ..."] }` to the main message. */
function withDetails(message: string | null, details: unknown): string | null {
  if (!message) return null;
  if (!Array.isArray(details)) return message;
  const lines = details.filter((item): item is string => typeof item === "string" && item !== "");
  return lines.length > 0 ? `${message} ${lines.join("; ")}` : message;
}

/** Maps a non-2xx response to a message the popup can show as is. */
export function errorFromResponse(status: number, bodyText: string): ApiError {
  const body = parseJson(bodyText);
  const serverMessage = isRecord(body)
    ? withDetails(stringField(body, "error", "message"), body.details)
    : null;

  if (status === 401 || status === 403) {
    return {
      kind: "unauthorized",
      status,
      message: "Loopwise rejected the token. Paste LOOPWISE_CAPTURE_TOKEN from .env into Options.",
    };
  }
  if (status >= 400 && status < 500) {
    return {
      kind: "rejected",
      status,
      message: serverMessage ?? `Loopwise could not accept this capture (HTTP ${status}).`,
    };
  }
  return {
    kind: "server",
    status,
    message:
      serverMessage ?? `Loopwise hit an error (HTTP ${status}). Check the terminal running it.`,
  };
}

/** GET /api/capture/topics body: [{ id, title, depth }]. Unknown depths fall back to "learn". */
export function parseTopicsResponse(status: number, bodyText: string): ApiResult<Topic[]> {
  if (status < 200 || status >= 300)
    return { ok: false, error: errorFromResponse(status, bodyText) };

  const body = parseJson(bodyText);
  const list = Array.isArray(body)
    ? body
    : isRecord(body) && Array.isArray(body.topics)
      ? body.topics
      : null;
  if (!list) {
    return {
      ok: false,
      error: { kind: "malformed", status, message: "Loopwise sent an unexpected topic list." },
    };
  }

  const topics: Topic[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = stringField(item, "id");
    if (!id) continue;
    const title = stringField(item, "title") ?? "Untitled topic";
    const depth = DEPTHS.includes(item.depth as Depth) ? (item.depth as Depth) : "learn";
    topics.push({ id, title, depth });
  }
  return { ok: true, value: topics };
}

/**
 * POST /api/capture body: at least { sourceId, topicId }; { id } is accepted for the source and
 * snake_case or a nested { source: {...} } shape are tolerated so small server changes do not
 * break the popup. A 2xx with an unreadable body still counts as sent.
 */
export function parseCaptureResponse(status: number, bodyText: string): ApiResult<CaptureReceipt> {
  if (status < 200 || status >= 300)
    return { ok: false, error: errorFromResponse(status, bodyText) };

  const body = parseJson(bodyText);
  if (!isRecord(body)) return { ok: true, value: { sourceId: null, topicId: null } };

  const nested = isRecord(body.source) ? body.source : {};
  return {
    ok: true,
    value: {
      sourceId:
        stringField(body, "sourceId", "source_id", "id") ?? stringField(nested, "id", "sourceId"),
      topicId:
        stringField(body, "topicId", "topic_id") ?? stringField(nested, "topicId", "topic_id"),
    },
  };
}

export class LoopwiseApi {
  constructor(
    private readonly appUrl: string,
    private readonly token: string,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
  ) {}

  async listTopics(): Promise<ApiResult<Topic[]>> {
    const response = await this.request(
      "/api/capture/topics",
      { method: "GET" },
      REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) return response;
    return parseTopicsResponse(response.value.status, response.value.body);
  }

  async sendCapture(payload: CapturePayload): Promise<ApiResult<CaptureReceipt>> {
    const response = await this.request(
      "/api/capture",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      SEND_TIMEOUT_MS,
    );
    if (!response.ok) return response;
    const parsed = parseCaptureResponse(response.value.status, response.value.body);
    if (parsed.ok && parsed.value.topicId === null && payload.topic_id) {
      return { ok: true, value: { ...parsed.value, topicId: payload.topic_id } };
    }
    return parsed;
  }

  private async request(
    path: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<ApiResult<{ status: number; body: string }>> {
    const headers = new Headers(init.headers);
    headers.set(TOKEN_HEADER, this.token);
    try {
      const response = await this.fetchImpl(`${this.appUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: true, value: { status: response.status, body: await response.text() } };
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      return {
        ok: false,
        error: {
          kind: "unreachable",
          message: timedOut
            ? `Loopwise at ${this.appUrl} did not answer in time.`
            : `Cannot reach Loopwise at ${this.appUrl}. Is it running (pnpm dev)?`,
        },
      };
    }
  }
}
