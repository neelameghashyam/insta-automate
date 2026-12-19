import { PGlite, type PGliteInterface } from "@electric-sql/pglite";
import type { Db, Queryable } from "../src/db/types";
import { runMigrations } from "../src/db/migrate";
import { loadMigrations } from "../scripts/load-migrations";

let template: Promise<PGlite> | null = null;

async function migratedTemplate(): Promise<PGlite> {
  const pg = new PGlite();
  await runMigrations(wrap(pg), loadMigrations());
  return pg;
}

/** In-process Postgres for tests. Each call returns a fresh, migrated database (cloned from a template). */
export async function createTestDb(): Promise<Db & { pg: PGliteInterface }> {
  template ??= migratedTemplate();
  return wrap(await (await template).clone());
}

function wrap(pg: PGliteInterface): Db & { pg: PGliteInterface } {
  // PGlite runs one transaction at a time on one connection; serialize tx() calls.
  let chain: Promise<unknown> = Promise.resolve();
  const db: Db & { pg: PGliteInterface } = {
    pg,
    async query<T>(sql: string, params: unknown[] = []) {
      await chain;
      return (await pg.query<T>(sql, params)).rows;
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      const run = chain.then(() =>
        pg.transaction(async (t) =>
          fn({
            async query<R>(sql: string, params: unknown[] = []) {
              return (await t.query<R>(sql, params)).rows;
            },
          }),
        ),
      );
      chain = run.catch(() => {});
      return run;
    },
    async close() {
      await pg.close();
    },
  };
  return db;
}
