import { neon, Pool } from "@neondatabase/serverless";
import type { Db, Queryable } from "./types";

/**
 * Neon-backed Db. Single statements go over HTTP (fast, connectionless);
 * transactions open a WebSocket Pool lazily (needed for FOR UPDATE SKIP LOCKED claims).
 */
export function createNeonDb(databaseUrl: string): Db {
  const http = neon(databaseUrl);
  let pool: Pool | null = null;

  return {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await http.query(sql, params)) as T[];
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      pool ??= new Pool({ connectionString: databaseUrl, max: 1 });
      const client = await pool.connect();
      const q: Queryable = {
        async query<R>(sql: string, params: unknown[] = []) {
          const res = await client.query(sql, params);
          return res.rows as R[];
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
