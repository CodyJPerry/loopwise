import { describe, expect, it } from "vitest";
import { isConfigured, parseSettings } from "../src/lib/settings";

describe("parseSettings", () => {
  it("defaults the app URL and token", () => {
    const settings = parseSettings({});
    expect(settings).toEqual({ appUrl: "http://127.0.0.1:3737", token: "" });
    expect(isConfigured(settings)).toBe(false);
  });

  it("keeps stored values and trims the token", () => {
    const settings = parseSettings({
      appUrl: "http://localhost:4000",
      token: " abc \n",
      lastTopicId: "t1",
    });
    expect(settings).toEqual({ appUrl: "http://localhost:4000", token: "abc", lastTopicId: "t1" });
    expect(isConfigured(settings)).toBe(true);
  });

  it("ignores values of the wrong type", () => {
    expect(parseSettings({ appUrl: 42, token: null, lastTopicId: {} })).toEqual({
      appUrl: "http://127.0.0.1:3737",
      token: "",
    });
  });
});
