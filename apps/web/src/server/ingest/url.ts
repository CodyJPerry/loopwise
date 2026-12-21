// Fetches an HTML page: http(s) only, 15 s timeout, 10 MB cap, HTML content types only,
// generic user agent, manual redirects (each hop re-checked), connect-time SSRF guard.
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import type { IncomingMessage } from "node:http";
import { ServiceError } from "@/server/errors";
import { assertPublicLiteral, guardedLookup } from "./netguard";

export const FETCH_TIMEOUT_MS = 15_000;
export const FETCH_MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; reader/1.0)";

export type FetchedPage = { html: string; finalUrl: string };

export type FetchOptions = {
  /** Tests only: allow loopback so a local fixture server can be fetched. */
  allowPrivateNetwork?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
};

function isHtmlType(contentType: string): boolean {
  return /^(text\/html|application\/xhtml\+xml)\b/i.test(contentType.trim());
}

function decodeBody(bytes: Buffer, contentType: string): string {
  const declared = /charset=["']?([\w.:-]+)/i.exec(contentType)?.[1];
  const sniffed = /<meta[^>]+charset=["']?([\w.:-]+)/i.exec(
    bytes.subarray(0, 2048).toString("latin1"),
  )?.[1];
  for (const label of [declared, sniffed, "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Unknown charset label: try the next candidate.
    }
  }
  return bytes.toString("utf8");
}

function requestOnce(
  url: URL,
  options: Required<Pick<FetchOptions, "timeoutMs" | "maxBytes">> & { allowPrivate: boolean },
): Promise<{ response: IncomingMessage; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(
      url,
      {
        method: "GET",
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "accept-encoding": "gzip, deflate, br",
        },
        lookup: options.allowPrivate ? undefined : guardedLookup,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          return resolve({ response, body: Buffer.alloc(0) });
        }
        const contentType = String(response.headers["content-type"] ?? "");
        if (status >= 200 && status < 300 && !isHtmlType(contentType)) {
          response.destroy();
          return reject(notHtml(contentType));
        }

        const encoding = String(response.headers["content-encoding"] ?? "").toLowerCase();
        let stream: NodeJS.ReadableStream = response;
        if (encoding === "gzip") stream = response.pipe(zlib.createGunzip());
        else if (encoding === "deflate") stream = response.pipe(zlib.createInflate());
        else if (encoding === "br") stream = response.pipe(zlib.createBrotliDecompress());

        const chunks: Buffer[] = [];
        let total = 0;
        stream.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > options.maxBytes) {
            request.destroy();
            reject(
              new ServiceError(
                `That page is larger than ${Math.round(options.maxBytes / 1024 / 1024)} MB, which is too big to read.`,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => resolve({ response, body: Buffer.concat(chunks) }));
        stream.on("error", (error) => reject(error));
      },
    );
    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new ServiceError("That page took too long to respond (over 15 seconds)."));
    });
    request.on("error", (error) => reject(error));
    request.end();
  });
}

function notHtml(contentType: string): ServiceError {
  const kind = contentType.split(";")[0]?.trim() || "an unknown file type";
  if (/pdf/i.test(kind)) {
    return new ServiceError("That link is a PDF. Download it and add it with Upload instead.");
  }
  return new ServiceError(`That link is not a web page (it returned ${kind}).`);
}

function describeNetworkError(error: unknown): ServiceError {
  if (error instanceof ServiceError) return error;
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new ServiceError("That address could not be found. Check the link for typos.");
  }
  if (code === "ECONNREFUSED" || code === "ECONNRESET") {
    return new ServiceError("The site refused the connection.");
  }
  if (code === "ETIMEDOUT") return new ServiceError("The site took too long to respond.");
  return new ServiceError("That page could not be reached.");
}

export async function fetchHtml(rawUrl: string, options: FetchOptions = {}): Promise<FetchedPage> {
  const settings = {
    timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? FETCH_MAX_BYTES,
    allowPrivate: options.allowPrivateNetwork ?? false,
  };

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ServiceError("That does not look like a web address.");
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new ServiceError("Only http:// and https:// links can be read.");
    }
    if (!settings.allowPrivate) assertPublicLiteral(url.hostname);

    let result: { response: IncomingMessage; body: Buffer };
    try {
      result = await requestOnce(url, settings);
    } catch (error) {
      throw describeNetworkError(error);
    }

    const status = result.response.statusCode ?? 0;
    const location = result.response.headers.location;
    if (status >= 300 && status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    if (status === 401 || status === 403) {
      throw new ServiceError(
        "That page needs a login or blocks automated reading. Open it in your browser and use the extension instead.",
      );
    }
    if (status === 404 || status === 410) throw new ServiceError("That page was not found (404).");
    if (status < 200 || status >= 300) {
      throw new ServiceError(`The site returned an error (${status}).`);
    }
    const contentType = String(result.response.headers["content-type"] ?? "");
    return { html: decodeBody(result.body, contentType), finalUrl: url.toString() };
  }
  throw new ServiceError("That link redirected too many times.");
}

/**
 * Whether a link answers with a success status, for any content type (used to drop dead research
 * links, PDFs included). Same guards as `fetchHtml` (http(s) only, public addresses, manual
 * redirects re-checked, timeout), but it asks for the first byte only and destroys the response
 * as soon as the headers arrive, so no body is ever downloaded.
 */
export async function probeLink(
  rawUrl: string,
  options: { timeoutMs?: number; allowPrivateNetwork?: boolean } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    try {
      if (!options.allowPrivateNetwork) assertPublicLiteral(url.hostname);
    } catch {
      return false;
    }
    const current = url;
    const result = await new Promise<{ status: number; location?: string }>((resolve) => {
      const transport = current.protocol === "https:" ? https : http;
      const request = transport.request(
        current,
        {
          method: "GET",
          headers: { "user-agent": USER_AGENT, range: "bytes=0-0", accept: "*/*" },
          lookup: options.allowPrivateNetwork ? undefined : guardedLookup,
        },
        (response) => {
          const location = response.headers.location;
          const status = response.statusCode ?? 0;
          response.destroy();
          resolve({ status, location });
        },
      );
      request.setTimeout(timeoutMs, () => request.destroy());
      request.on("error", () => resolve({ status: 0 }));
      request.end();
    });
    if (result.status >= 300 && result.status < 400 && result.location) {
      try {
        url = new URL(result.location, url);
      } catch {
        return false;
      }
      continue;
    }
    return result.status >= 200 && result.status < 300;
  }
  return false;
}
