// Fetches a submitted GitHub repo for review and turns it into a bounded, secret-free bundle.
//
// Rules this file keeps (the model gets no tools, so this is the only way code reaches it):
// - Only `gh` and `tar` run, always through `execFile` with an argument array (no shell), a
//   minimal environment, and a timeout. The repo is read through the owner's own gh login.
// - The download goes into a fresh temp directory that is removed in `finally`.
// - Nothing in the repo is ever executed, and symlinks are never followed.
// - Secret files are dropped by name, and secret-looking text is replaced with `[redacted]`
//   before it enters the bundle. The manifest holds paths, sizes and counts, never a value.
// - The commit is resolved once and the tarball is fetched at that sha, so the review, the
//   evidence links and the stored sha all describe the same files.
import { execFile, type ExecFileOptionsWithBufferEncoding } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getConfig } from "@/config";
import { ServiceError } from "@/server/errors";
import type { BundleFile, RepoManifest, SkipReason } from "./types";

// ─── Limits and name rules ───────────────────────────────────────────────────

const DOWNLOAD_TIMEOUT_MS = 60_000;
const EXTRACT_TIMEOUT_MS = 30_000;
const API_TIMEOUT_MS = 30_000;
/** A file over this size is skipped whole (a bundle of one huge file helps no review). */
const MAX_FILE_BYTES = 100_000;
const BINARY_SNIFF_BYTES = 8192;
const MINIFIED_LINE_CHARS = 1000;
/** Visiting more entries than this means a pathological archive; the rest count as `cap`. */
const MAX_VISITED_ENTRIES = 20_000;

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".turbo",
  "coverage",
  "vendor",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  ".cache",
]);

const LOCKFILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "composer.lock",
  "gemfile.lock",
  "poetry.lock",
  "pipfile.lock",
  "cargo.lock",
  "go.sum",
  "uv.lock",
]);

const BINARY_EXTENSIONS = new Set(
  (
    "png jpg jpeg gif webp bmp ico icns tiff avif svgz psd mp3 wav ogg flac aac m4a mp4 mov avi " +
    "mkv webm woff woff2 ttf otf eot zip gz tgz bz2 xz 7z rar tar jar war class exe dll so dylib " +
    "o a bin dat db sqlite sqlite3 pdf wasm pyc"
  ).split(" "),
);

const SECRET_EXTENSIONS = new Set(["pem", "key", "p12", "pfx", "keystore"]);
const SECRET_EXACT_NAMES = new Set([".npmrc", ".netrc", ".pypirc"]);
const ENV_EXAMPLE_NAMES = new Set([".env.example", ".env.sample"]);

const SOURCE_EXTENSIONS = new Set(
  (
    "ts tsx js jsx mjs cjs py rb go rs java kt swift c h cpp hpp cs php sh bash vue svelte astro " +
    "html css scss sass less sql lua dart ex exs"
  ).split(" "),
);
const MANIFEST_NAMES = new Set([
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "cargo.toml",
  "go.mod",
  "gemfile",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "dockerfile",
  "makefile",
  "tsconfig.json",
  "deno.json",
  "composer.json",
  ".env.example",
  ".env.sample",
]);
const CONFIG_NAME =
  /^(docker-compose|compose|vite\.config|next\.config|webpack\.config|tailwind\.config|eslint\.config|jest\.config|vitest\.config|playwright\.config)\b/i;
const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|\.(test|spec)\.|_test\.|(^|\/)test_/i;

// ─── Redaction ───────────────────────────────────────────────────────────────

const REDACTED = "[redacted]";
const REDACTION_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-ant-[A-Za-z0-9_-]{10,}/g,
  /sk-[A-Za-z0-9]{20,}/g,
  /xox[abposr]-[A-Za-z0-9-]{10,}/g,
];
// Keeps the key and quote so the line still reads; only the value goes.
const GENERIC_SECRET =
  /((?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*)(["'])[^"'\n]{12,}\2/gi;

/** Replaces secret-looking text. Returns the clean text and how many places were replaced. */
export function redactSecrets(text: string): { text: string; redactions: number } {
  let redactions = 0;
  let out = text;
  for (const pattern of REDACTION_PATTERNS) {
    out = out.replace(pattern, () => {
      redactions += 1;
      return REDACTED;
    });
  }
  out = out.replace(GENERIC_SECRET, (_all, head: string, quote: string) => {
    redactions += 1;
    return `${head}${quote}${REDACTED}${quote}`;
  });
  return { text: out, redactions };
}

/** Whether a file must never reach the model, by its name alone. */
export function isSecretFileName(relativePath: string): boolean {
  const name = path.posix.basename(relativePath).toLowerCase();
  if (ENV_EXAMPLE_NAMES.has(name)) return false;
  if (name === ".env" || name.startsWith(".env.")) return true;
  if (SECRET_EXACT_NAMES.has(name)) return true;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (SECRET_EXTENSIONS.has(ext)) return true;
  if (name.startsWith("id_rsa") || name.startsWith("id_ed25519")) return true;
  if (name.includes("credentials") || name.includes("secret")) return true;
  return name.startsWith("service-account") && name.endsWith(".json");
}

// ─── Executor ────────────────────────────────────────────────────────────────

export type ExecOptions = { timeoutMs: number; maxBufferBytes: number; cwd?: string };
export type ExecResult = { stdout: Buffer };
/** Runs a program with an argument array. Rejects with an error that may carry `code` and `stderr`. */
export type Executor = (file: string, args: string[], options: ExecOptions) => Promise<ExecResult>;

/** The environment child processes get: no tokens from this process, no prompts, no colour. */
function childEnv(): Record<string, string> {
  return {
    GH_PROMPT_DISABLED: "1",
    GIT_TERMINAL_PROMPT: "0",
    NO_COLOR: "1",
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
  };
}

export const realExecutor: Executor = (file, args, options) =>
  new Promise((resolve, reject) => {
    const execOptions: ExecFileOptionsWithBufferEncoding = {
      encoding: "buffer",
      timeout: options.timeoutMs,
      maxBuffer: options.maxBufferBytes,
      env: childEnv() as NodeJS.ProcessEnv,
      windowsHide: true,
    };
    if (options.cwd) execOptions.cwd = options.cwd;
    execFile(file, args, execOptions, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(error, { stderr: stderr.toString("utf8") }));
        return;
      }
      resolve({ stdout });
    });
  });

// ─── Errors ──────────────────────────────────────────────────────────────────

export const MESSAGES = {
  noGh: "Install and log in to the GitHub CLI (gh) to submit a repo.",
  cantSee:
    "Loopwise can't see that repo with your GitHub login. Check the address, or run gh auth status.",
  tooLarge: (mb: number) => `This repo is too large to review (over ${mb} MB).`,
  network: "Loopwise could not reach GitHub. Check your connection and try again.",
  timeout: "GitHub took too long to answer. Try again.",
  empty: "That repo has no text files Loopwise can review.",
  extract: "Loopwise could not unpack that repo.",
} as const;

function errorText(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  return typeof stderr === "string" ? stderr : "";
}

function toFetchError(error: unknown): ServiceError {
  if (error instanceof ServiceError) return error;
  const code = (error as { code?: unknown }).code;
  if (code === "ENOENT") return new ServiceError(MESSAGES.noGh, "unavailable");
  const killed = (error as { killed?: unknown }).killed === true;
  if (killed || code === "ETIMEDOUT") return new ServiceError(MESSAGES.timeout, "unavailable");
  const text = errorText(error);
  if (/\b(404|403|401)\b|not found|forbidden|requires authentication|auth login/i.test(text)) {
    return new ServiceError(MESSAGES.cantSee, "not_found");
  }
  return new ServiceError(MESSAGES.network, "unavailable");
}

// ─── Fetch ───────────────────────────────────────────────────────────────────

export type RepoRequest = { owner: string; repo: string; ref: string | null };

export type RepoBundle = {
  commitSha: string;
  isPrivate: boolean;
  files: BundleFile[];
  manifest: RepoManifest;
};

export type FetchDeps = {
  exec?: Executor;
  ghPath?: string;
  limits?: { repoMaxMb: number; reviewMaxFiles: number; reviewMaxBytes: number };
  /** Parent of the temp directory (tests). */
  tmpRoot?: string;
};

const encodePath = (value: string) => value.split("/").map(encodeURIComponent).join("/");

/**
 * Copies the repo with the owner's gh login and builds the bundle the review reads. Throws a
 * ServiceError with a message safe to show. The temp directory is always removed.
 */
export async function fetchRepoBundle(
  request: RepoRequest,
  deps: FetchDeps = {},
): Promise<RepoBundle> {
  const config = getConfig();
  const exec = deps.exec ?? realExecutor;
  const gh = deps.ghPath ?? config.projects.ghPath;
  const limits = deps.limits ?? config.projects;
  const { owner, repo } = request;

  const gitHubApi = async (route: string, timeoutMs: number, maxBufferBytes: number) => {
    try {
      return (await exec(gh, ["api", route], { timeoutMs, maxBufferBytes })).stdout;
    } catch (error) {
      throw toFetchError(error);
    }
  };

  const meta = JSON.parse(
    (await gitHubApi(`repos/${owner}/${repo}`, API_TIMEOUT_MS, 1_000_000)).toString("utf8"),
  ) as { size?: number; private?: boolean; default_branch?: string };
  const sizeKb = typeof meta.size === "number" ? meta.size : 0;
  if (sizeKb > limits.repoMaxMb * 1024) {
    throw new ServiceError(MESSAGES.tooLarge(limits.repoMaxMb), "invalid");
  }

  const ref = request.ref ?? meta.default_branch ?? "HEAD";
  const commit = JSON.parse(
    (
      await gitHubApi(
        `repos/${owner}/${repo}/commits/${encodePath(ref)}`,
        API_TIMEOUT_MS,
        5_000_000,
      )
    ).toString("utf8"),
  ) as { sha?: string };
  const commitSha = commit.sha;
  if (!commitSha || !/^[0-9a-f]{7,64}$/i.test(commitSha)) {
    throw new ServiceError(MESSAGES.cantSee, "not_found");
  }

  const work = await mkdtemp(path.join(deps.tmpRoot ?? tmpdir(), "loopwise-repo-"));
  try {
    const archive = path.join(work, "repo.tar.gz");
    const tarball = await gitHubApi(
      `repos/${owner}/${repo}/tarball/${commitSha}`,
      DOWNLOAD_TIMEOUT_MS,
      (limits.repoMaxMb + 10) * 1024 * 1024,
    );
    await writeFile(archive, tarball);

    const extractDir = path.join(work, "extract");
    await mkdir(extractDir);
    try {
      await exec("tar", ["-xzf", archive, "-C", extractDir], {
        timeoutMs: EXTRACT_TIMEOUT_MS,
        maxBufferBytes: 1_000_000,
      });
    } catch {
      throw new ServiceError(MESSAGES.extract, "invalid");
    }

    const { files, manifest } = await buildBundle(extractDir, limits);
    if (files.length === 0) throw new ServiceError(MESSAGES.empty, "invalid");
    return { commitSha, isPrivate: meta.private === true, files, manifest };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// ─── Bundle ──────────────────────────────────────────────────────────────────

type Candidate = {
  path: string;
  text: string;
  redactions: number;
  priority: number;
};

type Counts = Partial<Record<SkipReason, number>>;

function bump(counts: Counts, reason: SkipReason, by = 1) {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** 0 README, 1 manifests and config, 2 source, 3 tests, 4 everything else. */
export function filePriority(relativePath: string): number {
  const name = path.posix.basename(relativePath);
  const lower = name.toLowerCase();
  if (lower.startsWith("readme")) return 0;
  const depth = relativePath.split("/").length - 1;
  if (MANIFEST_NAMES.has(lower) || CONFIG_NAME.test(name)) return 1;
  if (depth === 0 && /\.(json|ya?ml|toml)$/i.test(lower)) return 1;
  if (TEST_PATH.test(relativePath)) return 3;
  if (SOURCE_EXTENSIONS.has(extensionOf(lower))) return 2;
  return 4;
}

function isMinified(name: string, text: string): boolean {
  if (/\.min\.[a-z0-9]+$/i.test(name)) return true;
  let lineStart = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      if (i - lineStart > MINIFIED_LINE_CHARS) return true;
      lineStart = i + 1;
    }
  }
  return false;
}

function lineCountOf(text: string): number {
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

/** Walks the extracted tree (never following symlinks) and picks the files to send. */
export async function buildBundle(
  extractDir: string,
  limits: { reviewMaxFiles: number; reviewMaxBytes: number },
): Promise<{ files: BundleFile[]; manifest: RepoManifest }> {
  const counts: Counts = {};
  const candidates: Candidate[] = [];
  const rootReal = await realpath(extractDir);
  let visited = 0;

  // GitHub tarballs hold one top folder (`owner-repo-sha`); strip it so paths are repo-relative.
  const top = await readdir(extractDir);
  const base =
    top.length === 1 && (await lstat(path.join(extractDir, top[0]!))).isDirectory()
      ? path.join(extractDir, top[0]!)
      : extractDir;

  async function walk(dir: string, relative: string): Promise<void> {
    const entries = (await readdir(dir)).sort();
    for (const name of entries) {
      visited += 1;
      if (visited > MAX_VISITED_ENTRIES) {
        bump(counts, "cap");
        return;
      }
      const full = path.join(dir, name);
      const rel = relative ? `${relative}/${name}` : name;
      const info = await lstat(full);
      if (info.isSymbolicLink()) {
        bump(counts, "symlink");
        continue;
      }
      // Belt and braces against an entry that resolves outside the extract directory.
      const outside = path.relative(rootReal, await realpath(full)).startsWith("..");
      if (outside) {
        bump(counts, "symlink");
        continue;
      }
      if (info.isDirectory()) {
        if (SKIP_DIRS.has(name)) bump(counts, "ignored-dir");
        else await walk(full, rel);
        continue;
      }
      if (!info.isFile()) {
        bump(counts, "not-text");
        continue;
      }
      await considerFile(full, rel, name, info.size);
    }
  }

  async function considerFile(full: string, rel: string, name: string, size: number) {
    if (isSecretFileName(rel)) return bump(counts, "secret");
    if (LOCKFILES.has(name.toLowerCase())) return bump(counts, "lockfile");
    if (BINARY_EXTENSIONS.has(extensionOf(name))) return bump(counts, "binary");
    if (size > MAX_FILE_BYTES) return bump(counts, "too-large");
    const raw = await readFile(full);
    if (raw.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return bump(counts, "binary");
    const text = raw.toString("utf8");
    if (text.includes("\uFFFD")) return bump(counts, "binary");
    if (isMinified(name, text)) return bump(counts, "minified");
    const cleaned = redactSecrets(text);
    candidates.push({
      path: rel,
      text: cleaned.text,
      redactions: cleaned.redactions,
      priority: filePriority(rel),
    });
  }

  await walk(base, "");

  candidates.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.path.split("/").length - b.path.split("/").length ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );

  const files: BundleFile[] = [];
  const sent: RepoManifest["sent"] = [];
  let sentBytes = 0;
  let redactions = 0;
  for (const candidate of candidates) {
    const bytes = Buffer.byteLength(candidate.text, "utf8");
    if (files.length >= limits.reviewMaxFiles || sentBytes + bytes > limits.reviewMaxBytes) {
      bump(counts, "cap");
      continue;
    }
    files.push({
      path: candidate.path,
      text: candidate.text,
      lineCount: lineCountOf(candidate.text),
    });
    sent.push({ path: candidate.path, bytes, redactions: candidate.redactions });
    sentBytes += bytes;
    redactions += candidate.redactions;
  }
  return { files, manifest: { sent, skipped: counts, redactions, sentBytes } };
}

/** A short stable id for a bundle (for logs and tests); never reveals content. */
export function bundleDigest(files: readonly BundleFile[]): string {
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f.path}\0${f.text}\0`);
  return hash.digest("hex").slice(0, 12);
}
