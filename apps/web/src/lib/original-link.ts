// Deep links back to where a passage came from. Pure so it can be tested and used anywhere.

export type LinkableSource = { type: string; url: string | null };
export type LinkableAnchor = { kind: string; value: string };

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/**
 * Where "open original" should go for a source, optionally at a specific passage.
 * YouTube gets `t=<seconds>s`, web pages get `#<heading id>`, everything else the plain URL.
 * Returns null when the source has no URL (uploads, pastes): the in-app reader is the original.
 */
export function originalUrl(source: LinkableSource, anchor?: LinkableAnchor): string | null {
  if (!source.url) return null;
  const url = parseUrl(source.url);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  if (!anchor) return url.toString();

  if (anchor.kind === "time" && source.type === "youtube" && /^\d+$/.test(anchor.value)) {
    url.searchParams.set("t", `${anchor.value}s`);
    return url.toString();
  }
  if (anchor.kind === "heading" && anchor.value) {
    url.hash = anchor.value;
    return url.toString();
  }
  return url.toString();
}
