import { describe, expect, it } from "vitest";
import {
  DEFAULT_RULES,
  countWords,
  describeCall,
  draftKey,
  errorSummary,
  formatValue,
  parseDraft,
  stoppedMessage,
} from "@/lib/challenge";

describe("formatValue", () => {
  it("writes JavaScript literals with readable spacing, keeping commas inside strings", () => {
    expect(formatValue(["a,b", 1, null, true], "javascript")).toBe('["a,b", 1, null, true]');
    expect(formatValue({ name: "x", "two words": [1] }, "javascript")).toBe(
      '{ name: "x", "two words": [1] }',
    );
    expect(formatValue(undefined, "javascript")).toBe("undefined");
    expect(formatValue({}, "typescript")).toBe("{}");
  });

  it("writes Python literals: True, False, None", () => {
    expect(formatValue([true, false, null, "s"], "python")).toBe('[True, False, None, "s"]');
    expect(formatValue({ a: [1, 2] }, "python")).toBe('{"a": [1, 2]}');
  });

  it("shortens very long values", () => {
    const text = formatValue("x".repeat(1000), "javascript");
    expect(text.length).toBe(400);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("describeCall", () => {
  it("shows the call with arguments", () => {
    expect(
      describeCall("labelAll", { args: [["ant", "bee"], "tiny-"] }, "javascript", "function"),
    ).toBe('labelAll(["ant", "bee"], "tiny-")');
  });
  it("shows follow-up calls on the returned function", () => {
    expect(
      describeCall("makeCounter", { args: [], calls: [[], [5]] }, "javascript", "function"),
    ).toBe("makeCounter(), then call the result: () (5)");
  });
  it("uses Python literals and a plain phrase for stdout programs", () => {
    expect(describeCall("f", { args: [true] }, "python", "function")).toBe("f(True)");
    expect(describeCall("main", { args: [] }, "python", "stdout")).toBe("run the program");
  });
});

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe("stoppedMessage", () => {
  it("explains timeouts, memory and output limits in plain words", () => {
    expect(stoppedMessage("timeout", DEFAULT_RULES)).toBe(
      "Stopped after 2 s, possible infinite loop.",
    );
    expect(stoppedMessage("memory", DEFAULT_RULES)).toContain("64 MB");
    expect(stoppedMessage("too_much_output", DEFAULT_RULES)).toContain("10 KB");
    expect(stoppedMessage("ok", DEFAULT_RULES)).toBeNull();
    expect(stoppedMessage("error", DEFAULT_RULES)).toBeNull();
  });
  it("never uses em dashes", () => {
    for (const status of ["timeout", "memory", "too_much_output"] as const) {
      expect(stoppedMessage(status, DEFAULT_RULES)).not.toMatch(DASHES);
    }
  });
});

describe("errorSummary and countWords", () => {
  it("splits the first line from the location", () => {
    expect(errorSummary("ReferenceError: prefix is not defined\n  at line 2")).toEqual({
      head: "ReferenceError: prefix is not defined",
      rest: "at line 2",
    });
    expect(errorSummary(undefined)).toBeNull();
  });
  it("counts words like the server does", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("  the inner  function\nkeeps a reference ")).toBe(6);
  });
});

describe("drafts", () => {
  it("keys drafts by activity id", () => {
    expect(draftKey("abc")).toBe("loopwise:challenge:abc");
  });
  it("parses stored drafts and rejects malformed ones", () => {
    expect(parseDraft(JSON.stringify({ code: "x", explanation: "y", savedAt: 5 }))).toEqual({
      code: "x",
      explanation: "y",
      savedAt: 5,
    });
    expect(parseDraft(JSON.stringify({ code: "x" }))).toEqual({
      code: "x",
      explanation: "",
      savedAt: 0,
    });
    expect(parseDraft("{not json")).toBeNull();
    expect(parseDraft(JSON.stringify({ code: 3 }))).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });
});
