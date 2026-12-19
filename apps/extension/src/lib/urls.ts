// Pure URL logic: which pages Chrome lets an extension read, YouTube detection, and app URL rules.

export const DEFAULT_APP_URL = "http://127.0.0.1:3737";

/** Origins covered by the manifest's required host_permissions (no runtime request needed). */
const BUILT_IN_APP_ORIGINS = new Set(["http://127.0.0.1:3737", "http://localhost:3737"]);

/** Hosts allowed by optional_host_permissions; anything else cannot be granted at runtime. */
const ALLOWED_APP_HOSTS = new Set(["127.0.0.1", "localhost"]);

const RESTRICTED_SCHEMES = new Set([
  "chrome:",
  "chrome-untrusted:",
  "chrome-extension:",
  "chrome-search:",
  "devtools:",
  "edge:",
  "brave:",
  "opera:",
  "vivaldi:",
  "about:",
  "view-source:",
  "data:",
  "blob:",
  "javascript:",
  "filesystem:",
]);

const WEB_STORE_HOSTS = new Set(["chromewebstore.google.com", "microsoftedge.microsoft.com"]);

export type PageAccess = { ok: true } | { ok: false; reason: string };

/**
 * Decides whether Chrome will let the extension inject into this URL. Chrome refuses browser
 * pages, other extensions and the Web Store outright, and file:// needs a per-extension toggle.
 */
export function checkPageAccess(
  rawUrl: string | undefined,
  options: { fileAccessAllowed: boolean },
): PageAccess {
  if (!rawUrl) {
    return { ok: false, reason: "This tab has no address Loopwise can read." };
  }
  // view-source: wraps another URL, so check the prefix before parsing.
  if (rawUrl.startsWith("view-source:")) {
    return { ok: false, reason: "Source views cannot be captured. Open the page itself instead." };
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "This tab's address is not a normal web page." };
  }

  if (RESTRICTED_SCHEMES.has(url.protocol)) {
    return {
      ok: false,
      reason: "Browser pages like this one cannot be captured. Try an ordinary web page.",
    };
  }
  if (isWebStore(url)) {
    return { ok: false, reason: "Chrome does not let extensions read the Web Store." };
  }
  if (url.protocol === "file:") {
    if (options.fileAccessAllowed) return { ok: true };
    return {
      ok: false,
      reason:
        'Local files need permission. Turn on "Allow access to file URLs" for Loopwise at chrome://extensions.',
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: `Pages using ${url.protocol} cannot be captured.` };
  }
  return { ok: true };
}

function isWebStore(url: URL): boolean {
  if (WEB_STORE_HOSTS.has(url.hostname)) return true;
  return url.hostname === "chrome.google.com" && url.pathname.startsWith("/webstore");
}

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,}$/;

/**
 * True for the YouTube URL shapes the server ingests as a video: watch?v=, youtu.be/<id> and
 * shorts/<id>. Channel, search and playlist pages are captured as ordinary pages.
 */
export function isYouTubeVideoUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;

  if (url.hostname === "youtu.be") {
    return VIDEO_ID.test(url.pathname.slice(1).split("/")[0] ?? "");
  }
  if (!YOUTUBE_HOSTS.has(url.hostname)) return false;
  if (url.pathname === "/watch") return VIDEO_ID.test(url.searchParams.get("v") ?? "");
  const shorts = /^\/shorts\/([^/]+)/.exec(url.pathname);
  return shorts !== null && VIDEO_ID.test(shorts[1] ?? "");
}

export type AppUrlCheck =
  | { ok: true; appUrl: string; origin: string; needsPermission: boolean }
  | { ok: false; reason: string };

/**
 * Normalizes the app URL typed on the options page. Only local http addresses are accepted
 * because the app binds to 127.0.0.1 and the manifest can only grant local origins.
 */
export function normalizeAppUrl(input: string): AppUrlCheck {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, reason: "Enter the address Loopwise runs on." };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "That is not a valid address. Example: http://127.0.0.1:3737" };
  }
  if (url.protocol !== "http:") {
    return { ok: false, reason: "Use an http:// address. Loopwise runs locally without TLS." };
  }
  if (!ALLOWED_APP_HOSTS.has(url.hostname)) {
    return { ok: false, reason: "Loopwise runs on this computer. Use 127.0.0.1 or localhost." };
  }
  const origin = url.origin;
  return { ok: true, appUrl: origin, origin, needsPermission: !BUILT_IN_APP_ORIGINS.has(origin) };
}

/** Match pattern for chrome.permissions.request, e.g. "http://127.0.0.1:4000/*". */
export function originPattern(origin: string): string {
  return `${origin}/*`;
}

export function topicPageUrl(appUrl: string, topicId: string): string {
  return `${appUrl}/topics/${encodeURIComponent(topicId)}`;
}
