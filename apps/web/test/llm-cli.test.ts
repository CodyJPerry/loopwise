// The CLI stdout parser and error mapping, against output recorded from the real CLI (2.1.353).
// error-usage-limit.synthetic.json is hand-derived (a real usage-limit reply cannot be triggered
// on demand); the others are verbatim captures.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCliArgs, childEnv, parseCliOutput } from "@/server/llm/claude-cli";
import { LlmError } from "@/server/llm/errors";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", "cli", name), "utf8");

function parseError(run: { stdout: string; stderr?: string; exitCode?: number | null }): LlmError {
  try {
    parseCliOutput({ stderr: "", exitCode: 1, ...run }, 10);
  } catch (error) {
    expect(error).toBeInstanceOf(LlmError);
    return error as LlmError;
  }
  throw new Error("expected parseCliOutput to throw");
}

describe("parseCliOutput", () => {
  it("reads structured_output, usage, cost and session id from a real success", () => {
    const res = parseCliOutput({ stdout: fixture("success.json"), stderr: "", exitCode: 0 }, 1234);
    expect(res.data).toEqual({ ok: true, word: "ready" });
    expect(res.usage).toEqual({
      inputTokens: 2,
      outputTokens: 74,
      cacheReadTokens: 0,
      cacheWriteTokens: 1121,
    });
    expect(res.estCostUsd).toBeCloseTo(0.0002614);
    expect(res.sessionId).toBe("cf43df57-5b84-497d-998e-9667df36c13a");
    expect(res.latencyMs).toBe(1234);
  });

  it("maps a real unknown-model error to a non-retryable api_error", () => {
    const error = parseError({ stdout: fixture("error-unknown-model.json") });
    expect(error.kind).toBe("api_error");
    expect(error.retryable).toBe(false);
    expect(error.detail).toContain("404");
  });

  it("maps a real not-logged-in reply to not_logged_in", () => {
    const error = parseError({ stdout: fixture("error-not-logged-in.json") });
    expect(error.kind).toBe("not_logged_in");
    expect(error.retryable).toBe(false);
    expect(error.learnerMessage).toMatch(/log in/);
  });

  it("maps a usage-limit reply to a retryable usage_limit", () => {
    const error = parseError({ stdout: fixture("error-usage-limit.synthetic.json") });
    expect(error.kind).toBe("usage_limit");
    expect(error.retryable).toBe(true);
  });

  it("treats 529 and 5xx as retryable overload", () => {
    const base = JSON.parse(fixture("error-unknown-model.json"));
    const error = parseError({
      stdout: JSON.stringify({
        ...base,
        api_error_status: 529,
        api_error_type: "overloaded_error",
        result: "Overloaded",
      }),
    });
    expect(error.kind).toBe("overloaded");
    expect(error.retryable).toBe(true);
  });

  it("reports non-JSON stdout as cli_failed with stderr detail", () => {
    const error = parseError({ stdout: "", stderr: "segfault somewhere", exitCode: 139 });
    expect(error.kind).toBe("cli_failed");
    expect(error.detail).toContain("segfault somewhere");
  });

  it("reports a non-success subtype or missing structured output as invalid_output", () => {
    const ok = JSON.parse(fixture("success.json"));
    expect(
      parseError({
        stdout: JSON.stringify({ ...ok, subtype: "error_max_structured_output_retries" }),
      }).kind,
    ).toBe("invalid_output");
    const { structured_output: _drop, ...noData } = ok;
    expect(
      parseError({ stdout: JSON.stringify({ ...noData, result: "I cannot do that." }) }).kind,
    ).toBe("invalid_output");
  });

  it("falls back to JSON in the result text when structured_output is absent", () => {
    const { structured_output: _drop, ...noData } = JSON.parse(fixture("success.json"));
    const res = parseCliOutput({ stdout: JSON.stringify(noData), stderr: "", exitCode: 0 }, 1);
    expect(res.data).toEqual({ ok: true, word: "ready" });
  });
});

describe("CLI invocation", () => {
  it("uses the verified flags, never --bare, and passes the schema as one argument", () => {
    const args = buildCliArgs("claude-opus-5-5", { type: "object" }, "/tmp/x/system.md");
    expect(args).not.toContain("--bare");
    expect(args).toEqual([
      "-p",
      "--output-format",
      "json",
      "--model",
      "claude-opus-5-5",
      "--json-schema",
      '{"type":"object"}',
      "--system-prompt-file",
      "/tmp/x/system.md",
      "--tools",
      "",
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--no-session-persistence",
    ]);
  });

  it("strips API credentials so the CLI uses the subscription login", () => {
    const input = {
      PATH: "/bin",
      ANTHROPIC_API_KEY: "sk-x",
      ANTHROPIC_AUTH_TOKEN: "t",
      HOME: "/h",
    };
    const env = childEnv(input as unknown as NodeJS.ProcessEnv);
    expect(env).toEqual({ PATH: "/bin", HOME: "/h" });
  });

  it("passes only allow-listed variables, keeping app secrets out of the child", () => {
    const input = {
      PATH: "/bin",
      HOME: "/h",
      USER: "me",
      LOGNAME: "me",
      SHELL: "/bin/zsh",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      TMPDIR: "/tmp",
      TERM: "xterm",
      XDG_CONFIG_HOME: "/x",
      CLAUDE_CODE_FOO: "1",
      DATABASE_URL: "postgres://secret",
      LOOPWISE_CAPTURE_TOKEN: "tok",
      NODE_OPTIONS: "--inspect",
      AWS_SECRET_ACCESS_KEY: "aws",
      ANTHROPIC_API_KEY: "sk-x",
    };
    const env = childEnv(input as unknown as NodeJS.ProcessEnv);
    expect(Object.keys(env).sort()).toEqual(
      [
        "CLAUDE_CODE_FOO",
        "HOME",
        "LANG",
        "LC_ALL",
        "LOGNAME",
        "PATH",
        "SHELL",
        "TERM",
        "TMPDIR",
        "USER",
        "XDG_CONFIG_HOME",
      ].sort(),
    );
  });
});
