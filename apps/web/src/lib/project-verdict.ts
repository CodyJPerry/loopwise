// Pure project helpers, safe in client components: the verdict (computed here, never by the
// model), GitHub URL parsing and blob links.
import type {
  BriefStatus,
  ProjectState,
  StoryStatus,
  SubmissionStatus,
  Verdict,
} from "@/lib/project-view";

export const STORY_STATUS_LABEL: Record<StoryStatus, string> = {
  met: "Met",
  partly: "Partly",
  not_yet: "Not yet",
  cannot_tell: "Cannot tell",
};

export type VerdictResult = { verdict: Verdict; requiredMet: number; requiredTotal: number };

/**
 * Met iff every required story has status `met`. Bonus stories never count, and `partly`,
 * `not_yet` and `cannot_tell` all count as not met. A story with no result counts as not met.
 */
export function decideVerdict(
  stories: readonly { id: string; required: boolean }[],
  results: readonly { story_id: string; status: StoryStatus }[],
): VerdictResult {
  const statusOf = new Map(results.map((r) => [r.story_id, r.status]));
  const required = stories.filter((s) => s.required);
  const requiredMet = required.filter((s) => statusOf.get(s.id) === "met").length;
  return {
    verdict: required.length > 0 && requiredMet === required.length ? "met" : "not_yet",
    requiredMet,
    requiredTotal: required.length,
  };
}

// GitHub names: owner 1 to 39 letters, digits and hyphens; repo letters, digits, dot, dash, underscore.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,199}$/;

export type GithubRepo = { owner: string; repo: string; ref: string | null };

/** Whether a branch or tag name is safe to pass to `gh` (no leading dash, no "..", no spaces). */
export function isValidRef(ref: string): boolean {
  return REF.test(ref) && !ref.includes("..") && !ref.endsWith("/") && !ref.endsWith(".lock");
}

/**
 * Accepts only `https://github.com/<owner>/<repo>` with an optional `.git`, trailing slash and
 * `/tree/<branch>`. Anything else (other hosts, http, extra path parts, userinfo, ports, query)
 * returns null.
 */
export function parseGithubRepoUrl(raw: string): GithubRepo | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return null;
  if (url.username || url.password || url.port || url.search) return null;
  const parts = url.pathname.split("/").filter((p, i, all) => p !== "" || i < all.length - 1);
  if (parts[0] === "") parts.shift();
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  const [owner, rawRepo, tree, ...branch] = parts;
  if (!owner || !rawRepo) return null;
  const repo = rawRepo.replace(/\.git$/, "");
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return null;
  if (tree === undefined) return { owner, repo, ref: null };
  if (tree !== "tree" || branch.length === 0) return null;
  let ref: string;
  try {
    ref = decodeURIComponent(branch.join("/"));
  } catch {
    // A malformed escape such as %E0%A4%A is not a branch name.
    return null;
  }
  if (!isValidRef(ref)) return null;
  return { owner, repo, ref };
}

/** The GitHub blob URL of a file at a commit, with an optional line range. */
export function githubBlobUrl(input: {
  owner: string;
  repo: string;
  sha: string;
  path: string;
  lineStart?: number | null;
  lineEnd?: number | null;
}): string {
  const path = input.path.split("/").map(encodeURIComponent).join("/");
  const base = `https://github.com/${input.owner}/${input.repo}/blob/${input.sha}/${path}`;
  const { lineStart, lineEnd } = input;
  if (!lineStart || lineStart < 1) return base;
  return !lineEnd || lineEnd <= lineStart
    ? `${base}#L${lineStart}`
    : `${base}#L${lineStart}-L${lineEnd}`;
}

/** The canonical repo URL the submission stores. */
export const githubRepoUrl = (owner: string, repo: string) => `https://github.com/${owner}/${repo}`;

const IN_FLIGHT: readonly SubmissionStatus[] = ["queued", "fetching", "reviewing"];

/** Whether a submission is still being fetched or reviewed. */
export const isInFlight = (status: SubmissionStatus): boolean => IN_FLIGHT.includes(status);

/**
 * The one label a project card shows. `latest` is the newest submission of any status. A Met
 * review is sticky: once `metAt` is set the state stays `met` even if a later review says Not Yet.
 */
export function decideProjectState(input: {
  project: { status: BriefStatus; metAt: Date | null } | null;
  latest: { status: SubmissionStatus; verdict: Verdict | null } | null;
}): ProjectState {
  const { project, latest } = input;
  if (!project) return "no-brief";
  if (project.status === "generating") return "generating";
  if (project.status === "failed") return "brief-failed";
  if (project.metAt !== null) return "met";
  if (!latest) return "brief-ready";
  if (isInFlight(latest.status)) return "in-review";
  if (latest.status === "failed") return "review-failed";
  return latest.verdict === "met" ? "met" : "not-yet";
}
