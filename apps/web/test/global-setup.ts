// Runs once before the suite: makes sure the test database exists and is migrated, so
// `pnpm test` works on a fresh machine. The database name is checked against a fixed pattern
// before it is used as an identifier (it can never come from free text).
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import {
  TEST_DATABASE_NAME,
  assertSafeTestDatabase,
  databaseNameOf,
} from "../src/server/db/guard.ts";
import { maintenanceUrl, testDatabaseUrl } from "./db-url";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  assertSafeTestDatabase(url);
  const name = databaseNameOf(url);
  if (!TEST_DATABASE_NAME.test(name)) throw new Error(`Unsafe test database name "${name}"`);

  const admin = new Pool({ connectionString: maintenanceUrl(url), max: 1 });
  try {
    const found = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (found.rowCount === 0) {
      // Identifiers cannot be parameters; the name matched ^[a-z0-9_]+_test$ above.
      await admin.query(`create database "${name}"`);
      console.log(`[test] created database ${name}`);
    }
  } catch (error) {
    throw new Error(
      `Could not reach Postgres to prepare ${name} (is "docker compose up -d" running?): ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  } finally {
    await admin.end();
  }

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
