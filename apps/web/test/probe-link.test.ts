// probeLink against a local stub server (loopback allowed only through the test option): no web.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probeLink } from "@/server/ingest/url";

let server: http.Server;
let base = "";
const seen: { path: string; range?: string }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ path: req.url ?? "", range: req.headers.range });
    if (req.url === "/ok.pdf") {
      res.writeHead(206, { "content-type": "application/pdf" });
      res.end("%");
    } else if (req.url === "/big.pdf") {
      // A server that ignores Range and starts a large body: the probe must not read it.
      res.writeHead(200, { "content-type": "application/pdf" });
      res.write(Buffer.alloc(64 * 1024));
      setTimeout(() => res.end(), 2000);
    } else if (req.url === "/moved.pdf") {
      res.writeHead(301, { location: "/ok.pdf" });
      res.end();
    } else if (req.url === "/loop") {
      res.writeHead(302, { location: "/loop" });
      res.end();
    } else if (req.url === "/slow.pdf") {
      setTimeout(() => res.end(), 1500);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const probe = (path: string, timeoutMs = 3000) =>
  probeLink(`${base}${path}`, { allowPrivateNetwork: true, timeoutMs });

describe("probeLink", () => {
  it("accepts a live PDF and asks for the first byte only", async () => {
    expect(await probe("/ok.pdf")).toBe(true);
    expect(seen.find((s) => s.path === "/ok.pdf")?.range).toBe("bytes=0-0");
  });

  it("returns as soon as the headers arrive, without reading the body", async () => {
    const started = Date.now();
    expect(await probe("/big.pdf")).toBe(true);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("follows a redirect and drops dead links, loops, timeouts and bad input", async () => {
    expect(await probe("/moved.pdf")).toBe(true);
    expect(await probe("/missing.pdf")).toBe(false);
    expect(await probe("/loop")).toBe(false);
    expect(await probe("/slow.pdf", 300)).toBe(false);
    expect(await probeLink("not a url")).toBe(false);
    expect(await probeLink("ftp://example.com/a.pdf")).toBe(false);
  });

  it("refuses private addresses unless the test option is set", async () => {
    expect(await probeLink(`${base}/ok.pdf`)).toBe(false);
  });
});
