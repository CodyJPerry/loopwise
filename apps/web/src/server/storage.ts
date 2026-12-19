import { existsSync } from "node:fs";
import path from "node:path";

/** Root for uploaded files: LOOPWISE_STORAGE_DIR, else <workspace root>/storage. */
export function storageRoot(): string {
  const fromEnv = process.env.LOOPWISE_STORAGE_DIR;
  if (fromEnv) return path.resolve(fromEnv);
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return path.join(dir, "storage");
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.join(process.cwd(), "storage");
}

export function uploadDir(sourceId: string): string {
  return path.join(storageRoot(), "uploads", sourceId);
}
