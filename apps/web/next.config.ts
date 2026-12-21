import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Workspace root is two levels up; keeps file tracing and Turbopack from guessing.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  // The contracts workspace package ships TypeScript source. Shiki is on Next's default
  // server-external list; external ESM makes every importer an async module, which breaks
  // server components that also import a client component. Bundling it keeps the
  // highlighter synchronous (and it stays server-only: see src/server/highlight).
  // runner is TypeScript source too (the sandbox pool, parent side). It is bundled, not external,
  // so it cannot find its own folder from import.meta.url: server/code/pool.ts passes the package
  // dir. Turbopack cannot map ".js" specifiers to ".ts", so runner files import with ".ts".
  transpilePackages: ["contracts", "course-sites", "runner", "shiki"],
  // Server-only packages that must not be bundled.
  serverExternalPackages: ["pg", "pg-boss"],
  // Learn replaced the Programs, Topics and Library list pages. Old bookmarks land on the matching
  // Learn view. 307 (not permanent) so no browser caches them forever. Exact paths only: detail
  // and create pages under these prefixes keep their routes. The incoming query string is merged
  // into the destination, so /library?subject=x&q=y keeps its filters.
  async redirects() {
    return [
      { source: "/topics", destination: "/learn", permanent: false },
      { source: "/programs", destination: "/learn?show=programs", permanent: false },
      { source: "/library", destination: "/learn?tab=sources", permanent: false },
    ];
  },
};

export default nextConfig;
