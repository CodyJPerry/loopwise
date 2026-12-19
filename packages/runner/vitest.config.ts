import { defineConfig } from "vitest/config";

// Real child processes (Pyodide boots in about a second), so files run one at a time.
export default defineConfig({
  test: { testTimeout: 90_000, hookTimeout: 60_000, fileParallelism: false },
});
