import path from "node:path";
import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./test/db-url.ts";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "test/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    // Tests never touch the dev database: the global setup creates and migrates `<name>_test`,
    // and every worker reads that URL before any import of `server/db/client`.
    globalSetup: ["./test/global-setup.ts"],
    env: { DATABASE_URL: testDatabaseUrl() },
  },
});
