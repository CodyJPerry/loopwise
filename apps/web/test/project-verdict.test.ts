import { describe, expect, it } from "vitest";
import {
  decideProjectState,
  decideVerdict,
  githubBlobUrl,
  isValidRef,
  parseGithubRepoUrl,
} from "@/lib/project-verdict";
import type { StoryStatus, SubmissionStatus } from "@/lib/project-view";

const stories = [
  { id: "s1", required: true },
  { id: "s2", required: true },
  { id: "s3", required: false },
];
const results = (...statuses: StoryStatus[]) =>
  statuses.map((status, i) => ({ story_id: `s${i + 1}`, status }));

describe("decideVerdict", () => {
  it("is Met only when every required story is met", () => {
    expect(decideVerdict(stories, results("met", "met", "not_yet"))).toEqual({
      verdict: "met",
      requiredMet: 2,
      requiredTotal: 2,
    });
    expect(decideVerdict(stories, results("met", "partly", "met"))).toEqual({
      verdict: "not_yet",
      requiredMet: 1,
      requiredTotal: 2,
    });
  });

  it("counts partly and cannot_tell as not met, and a missing result too", () => {
    expect(decideVerdict(stories, results("cannot_tell", "met")).requiredMet).toBe(1);
    expect(decideVerdict(stories, results("met")).verdict).toBe("not_yet");
    expect(decideVerdict(stories, []).requiredMet).toBe(0);
  });

  it("ignores Bonus stories and is not Met with no required stories", () => {
    expect(decideVerdict(stories, results("met", "met", "met")).verdict).toBe("met");
    expect(decideVerdict([{ id: "s1", required: false }], results("met")).verdict).toBe("not_yet");
  });
});

describe("parseGithubRepoUrl", () => {
  it.each([
    ["https://github.com/octo/hello", { owner: "octo", repo: "hello", ref: null }],
    ["https://github.com/octo/hello/", { owner: "octo", repo: "hello", ref: null }],
    ["  https://github.com/octo/hello.git  ", { owner: "octo", repo: "hello", ref: null }],
    ["https://GitHub.com/octo/my.repo_1", { owner: "octo", repo: "my.repo_1", ref: null }],
    ["https://github.com/octo/hello/tree/main", { owner: "octo", repo: "hello", ref: "main" }],
    [
      "https://github.com/octo/hello/tree/feature/login",
      { owner: "octo", repo: "hello", ref: "feature/login" },
    ],
  ])("accepts %s", (raw, expected) => {
    expect(parseGithubRepoUrl(raw)).toEqual(expected);
  });

  it.each([
    "http://github.com/octo/hello",
    "https://gitlab.com/octo/hello",
    "https://github.com.evil.test/octo/hello",
    "https://evil.test/github.com/octo/hello",
    "https://user@github.com/octo/hello",
    "https://github.com:444/octo/hello",
    "https://github.com/octo",
    "https://github.com/",
    "https://github.com/octo/hello/issues",
    "https://github.com/octo/hello/tree",
    "https://github.com/octo/hello/tree/--upload-pack=x",
    "https://github.com/octo/hello/tree/a..b",
    "https://github.com/octo/hello?tab=readme",
    "https://github.com/-bad/hello",
    "https://github.com/octo/..",
    "https://github.com/octo/hello/tree/%E0%A4%A",
    "https://github.com/octo/hello/tree/%",
    "git@github.com:octo/hello.git",
    "not a url",
    "",
  ])("rejects %j", (raw) => {
    expect(parseGithubRepoUrl(raw)).toBeNull();
  });
});

describe("isValidRef", () => {
  it("rejects option-like and path-escaping names", () => {
    expect(isValidRef("main")).toBe(true);
    expect(isValidRef("release/1.2")).toBe(true);
    expect(isValidRef("-x")).toBe(false);
    expect(isValidRef("a b")).toBe(false);
    expect(isValidRef("a..b")).toBe(false);
    expect(isValidRef("a/")).toBe(false);
    expect(isValidRef("")).toBe(false);
  });
});

describe("githubBlobUrl", () => {
  const base = { owner: "octo", repo: "hello", sha: "abc123" };
  it("links to the commit, with a line or a range", () => {
    expect(githubBlobUrl({ ...base, path: "src/app.ts" })).toBe(
      "https://github.com/octo/hello/blob/abc123/src/app.ts",
    );
    expect(githubBlobUrl({ ...base, path: "src/app.ts", lineStart: 4, lineEnd: 4 })).toMatch(
      /#L4$/,
    );
    expect(githubBlobUrl({ ...base, path: "src/app.ts", lineStart: 4, lineEnd: 9 })).toMatch(
      /#L4-L9$/,
    );
  });

  it("encodes each path segment", () => {
    expect(githubBlobUrl({ ...base, path: "my dir/a#b.ts" })).toBe(
      "https://github.com/octo/hello/blob/abc123/my%20dir/a%23b.ts",
    );
  });
});

describe("decideProjectState", () => {
  const ready = { status: "ready" as const, metAt: null };
  const sub = (status: SubmissionStatus, verdict: "met" | "not_yet" | null = null) => ({
    status,
    verdict,
  });

  it("walks the card label from no brief to Met", () => {
    expect(decideProjectState({ project: null, latest: null })).toBe("no-brief");
    expect(
      decideProjectState({ project: { status: "generating", metAt: null }, latest: null }),
    ).toBe("generating");
    expect(decideProjectState({ project: { status: "failed", metAt: null }, latest: null })).toBe(
      "brief-failed",
    );
    expect(decideProjectState({ project: ready, latest: null })).toBe("brief-ready");
    for (const status of ["queued", "fetching", "reviewing"] as const) {
      expect(decideProjectState({ project: ready, latest: sub(status) })).toBe("in-review");
    }
    expect(decideProjectState({ project: ready, latest: sub("failed") })).toBe("review-failed");
    expect(decideProjectState({ project: ready, latest: sub("ready", "not_yet") })).toBe("not-yet");
    expect(decideProjectState({ project: ready, latest: sub("ready", "met") })).toBe("met");
  });

  it("keeps Met once met_at is set, even when a later review says Not Yet or is running", () => {
    const met = { status: "ready" as const, metAt: new Date() };
    expect(decideProjectState({ project: met, latest: sub("ready", "not_yet") })).toBe("met");
    expect(decideProjectState({ project: met, latest: sub("reviewing") })).toBe("met");
    expect(decideProjectState({ project: met, latest: null })).toBe("met");
  });
});
