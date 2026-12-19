// The web process's code runner: one lazily created RunnerPool (sandboxed child processes that
// run learner code). The worker has its own pool for generation-time verification.
//
// Bundling: the `runner` package is TypeScript source whose parent-side files import each other
// with ".js" extensions, so Node cannot load it as an external package; it is bundled
// (transpilePackages) instead. A bundler moves the files, so `import.meta.url` inside the package
// no longer points at it. We therefore locate the package folder here and hand it to the pool,
// which starts the child from `<packageDir>/src/child.ts` straight from disk.
import { existsSync } from "node:fs";
import path from "node:path";
import { RunnerPool } from "runner";

const globalForPool = globalThis as unknown as { loopwiseCodePool?: RunnerPool };

/** Walks up from the working directory (apps/web under pnpm and next) to `packages/runner`. */
export function findRunnerPackageDir(start: string = process.cwd()): string {
  const override = process.env.LOOPWISE_RUNNER_DIR;
  if (override) return path.resolve(/* turbopackIgnore: true */ override);
  let dir = path.resolve(/* turbopackIgnore: true */ start);
  for (let depth = 0; depth < 6; depth++) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, "packages", "runner");
    if (existsSync(path.join(/* turbopackIgnore: true */ candidate, "package.json")))
      return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Could not find packages/runner from " + start);
}

export function getCodePool(): RunnerPool {
  // Kept on globalThis so Next.js hot reloads do not leak a child process per edit.
  return (globalForPool.loopwiseCodePool ??= new RunnerPool({
    packageDir: findRunnerPackageDir(),
  }));
}

/** Stops the children. The pool also registers its own process-exit hook; this is for tests. */
export async function shutdownCodePool(): Promise<void> {
  const pool = globalForPool.loopwiseCodePool;
  globalForPool.loopwiseCodePool = undefined;
  await pool?.shutdown();
}
