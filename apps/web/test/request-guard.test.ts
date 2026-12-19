import { describe, expect, it } from "vitest";
import { decideRequest, type GuardRequest } from "@/server/request-guard";

const config = { port: 3737, captureToken: "secret-token-value" };
const base: GuardRequest = {
  method: "GET",
  pathname: "/",
  host: "127.0.0.1:3737",
  origin: null,
  secFetchSite: null,
  token: null,
};
const decide = (over: Partial<GuardRequest>) => decideRequest({ ...base, ...over }, config);

describe("Host allow-list", () => {
  it("allows 127.0.0.1 and localhost on the configured port", () => {
    expect(decide({}).allow).toBe(true);
    expect(decide({ host: "localhost:3737" }).allow).toBe(true);
  });

  it.each([
    "evil.example:3737",
    "evil.example",
    "127.0.0.1",
    "127.0.0.1:9999",
    "localhost.evil.com:3737",
  ])("rejects Host %s with 421", (host) => {
    expect(decide({ host })).toMatchObject({ allow: false, status: 421 });
  });

  it("rejects a missing Host", () => {
    expect(decide({ host: null })).toMatchObject({ allow: false, status: 421 });
  });

  it("applies to pages, API routes and capture routes alike", () => {
    for (const pathname of ["/topics/x", "/api/topics/x/status", "/api/capture"]) {
      expect(
        decide({ pathname, host: "evil.example:3737", token: config.captureToken }),
      ).toMatchObject({
        allow: false,
        status: 421,
      });
    }
  });
});

describe("Origin guard", () => {
  it("rejects a foreign Origin on mutating API routes and server actions", () => {
    for (const pathname of ["/api/topics/x/sources/upload", "/topics/x"]) {
      expect(decide({ method: "POST", pathname, origin: "https://evil.example" })).toMatchObject({
        allow: false,
        status: 403,
      });
    }
  });

  it("does not trust an Origin that merely matches the Host header", () => {
    // Host passes the allow-list; the Origin of a rebinding page would be the attacker's domain.
    expect(decide({ method: "POST", origin: "http://evil.example:3737" })).toMatchObject({
      status: 403,
    });
    expect(decide({ method: "POST", origin: "null" })).toMatchObject({ status: 403 });
  });

  it("allows the app's own origins and requests without Origin", () => {
    expect(decide({ method: "POST", origin: "http://127.0.0.1:3737" }).allow).toBe(true);
    expect(decide({ method: "POST", origin: "http://localhost:3737" }).allow).toBe(true);
    expect(decide({ method: "POST" }).allow).toBe(true);
  });

  it("rejects cross-site fetches and ignores GET origins", () => {
    expect(decide({ method: "POST", secFetchSite: "cross-site" })).toMatchObject({ status: 403 });
    expect(decide({ method: "GET", origin: "https://evil.example" }).allow).toBe(true);
  });
});

describe("capture token", () => {
  const capture = { pathname: "/api/capture/topics" };

  it("requires the token on every method", () => {
    expect(decide({ ...capture })).toMatchObject({ allow: false, status: 401 });
    expect(decide({ ...capture, token: "wrong" })).toMatchObject({ status: 401 });
    expect(decide({ ...capture, method: "POST", pathname: "/api/capture" })).toMatchObject({
      status: 401,
    });
  });

  it("accepts the right token even from an extension origin", () => {
    expect(
      decide({
        ...capture,
        method: "POST",
        origin: "chrome-extension://abc",
        token: config.captureToken,
      }).allow,
    ).toBe(true);
  });

  it("rejects everything when no token is configured", () => {
    expect(
      decideRequest(
        { ...base, ...capture, token: "anything" },
        { port: 3737, captureToken: undefined },
      ),
    ).toMatchObject({ status: 401 });
  });
});
