// Source type detection: YouTube URL variants and upload file types.
const VIDEO_ID = /^[\w-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** True for the YouTube hostnames that serve videos and playlists (not youtu.be short links). */
export function isYouTubeHost(hostname: string): boolean {
  return YOUTUBE_HOSTS.has(hostname.toLowerCase());
}

/** The 11-character video id for watch, youtu.be, shorts, embed and live URLs, else null. */
export function parseYouTubeVideoId(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();

  let candidate: string | null | undefined = null;
  if (host === "youtu.be" || host === "www.youtu.be") {
    candidate = url.pathname.split("/")[1];
  } else if (YOUTUBE_HOSTS.has(host)) {
    const [, first, second] = url.pathname.split("/");
    if (first === "watch") candidate = url.searchParams.get("v");
    else if (first === "shorts" || first === "embed" || first === "live" || first === "v") {
      candidate = second;
    }
  }
  return candidate && VIDEO_ID.test(candidate) ? candidate : null;
}

export function canonicalYouTubeUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export type UploadKind = "pdf" | "markdown" | "text" | "html";

const EXTENSIONS: Record<string, UploadKind> = {
  ".pdf": "pdf",
  ".md": "markdown",
  ".markdown": "markdown",
  ".txt": "text",
  ".html": "html",
  ".htm": "html",
};

export function uploadKindForFile(filename: string): UploadKind | null {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return null;
  return EXTENSIONS[filename.slice(dot).toLowerCase()] ?? null;
}

const MIME_BY_KIND: Record<UploadKind, RegExp> = {
  pdf: /^application\/(pdf|x-pdf)$/i,
  markdown: /^(text\/(markdown|x-markdown|plain)|application\/octet-stream)$/i,
  text: /^(text\/plain|application\/octet-stream)$/i,
  html: /^(text\/html|application\/xhtml\+xml)$/i,
};

/** Browsers send an empty type for unknown files, which is accepted; the extension decides. */
export function mimeMatchesKind(mime: string, kind: UploadKind): boolean {
  const base = mime.split(";")[0]?.trim() ?? "";
  return base === "" || MIME_BY_KIND[kind].test(base);
}
