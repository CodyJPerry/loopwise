// The CLI tool policy: every call runs with no tools except the program research call, which gets
// web search and fetch and nothing else. Pure argument tests, no process is spawned.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCliArgs, RESEARCH_TOOLS } from "@/server/llm/claude-cli";

const base = (tools?: Parameters<typeof buildCliArgs>[3]) =>
  buildCliArgs("claude-opus-5-5", { type: "object" }, "/tmp/x/system.md", tools);

describe("buildCliArgs tools", () => {
  it("leaves the default arguments unchanged: no tools", () => {
    const args = base();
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
    expect(base([])).toEqual(args);
    expect(args).not.toContain("--allowedTools");
  });

  it("gives the research call web search and fetch, and only those", () => {
    const args = base(RESEARCH_TOOLS);
    expect(args[args.indexOf("--tools") + 1]).toBe("WebSearch,WebFetch");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("WebSearch,WebFetch");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args).not.toContain("--bare");
    expect(args.join(" ")).not.toMatch(/Bash|Edit|Read|Write/);
  });

  it("drops any tool that is not on the research list", () => {
    const args = base(["WebSearch", "Bash"] as never);
    expect(args[args.indexOf("--tools") + 1]).toBe("WebSearch");
  });

  it("only the research service sets tools on a request", () => {
    const dir = path.join(import.meta.dirname, "../src");
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (
          /\.tsx?$/.test(entry.name) &&
          /tools:\s*RESEARCH_TOOLS/.test(readFileSync(full, "utf8"))
        ) {
          hits.push(path.relative(dir, full));
        }
      }
    };
    walk(dir);
    // Empty until the research call lands; afterwards exactly that one file.
    expect(hits.every((h) => h === "server/drafting/calls.ts")).toBe(true);
  });
});
