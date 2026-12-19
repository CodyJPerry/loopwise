// How the sandbox child is started: the exact flags, the read allow-list and the empty env.
import { readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Language } from "./protocol.ts";

export const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_DEPENDENCIES = [
  "pyodide",
  "quickjs-emscripten-core",
  "@jitl/quickjs-wasmfile-release-sync",
  "sucrase",
];
/**
 * Packages left out of the allow-list even though a dependency lists them: Pyodide's optional
 * websocket client and typings. Without `ws` the Emscripten socket layer cannot start.
 */
const EXCLUDED_PACKAGES = /[/\\](ws@|@types\+emscripten@)/u;

export const CHILD_ENTRY = path.join(PACKAGE_DIR, "src", "child.ts");

const cachedReadPaths = new Map<string, string[]>();

/**
 * Every directory the child may read. Under pnpm each package lives in
 * `.pnpm/<id>/node_modules/<name>` next to symlinks to its own dependencies; the closure over
 * those sibling folders is exactly what Node's resolver needs, and nothing else (no project
 * source, no `.env`, no home directory).
 */
export function childReadPaths(packageDir: string = PACKAGE_DIR): string[] {
  const cached = cachedReadPaths.get(packageDir);
  if (cached) return cached;
  const seen = new Set<string>();
  const folders = new Set<string>();
  const visit = (realDir: string) => {
    if (seen.has(realDir)) return;
    seen.add(realDir);
    let folder = path.dirname(realDir);
    if (path.basename(folder).startsWith("@")) folder = path.dirname(folder);
    if (EXCLUDED_PACKAGES.test(`${folder}${path.sep}`)) return;
    folders.add(folder);
    for (const entry of readdirSync(folder)) {
      const names = entry.startsWith("@")
        ? readdirSync(path.join(folder, entry)).map((n) => path.join(entry, n))
        : [entry];
      for (const name of names) {
        const dependency = realpathSync(path.join(folder, name));
        if (dependency !== realDir) visit(dependency);
      }
    }
  };
  for (const name of RUNTIME_DEPENDENCIES) {
    visit(realpathSync(path.join(packageDir, "node_modules", name)));
  }
  const readPaths = [
    path.join(packageDir, "package.json"),
    path.join(packageDir, "src"),
    // The symlinks the resolver walks through before it reaches the real package folders.
    // Listed one by one: this folder also links the workspace's own packages, which stay unreadable.
    ...RUNTIME_DEPENDENCIES.map((name) =>
      path.join(packageDir, "node_modules", name.startsWith("@") ? name.split("/")[0]! : name),
    ),
    ...folders,
  ];
  cachedReadPaths.set(packageDir, readPaths);
  return readPaths;
}

/** The complete argv for `process.execPath`. */
export function childArgs(
  language: Language,
  entry: string = CHILD_ENTRY,
  packageDir: string = PACKAGE_DIR,
): string[] {
  return [
    "--permission",
    ...childReadPaths(packageDir).map((p) => `--allow-fs-read=${p}`),
    // No --allow-fs-write, --allow-child-process, --allow-worker, --allow-addons or --allow-wasi.
    "--max-old-space-size=256",
    "--disallow-code-generation-from-strings",
    "--no-experimental-websocket",
    "--no-addons",
    entry,
    language,
  ];
}
