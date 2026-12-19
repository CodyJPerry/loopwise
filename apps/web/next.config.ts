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
  transpilePackages: ["contracts", "runner", "shiki"],
  // Server-only packages that must not be bundled.
  serverExternalPackages: ["pg", "pg-boss"],
};

export default nextConfig;
