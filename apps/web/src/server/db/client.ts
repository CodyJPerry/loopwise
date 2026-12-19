import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getConfig } from "@/config";
import * as schema from "./schema";

// Reuse one pool across Next.js hot reloads in dev.
const globalForDb = globalThis as unknown as { loopwisePool?: Pool };

function createPool(): Pool {
  return new Pool({ connectionString: getConfig().databaseUrl, max: 10 });
}

export const pool = (globalForDb.loopwisePool ??= createPool());
export const db = drizzle(pool, { schema });
export type Db = typeof db;
