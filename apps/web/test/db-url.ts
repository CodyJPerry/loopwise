// Which database the tests use. Never the dev database: `loopwise` becomes `loopwise_test`.
// Set TEST_DATABASE_URL to override (it must still end in _test; the guard checks).
import { databaseNameOf } from "../src/server/db/guard.ts";

const DEFAULT_DEV_URL = "postgres://loopwise:loopwise@127.0.0.1:5433/loopwise";

export function testDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.TEST_DATABASE_URL?.trim();
  if (explicit) return explicit;
  const base = env.DATABASE_URL?.trim() || DEFAULT_DEV_URL;
  const name = databaseNameOf(base);
  if (name.endsWith("_test")) return base;
  const url = new URL(base);
  url.pathname = `/${name || "loopwise"}_test`;
  return url.toString();
}

/** The same server, on its always-present maintenance database (to create the test database). */
export function maintenanceUrl(testUrl: string): string {
  const url = new URL(testUrl);
  url.pathname = "/postgres";
  return url.toString();
}
