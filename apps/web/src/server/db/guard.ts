// Keeps tests off the owner's data. Pure and dependency free so the vitest config, the global
// setup and the client can all import it.

/** The database name in a Postgres URL ("" when the URL has none or is not a URL). */
export function databaseNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

/** Test databases are named `<something>_test` and nothing else is allowed under Vitest. */
export const TEST_DATABASE_NAME = /^[a-z0-9_]+_test$/;

/**
 * Throws unless the URL points at a database whose name ends in `_test`. `server/db/client.ts`
 * calls it whenever `process.env.VITEST` is set, so a test process can never open the dev database
 * (the one `pnpm dev` and the worker use), even if the config override is removed.
 */
export function assertSafeTestDatabase(url: string): void {
  const name = databaseNameOf(url);
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new Error(
      `Refusing to run tests against "${name || url}": tests need a database whose name ends in _test`,
    );
  }
}
