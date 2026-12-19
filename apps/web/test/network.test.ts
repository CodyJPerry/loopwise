import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ServiceError } from "@/server/errors";
import { assertPublicLiteral, isPublicAddress } from "@/server/ingest/netguard";
import { fetchHtml } from "@/server/ingest/url";

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.5",
  ])("blocks %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.15.0.1",
    "172.32.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it("rejects things that are not addresses", () => {
    expect(isPublicAddress("example.com")).toBe(false);
  });
});

describe("assertPublicLiteral", () => {
  it.each(["localhost", "app.localhost", "127.0.0.1", "[::1]", "192.168.0.10", "169.254.169.254"])(
    "refuses %s",
    (host) => {
      expect(() => assertPublicLiteral(host)).toThrow(ServiceError);
    },
  );

  it("passes ordinary hostnames and public literals", () => {
    expect(() => assertPublicLiteral("developer.mozilla.org")).not.toThrow();
    expect(() => assertPublicLiteral("8.8.8.8")).not.toThrow();
  });
});

describe("fetchHtml against a local server", () => {
  let server: Server;
  let base: string;
  const allow = { allowPrivateNetwork: true };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? "/";
      if (url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><body><h1>Hello</h1><p>World</p></body></html>");
      } else if (url === "/gzip") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        res.end(zlib.gzipSync("<html><body><p>zipped héllo</p></body></html>"));
      } else if (url === "/redirect") {
        res.writeHead(302, { location: "/page" });
        res.end();
      } else if (url === "/loop") {
        res.writeHead(302, { location: "/loop" });
        res.end();
      } else if (url === "/to-metadata") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
      } else if (url === "/json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      } else if (url === "/pdf") {
        res.writeHead(200, { "content-type": "application/pdf" });
        res.end("%PDF-1.4");
      } else if (url === "/big") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("x".repeat(2 * 1024 * 1024));
      } else if (url === "/slow") {
        res.writeHead(200, { "content-type": "text/html" });
        res.write("<html>");
      } else if (url === "/missing") {
        res.writeHead(404).end();
      } else if (url === "/forbidden") {
        res.writeHead(403).end();
      } else {
        res.writeHead(500).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("fetches html and follows redirects", async () => {
    expect((await fetchHtml(`${base}/page`, allow)).html).toContain("<h1>Hello</h1>");
    const redirected = await fetchHtml(`${base}/redirect`, allow);
    expect(redirected.finalUrl).toBe(`${base}/page`);
  });

  it("decompresses gzip and decodes utf-8", async () => {
    expect((await fetchHtml(`${base}/gzip`, allow)).html).toContain("zipped héllo");
  });

  it("blocks loopback by default (SSRF guard)", async () => {
    await expect(fetchHtml(`${base}/page`)).rejects.toThrow(/private or local network/);
  });

  it("refuses non-http protocols", async () => {
    await expect(fetchHtml("file:///etc/passwd", allow)).rejects.toThrow(/http/);
    await expect(fetchHtml("ftp://example.com/x", allow)).rejects.toThrow(/http/);
  });

  it("refuses non-HTML content types with a useful message", async () => {
    await expect(fetchHtml(`${base}/json`, allow)).rejects.toThrow(/not a web page/);
    await expect(fetchHtml(`${base}/pdf`, allow)).rejects.toThrow(/PDF/);
  });

  it("enforces the byte cap", async () => {
    await expect(fetchHtml(`${base}/big`, { ...allow, maxBytes: 1024 * 1024 })).rejects.toThrow(
      /too big/,
    );
  });

  it("times out", async () => {
    await expect(fetchHtml(`${base}/slow`, { ...allow, timeoutMs: 200 })).rejects.toThrow(
      /too long/,
    );
  });

  it("stops redirect loops", async () => {
    await expect(fetchHtml(`${base}/loop`, allow)).rejects.toThrow(/redirected too many times/);
  });

  it("maps status codes to learner messages", async () => {
    await expect(fetchHtml(`${base}/missing`, allow)).rejects.toThrow(/not found/);
    await expect(fetchHtml(`${base}/forbidden`, allow)).rejects.toThrow(/login/);
  });
});
