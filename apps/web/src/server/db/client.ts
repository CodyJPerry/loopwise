import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getConfig } from "@/config";
import { assertSafeTestDatabase } from "./guard";
import * as schema from "./schema";

// Reuse one pool across Next.js hot reloads in dev.
const globalForDb = globalThis as unknown as { loopwisePool?: Pool };

function createPool(): Pool {
  const { databaseUrl } = getConfig();
  // Backstop: a test process must never open a database that is not a _test one.
  if (process.env.VITEST) assertSafeTestDatabase(databaseUrl);
  return new Pool({ connectionString: databaseUrl, max: 10 });
}

export const pool = (globalForDb.loopwisePool ??= createPool());
export const db = drizzle(pool, { schema });
export type Db = typeof db;
