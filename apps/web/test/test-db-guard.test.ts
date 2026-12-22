// The test database guard: tests run against `<name>_test` only. Pure checks plus the facts about
// this very process (the worker's DATABASE_URL and the live connection).
import { describe, expect, it } from "vitest";
import { pool } from "@/server/db/client";
import { assertSafeTestDatabase, databaseNameOf } from "@/server/db/guard";
import { maintenanceUrl, testDatabaseUrl } from "./db-url";

const DEV = "postgres://loopwise:loopwise@127.0.0.1:5433/loopwise";

describe("assertSafeTestDatabase", () => {
  it("refuses the dev database and anything that does not end in _test", () => {
    for (const url of [
      DEV,
      "postgres://u:p@h:5433/postgres",
      "postgres://u:p@h/loopwise_test2",
      "postgres://u:p@h/",
      "not a url",
      "",
    ]) {
      expect(() => assertSafeTestDatabase(url), url).toThrow(
        /tests need a database whose name ends in _test/,
      );
    }
    expect(() => assertSafeTestDatabase(DEV)).toThrow('Refusing to run tests against "loopwise"');
  });

  it("accepts _test databases", () => {
    expect(() => assertSafeTestDatabase("postgres://u:p@h:5433/loopwise_test")).not.toThrow();
    expect(() => assertSafeTestDatabase("postgres://u:p@h/other_db_test")).not.toThrow();
  });
});

describe("the test database URL", () => {
  it("derives <name>_test from the dev URL and keeps an existing _test URL", () => {
    expect(testDatabaseUrl({})).toBe("postgres://loopwise:loopwise@127.0.0.1:5433/loopwise_test");
    expect(testDatabaseUrl({ DATABASE_URL: DEV })).toBe(
      "postgres://loopwise:loopwise@127.0.0.1:5433/loopwise_test",
    );
    expect(testDatabaseUrl({ DATABASE_URL: `${DEV}_test` })).toBe(`${DEV}_test`);
    expect(
      testDatabaseUrl({
        TEST_DATABASE_URL: "postgres://a:b@h/x_test",
        DATABASE_URL: DEV,
      }),
    ).toBe("postgres://a:b@h/x_test");
  });

  it("points the maintenance connection at the postgres database", () => {
    expect(databaseNameOf(maintenanceUrl("postgres://u:p@h:5433/loopwise_test"))).toBe("postgres");
  });
});

describe("this test process", () => {
  it("has a _test DATABASE_URL and is connected to a _test database", async () => {
    expect(databaseNameOf(process.env.DATABASE_URL ?? "")).toMatch(/_test$/);
    const { rows } = await pool.query<{ db: string }>("select current_database() as db");
    expect(rows[0]!.db).toMatch(/_test$/);
    await pool.end();
  });
});
