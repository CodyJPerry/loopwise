// The repo fetcher against a real temp directory and the system `tar`, with a stub standing in
// for `gh`. No network and no real gh call. Secret-looking fixtures are assembled from parts so
// the file itself holds no token-shaped string.
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MESSAGES,
  buildBundle,
  fetchRepoBundle,
  filePriority,
  isSecretFileName,
  realExecutor,
  redactSecrets,
  type Executor,
} from "@/server/projects/repo";

// ─── A tiny tar writer so the fixtures can hold symlinks and a `..` entry ────

type TarEntry = {
  name: string;
  body?: string | Buffer;
  type?: "file" | "dir" | "symlink";
  link?: string;
};

function header(entry: TarEntry): Buffer {
  const block = Buffer.alloc(512);
  const body = Buffer.isBuffer(entry.body) ? entry.body : Buffer.from(entry.body ?? "");
  const type = entry.type ?? "file";
  block.write(entry.name, 0, 100, "utf8");
  block.write((type === "dir" ? "0000755" : "0000644") + "\0", 100, 8, "ascii");
  block.write("0000000\0", 108, 8, "ascii");
  block.write("0000000\0", 116, 8, "ascii");
  block.write(
    (type === "file" ? body.length : 0).toString(8).padStart(11, "0") + "\0",
    124,
    12,
    "ascii",
  );
  block.write("00000000000\0", 136, 12, "ascii");
  block.write("        ", 148, 8, "ascii");
  block.write(type === "dir" ? "5" : type === "symlink" ? "2" : "0", 156, 1, "ascii");
  if (entry.link) block.write(entry.link, 157, 100, "utf8");
  block.write("ustar\0" + "00", 257, 8, "ascii");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return block;
}

function tarball(entries: TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    parts.push(header(entry));
    if ((entry.type ?? "file") === "file") {
      const body = Buffer.isBuffer(entry.body) ? entry.body : Buffer.from(entry.body ?? "");
      parts.push(body, Buffer.alloc((512 - (body.length % 512)) % 512));
    }
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

const TOP = "octo-hello-abc1234";
const inRepo = (files: Record<string, string | Buffer>, extra: TarEntry[] = []): TarEntry[] => [
  { name: `${TOP}/`, type: "dir" },
  ...Object.entries(files).map(([name, body]) => ({ name: `${TOP}/${name}`, body })),
  ...extra.map((e) => ({ ...e, name: `${TOP}/${e.name}` })),
];

// ─── Stub gh ─────────────────────────────────────────────────────────────────

const SHA = "0123456789abcdef0123456789abcdef01234567";
type Call = { file: string; args: string[] };

function makeExec(
  archive: Buffer,
  meta: Record<string, unknown> = { size: 100, private: true, default_branch: "main" },
  fail: Partial<Record<"repo" | "commit" | "tarball", Error>> = {},
) {
  const calls: Call[] = [];
  const exec: Executor = async (file, args, options) => {
    calls.push({ file, args });
    if (file === "tar") return realExecutor(file, args, options);
    const route = args[1] ?? "";
    if (route.includes("/tarball/")) {
      if (fail.tarball) throw fail.tarball;
      return { stdout: archive };
    }
    if (route.includes("/commits/")) {
      if (fail.commit) throw fail.commit;
      return { stdout: Buffer.from(JSON.stringify({ sha: SHA })) };
    }
    if (fail.repo) throw fail.repo;
    return { stdout: Buffer.from(JSON.stringify(meta)) };
  };
  return { exec, calls };
}

const ghError = (stderr: string, extra: object = {}) =>
  Object.assign(new Error("gh failed"), { stderr, ...extra });

const LIMITS = { repoMaxMb: 50, reviewMaxFiles: 200, reviewMaxBytes: 400_000 };
const request = { owner: "octo", repo: "hello", ref: null };

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(path.join(tmpdir(), "pj-repo-test-"));
});
afterEach(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});

const fetchWith = (
  archive: Buffer,
  over: Parameters<typeof makeExec>[1] = undefined,
  limits = LIMITS,
) => {
  const stub = makeExec(archive, over);
  return {
    ...stub,
    result: () => fetchRepoBundle(request, { exec: stub.exec, ghPath: "gh", limits, tmpRoot }),
  };
};

describe("fetchRepoBundle", () => {
  it("resolves the commit, downloads that sha, builds the bundle and removes the temp dir", async () => {
    const archive = tarball(
      inRepo({ "README.md": "# Hello\n", "src/app.ts": "export const a = 1;\n" }),
    );
    const run = fetchWith(archive);
    const bundle = await run.result();
    expect(bundle.commitSha).toBe(SHA);
    expect(bundle.isPrivate).toBe(true);
    expect(bundle.files.map((f) => f.path)).toEqual(["README.md", "src/app.ts"]);
    expect(bundle.files[1]).toMatchObject({ lineCount: 1 });
    expect(run.calls.map((c) => [c.file, c.args[0], c.args[1]])).toEqual([
      ["gh", "api", "repos/octo/hello"],
      ["gh", "api", "repos/octo/hello/commits/main"],
      ["gh", "api", `repos/octo/hello/tarball/${SHA}`],
      ["tar", "-xzf", expect.stringContaining("repo.tar.gz")],
    ]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("passes the branch through and reports a public repo", async () => {
    const stub = makeExec(tarball(inRepo({ "a.ts": "x\n" })), { size: 5, private: false });
    const bundle = await fetchRepoBundle(
      { owner: "octo", repo: "hello", ref: "feature/login" },
      { exec: stub.exec, ghPath: "gh", limits: LIMITS, tmpRoot },
    );
    expect(bundle.isPrivate).toBe(false);
    expect(stub.calls[1]?.args[1]).toBe("repos/octo/hello/commits/feature/login");
  });

  it.each([
    ["404", ghError("gh: Not Found (HTTP 404)")],
    ["403", ghError("gh: Resource not accessible (HTTP 403)")],
  ])("says the repo can't be seen on %s", async (_name, error) => {
    const run = makeExec(Buffer.alloc(0), undefined, { repo: error });
    await expect(
      fetchRepoBundle(request, { exec: run.exec, ghPath: "gh", limits: LIMITS, tmpRoot }),
    ).rejects.toThrow(MESSAGES.cantSee);
  });

  it("says to install gh when it is missing", async () => {
    const run = makeExec(Buffer.alloc(0), undefined, {
      repo: Object.assign(new Error("x"), { code: "ENOENT" }),
    });
    await expect(
      fetchRepoBundle(request, { exec: run.exec, ghPath: "gh", limits: LIMITS, tmpRoot }),
    ).rejects.toThrow(MESSAGES.noGh);
  });

  it("refuses a repo over the size cap before downloading", async () => {
    const run = fetchWith(Buffer.alloc(0), {
      size: 51 * 1024,
      private: false,
      default_branch: "main",
    });
    await expect(run.result()).rejects.toThrow("This repo is too large to review (over 50 MB).");
    expect(run.calls).toHaveLength(1);
  });

  it("reports a timeout and a network failure with their own messages", async () => {
    const timeout = makeExec(Buffer.alloc(0), undefined, {
      tarball: Object.assign(new Error("t"), { killed: true }),
    });
    await expect(
      fetchRepoBundle(request, { exec: timeout.exec, ghPath: "gh", limits: LIMITS, tmpRoot }),
    ).rejects.toThrow(MESSAGES.timeout);
    const offline = makeExec(Buffer.alloc(0), undefined, {
      tarball: ghError("dial tcp: no such host"),
    });
    await expect(
      fetchRepoBundle(request, { exec: offline.exec, ghPath: "gh", limits: LIMITS, tmpRoot }),
    ).rejects.toThrow(MESSAGES.network);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("refuses an archive that is not a tarball and cleans up", async () => {
    const run = fetchWith(Buffer.from("not a tarball"));
    await expect(run.result()).rejects.toThrow(MESSAGES.extract);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("says so when nothing is reviewable", async () => {
    const run = fetchWith(tarball(inRepo({ "logo.png": Buffer.from([137, 80, 0, 71]) })));
    await expect(run.result()).rejects.toThrow(MESSAGES.empty);
  });

  it("does not let an entry escape the extract directory", async () => {
    const entries = [...inRepo({ "README.md": "hi\n" }), { name: "../escaped.txt", body: "no" }];
    const run = fetchWith(tarball(entries));
    try {
      const bundle = await run.result();
      expect(bundle.files.map((f) => f.path)).not.toContain("../escaped.txt");
    } catch (error) {
      expect((error as Error).message).toBe(MESSAGES.extract);
    }
    expect(existsSync(path.join(tmpRoot, "escaped.txt"))).toBe(false);
    expect(existsSync(path.join(tmpRoot, "extract", "escaped.txt"))).toBe(false);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });
});

describe("what the bundle keeps", () => {
  const minified = "var a=" + "1+".repeat(700) + "1;";
  const aws = "AKIA" + "ABCDEFGHIJKLMNOP";
  const ghToken = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  const anthropic = "sk-ant-" + "api03-abcdefghij1234567890";
  const generic = "sk-" + "abcdefghijklmnopqrstuvwx";
  const slack = "xoxb-" + "1234567890-abcdefghij";
  const privateKey =
    "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX\n-----END RSA PRIVATE KEY-----";
  const password = "hunter2-hunter2-hunter2";

  async function bundleOf(
    files: Record<string, string | Buffer>,
    extra: TarEntry[] = [],
    limits = LIMITS,
  ) {
    return fetchWith(tarball(inRepo(files, extra)), undefined, limits).result();
  }

  it("skips ignored folders, lockfiles, binaries, minified files, symlinks and secret files", async () => {
    const bundle = await bundleOf(
      {
        "README.md": "# Hi\n",
        "src/app.ts": "const a = 1;\n",
        "node_modules/dep/index.js": "x\n",
        "dist/out.js": "x\n",
        "pnpm-lock.yaml": "lock\n",
        "logo.png": "png",
        "blob.dat": Buffer.from([1, 2, 0, 3]),
        "public/app.min.js": "short\n",
        "public/bundle.js": minified,
        ".env": `API_TOKEN=${ghToken}\n`,
        ".env.local": "A=1\n",
        "certs/server.pem": "pem\n",
        "keys/id_rsa": "rsa\n",
        "config/credentials.json": "{}\n",
        "config/my-secrets.txt": "x\n",
        ".npmrc": "//registry/:_authToken=abc\n",
        "service-account-prod.json": "{}\n",
      },
      [{ name: "link-to-etc", type: "symlink", link: "/etc/passwd" }],
    );
    expect(bundle.files.map((f) => f.path).sort()).toEqual(["README.md", "src/app.ts"]);
    expect(bundle.manifest.skipped).toEqual({
      "ignored-dir": 2,
      lockfile: 1,
      binary: 2,
      minified: 2,
      secret: 8,
      symlink: 1,
    });
  });

  it("keeps .env.example and .env.sample but redacts values in them", async () => {
    const bundle = await bundleOf({
      ".env.example": `TOKEN="${password}"\nPORT=3000\n`,
      ".env.sample": "PORT=1\n",
    });
    const example = bundle.files.find((f) => f.path === ".env.example");
    expect(example?.text).toBe('TOKEN="[redacted]"\nPORT=3000\n');
    expect(bundle.files.map((f) => f.path)).toContain(".env.sample");
  });

  it("redacts every secret pattern and never records a value in the manifest", async () => {
    const source = [
      `const aws = "${aws}";`,
      `const gh = "${ghToken}";`,
      `const anthropic = "${anthropic}";`,
      `const openai = "${generic}";`,
      `const slack = "${slack}";`,
      `const password = "${password}";`,
      privateKey,
      "const fine = 'short';",
    ].join("\n");
    const bundle = await bundleOf({ "src/keys.ts": source });
    const text = bundle.files[0]!.text;
    for (const secret of [aws, ghToken, anthropic, generic, slack, password, "MIIBOgIB"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain("const fine = 'short';");
    expect(text).toContain('const password = "[redacted]";');
    expect(bundle.manifest.redactions).toBe(7);
    expect(bundle.manifest.sent[0]).toMatchObject({ path: "src/keys.ts", redactions: 7 });
    const manifestJson = JSON.stringify(bundle.manifest);
    for (const secret of [aws, ghToken, anthropic, generic, slack, password]) {
      expect(manifestJson).not.toContain(secret);
    }
  });

  it("orders by priority when the file cap bites, and counts the rest as cap", async () => {
    const bundle = await bundleOf(
      {
        "docs/notes.txt": "n\n",
        "test/app.test.ts": "t\n",
        "src/app.ts": "a\n",
        "package.json": "{}\n",
        "README.md": "r\n",
        "src/deep/util.ts": "u\n",
      },
      [],
      { ...LIMITS, reviewMaxFiles: 4 },
    );
    expect(bundle.files.map((f) => f.path)).toEqual([
      "README.md",
      "package.json",
      "src/app.ts",
      "src/deep/util.ts",
    ]);
    expect(bundle.manifest.skipped).toEqual({ cap: 2 });
  });

  it("stops at the byte cap but still takes a smaller later file", async () => {
    const bundle = await bundleOf(
      {
        "README.md": "r".repeat(50) + "\n",
        "src/big.ts": "b".repeat(200) + "\n",
        "src/small.ts": "s\n",
      },
      [],
      { ...LIMITS, reviewMaxBytes: 100 },
    );
    expect(bundle.files.map((f) => f.path)).toEqual(["README.md", "src/small.ts"]);
    expect(bundle.manifest.sentBytes).toBe(53);
    expect(bundle.manifest.skipped).toEqual({ cap: 1 });
  });

  it("skips a file over 100 KB", async () => {
    const bundle = await bundleOf({ "README.md": "r\n", "src/huge.ts": "x\n".repeat(60_000) });
    expect(bundle.files.map((f) => f.path)).toEqual(["README.md"]);
    expect(bundle.manifest.skipped).toEqual({ "too-large": 1 });
  });
});

describe("helpers", () => {
  it("ranks README, then manifests and config, source, tests and the rest", () => {
    expect(filePriority("README.md")).toBe(0);
    expect(filePriority("docs/readme.md")).toBe(0);
    expect(filePriority("package.json")).toBe(1);
    expect(filePriority("vite.config.ts")).toBe(1);
    expect(filePriority("tsconfig.json")).toBe(1);
    expect(filePriority("src/app.ts")).toBe(2);
    expect(filePriority("src/app.test.ts")).toBe(3);
    expect(filePriority("tests/a.py")).toBe(3);
    expect(filePriority("docs/guide.txt")).toBe(4);
  });

  it("recognises secret file names", () => {
    for (const name of [
      ".env",
      ".env.production",
      "a/b/server.key",
      "x.p12",
      "id_ed25519.pub",
      ".pypirc",
      "AWS_Credentials",
    ]) {
      expect(isSecretFileName(name)).toBe(true);
    }
    for (const name of [".env.example", ".env.sample", "src/app.ts", "README.md"]) {
      expect(isSecretFileName(name)).toBe(false);
    }
  });

  it("redacts nothing from plain code", () => {
    expect(redactSecrets("const token = getToken();\nconst key = 'abc';\n")).toEqual({
      text: "const token = getToken();\nconst key = 'abc';\n",
      redactions: 0,
    });
  });

  it("buildBundle strips a lone top folder only", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "pj-bundle-test-"));
    try {
      const { mkdir, writeFile } = await import("node:fs/promises");
      await mkdir(path.join(root, "src"));
      await writeFile(path.join(root, "src", "a.ts"), "a\n");
      const limits = { reviewMaxFiles: 10, reviewMaxBytes: 1000 };
      expect((await buildBundle(root, limits)).files.map((f) => f.path)).toEqual(["a.ts"]);
      await writeFile(path.join(root, "README.md"), "r\n");
      expect((await buildBundle(root, limits)).files.map((f) => f.path)).toEqual([
        "README.md",
        "src/a.ts",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("the real executor reports a missing program as ENOENT", async () => {
    await expect(
      realExecutor("loopwise-no-such-program", [], { timeoutMs: 5000, maxBufferBytes: 1000 }),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});
