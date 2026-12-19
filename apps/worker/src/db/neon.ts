import { Pool } from "@neondatabase/serverless";
import type { Db, Queryable } from "./types";

/**
 * Neon-backed Db over a single pooled WebSocket connection per request / cron run.
 *
 * Why not the HTTP driver: each HTTP query is a separate fetch(), and the Workers Free plan allows
 * only 50 external subrequests per invocation. One WebSocket counts once, however many queries run.
 * The pool is created lazily and must be closed (ctx.waitUntil(db.close())) when the work finishes.
 */
export function createNeonDb(databaseUrl: string): Db {
  let pool: Pool | null = null;
  const getPool = () => (pool ??= new Pool({ connectionString: databaseUrl, max: 1, idleTimeoutMillis: 5_000 }));

  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const res = await getPool().query(sql, params);
      return res.rows as T[];
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      const client = await getPool().connect();
      const q: Queryable = {
        async query<R>(sql: string, params: unknown[] = []) {
          return (await client.query(sql, params)).rows as R[];
        },
      };
      try {
        await client.query("BEGIN");
        const out = await fn(q);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      if (pool) {
        const p = pool;
        pool = null;
        await p.end();
      }
    },
  };
}
