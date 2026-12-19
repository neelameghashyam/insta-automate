import type { Db } from "./types";

export interface Migration {
  name: string;
  sql: string;
}

/** Apply pending migrations in name order. Each migration runs in its own transaction. */
export async function runMigrations(db: Db, migrations: Migration[]): Promise<string[]> {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
  const rows = await db.query<{ name: string }>(`SELECT name FROM schema_migrations`);
  const done = new Set(rows.map((r) => r.name));
  const applied: string[] = [];
  for (const m of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
    if (done.has(m.name)) continue;
    await db.tx(async (q) => {
      for (const stmt of splitSql(m.sql)) await q.query(stmt);
      await q.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [m.name]);
    });
    applied.push(m.name);
  }
  return applied;
}

/** Split a migration file into statements (no procedural blocks are used in our migrations). */
export function splitSql(sql: string): string[] {
  return sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}
