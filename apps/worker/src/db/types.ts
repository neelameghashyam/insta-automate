/** Minimal SQL interface implemented by Neon (production) and PGlite (tests). */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Run `fn` inside a single BEGIN/COMMIT transaction on one connection. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Release connections (call from ctx.waitUntil in Workers). */
  close(): Promise<void>;
}

export class DbError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly constraint?: string,
  ) {
    super(message);
    this.name = "DbError";
  }
}

/** Postgres SQLSTATE 23505 unique_violation. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string } | null;
  if (!e || e.code !== "23505") return false;
  return constraint ? e.constraint === constraint : true;
}
