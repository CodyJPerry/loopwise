import { describe, expect, it, vi } from "vitest";
import {
  errorFromResponse,
  LoopwiseApi,
  parseCaptureResponse,
  parseTopicsResponse,
  TOKEN_HEADER,
} from "../src/lib/api";
import { buildPayload } from "../src/lib/payload";
import { CAPTURED_AT } from "./fixtures";

describe("parseTopicsResponse", () => {
  it("parses the topic list", () => {
    const body = JSON.stringify([
      { id: "t1", title: "Closures", depth: "learn" },
      { id: "t2", title: "Rust", depth: "master", extra: true },
    ]);
    expect(parseTopicsResponse(200, body)).toEqual({
      ok: true,
      value: [
        { id: "t1", title: "Closures", depth: "learn" },
        { id: "t2", title: "Rust", depth: "master" },
      ],
    });
  });

  it("accepts a { topics } wrapper, skips items without ids and defaults odd depths", () => {
    const body = JSON.stringify({
      topics: [{ id: "t1", title: "", depth: "deep" }, { title: "no id" }, null],
    });
    expect(parseTopicsResponse(200, body)).toEqual({
      ok: true,
      value: [{ id: "t1", title: "Untitled topic", depth: "learn" }],
    });
  });

  it("returns an empty list for no topics", () => {
    expect(parseTopicsResponse(200, "[]")).toEqual({ ok: true, value: [] });
  });

  it("flags a malformed body", () => {
    const result = parseTopicsResponse(200, "<html>oops</html>");
    expect(result.ok === false && result.error.kind).toBe("malformed");
  });

  it("maps 401 to unauthorized", () => {
    const result = parseTopicsResponse(401, JSON.stringify({ error: "Invalid token" }));
    expect(result.ok === false && result.error.kind).toBe("unauthorized");
  });
});

describe("parseCaptureResponse", () => {
  it("reads { sourceId, topicId }", () => {
    expect(parseCaptureResponse(201, JSON.stringify({ sourceId: "s1", topicId: "t1" }))).toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t1" },
    });
  });

  it("accepts { id } and snake_case", () => {
    expect(parseCaptureResponse(200, JSON.stringify({ id: "s1", topic_id: "t1" }))).toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t1" },
    });
  });

  it("reads the app's actual 201 shape { source_id, topic_id, topic_path }", () => {
    const body = JSON.stringify({ source_id: "s1", topic_id: "t1", topic_path: "/topics/t1" });
    expect(parseCaptureResponse(201, body)).toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t1" },
    });
  });

  it("appends validation details from a 400", () => {
    const body = JSON.stringify({
      error: "The capture is not valid.",
      details: ["/text: must NOT have fewer than 1 characters", 3],
    });
    const result = parseCaptureResponse(400, body);
    expect(result.ok === false && result.error.message).toBe(
      "The capture is not valid. /text: must NOT have fewer than 1 characters",
    );
  });

  it("accepts a nested source object", () => {
    expect(
      parseCaptureResponse(200, JSON.stringify({ source: { id: "s1", topicId: "t1" } })),
    ).toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t1" },
    });
  });

  it("treats a 2xx with an unreadable body as sent", () => {
    expect(parseCaptureResponse(202, "")).toEqual({
      ok: true,
      value: { sourceId: null, topicId: null },
    });
  });

  it("surfaces the server's error message for 4xx and 5xx", () => {
    const rejected = parseCaptureResponse(400, JSON.stringify({ error: "Topic not found" }));
    expect(rejected).toEqual({
      ok: false,
      error: { kind: "rejected", status: 400, message: "Topic not found" },
    });
    const failed = parseCaptureResponse(500, JSON.stringify({ error: "Database is down" }));
    expect(failed.ok === false && failed.error).toEqual({
      kind: "server",
      status: 500,
      message: "Database is down",
    });
  });

  it("falls back to a generic message when the error body is not JSON", () => {
    expect(errorFromResponse(413, "Payload Too Large").message).toMatch(/HTTP 413/);
    expect(errorFromResponse(502, "").message).toMatch(/HTTP 502/);
  });
});

describe("LoopwiseApi", () => {
  const payload = buildPayload(
    { mode: "fulltext", title: "Page", url: "https://example.com/", siteName: null, text: "Body" },
    { kind: "existing", topicId: "t9" },
    CAPTURED_AT,
  );

  it("sends the token header and JSON body to /api/capture", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ sourceId: "s1", topicId: "t9" }), { status: 201 }),
    );
    const api = new LoopwiseApi("http://127.0.0.1:3737", "secret", fetchImpl);
    await expect(api.sendCapture(payload)).resolves.toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t9" },
    });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3737/api/capture");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get(TOKEN_HEADER)).toBe("secret");
    expect(JSON.parse(init.body as string)).toEqual(payload);
  });

  it("falls back to the payload's topic_id when the server omits topicId", async () => {
    const api = new LoopwiseApi(
      "http://127.0.0.1:3737",
      "secret",
      async () => new Response(JSON.stringify({ id: "s1" })),
    );
    await expect(api.sendCapture(payload)).resolves.toEqual({
      ok: true,
      value: { sourceId: "s1", topicId: "t9" },
    });
  });

  it("reports the app as unreachable when fetch throws", async () => {
    const api = new LoopwiseApi("http://127.0.0.1:3737", "secret", async () => {
      throw new TypeError("Failed to fetch");
    });
    const result = await api.listTopics();
    expect(result.ok === false && result.error).toEqual({
      kind: "unreachable",
      message: "Cannot reach Loopwise at http://127.0.0.1:3737. Is it running (pnpm dev)?",
    });
  });

  it("lists topics from /api/capture/topics", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify([{ id: "t1", title: "A", depth: "skim" }])),
    );
    const api = new LoopwiseApi("http://localhost:4000", "tok", fetchImpl);
    await expect(api.listTopics()).resolves.toEqual({
      ok: true,
      value: [{ id: "t1", title: "A", depth: "skim" }],
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(
      "http://localhost:4000/api/capture/topics",
    );
  });
});
