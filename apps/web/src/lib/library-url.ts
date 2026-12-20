// One canonical form per library page, so the same page added twice is one entry. Pure.
import { canonicalYouTubeUrl, parseYouTubeVideoId } from "@/server/ingest/detect";

export const LIBRARY_URL_MAX = 2048;

export type LibraryKind = "article" | "youtube" | "pdf";
export type LibraryUrlInfo = { url: string; domain: string; kind: LibraryKind };

const TRACKING_PARAMS = new Set(["ref", "fbclid", "gclid"]);
const isTracking = (name: string) => name.startsWith("utm_") || TRACKING_PARAMS.has(name);

/**
 * Canonical URL plus its domain and kind, or null when the input is not an http(s) URL or is longer
 * than LIBRARY_URL_MAX. The host is lowercased, the fragment and tracking parameters (`utm_*`,
 * `ref`, `fbclid`, `gclid`) are dropped, a trailing dot on the host goes, remaining parameters are sorted, and a trailing slash goes
 * unless the path is the root. YouTube links collapse to the watch URL for their video id.
 */
export function libraryUrlInfo(raw: string): LibraryUrlInfo | null {
  const input = raw.trim();
  if (input.length === 0 || input.length > LIBRARY_URL_MAX) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;

  const videoId = parseYouTubeVideoId(input);
  if (videoId) {
    return { url: canonicalYouTubeUrl(videoId), domain: "youtube.com", kind: "youtube" };
  }

  // "example.com." is the same host as "example.com".
  url.hostname = url.hostname.replace(/\.+$/, "");
  url.hash = "";
  const kept = [...url.searchParams.entries()]
    .filter(([name]) => !isTracking(name.toLowerCase()))
    .toSorted(([a], [b]) => a.localeCompare(b));
  url.search = "";
  for (const [name, value] of kept) url.searchParams.append(name, value);
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "") || "/";

  return {
    url: url.toString(),
    domain: url.hostname.replace(/^www\./, ""),
    kind: url.pathname.toLowerCase().endsWith(".pdf") ? "pdf" : "article",
  };
}

/** The canonical URL, or null for an unusable one. */
export const canonicalLibraryUrl = (raw: string): string | null => libraryUrlInfo(raw)?.url ?? null;
