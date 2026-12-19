import type { Queryable } from "../db/types";
import { randomToken, sha256Hex } from "../lib/crypto";
import type { Session } from "../http";

export const SESSION_COOKIE = "__Host-sid";
export const SESSION_TTL_DAYS = 30;
const RENEW_WHEN_DAYS_LEFT = 15;

export async function createSession(
  q: Queryable,
  userId: string,
  meta: { ip: string; userAgent: string | null },
  now: Date,
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_DAYS * 86_400_000);
  await q.query(
    `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5, $6)`,
    [await sha256Hex(token), userId, csrfToken, expiresAt.toISOString(), meta.ip, meta.userAgent?.slice(0, 300) ?? null],
  );
  return { token, csrfToken, expiresAt };
}

export async function loadSession(q: Queryable, token: string, now: Date): Promise<Session | null> {
  if (!token || token.length > 100) return null;
  const idHash = await sha256Hex(token);
  const rows = await q.query<{ id_hash: string; user_id: string; email: string; csrf_token: string; expires_at: string | Date }>(
    `SELECT s.id_hash, s.user_id, u.email, s.csrf_token, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id_hash = $1 AND s.expires_at > $2`,
    [idHash, now.toISOString()],
  );
  const r = rows[0];
  if (!r) return null;
  let expiresAt = new Date(r.expires_at);
  // Sliding expiry, written at most about once per 15 days to keep DB writes rare.
  if (expiresAt.getTime() - now.getTime() < RENEW_WHEN_DAYS_LEFT * 86_400_000) {
    expiresAt = new Date(now.getTime() + SESSION_TTL_DAYS * 86_400_000);
    await q.query(`UPDATE sessions SET expires_at = $2, last_seen_at = $3 WHERE id_hash = $1`, [
      idHash,
      expiresAt.toISOString(),
      now.toISOString(),
    ]);
  }
  return { idHash: r.id_hash, userId: r.user_id, email: r.email, csrfToken: r.csrf_token, expiresAt };
}

export async function deleteSession(q: Queryable, idHash: string): Promise<void> {
  await q.query(`DELETE FROM sessions WHERE id_hash = $1`, [idHash]);
}

/** Fixed-window counter in Postgres. Returns true when the request is allowed. */
export async function rateLimit(q: Queryable, key: string, limit: number, windowSeconds: number, now: Date): Promise<boolean> {
  const rows = await q.query<{ count: number }>(
    `INSERT INTO rate_limits (key, count, window_start) VALUES ($1, 1, $3)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < $3::timestamptz - ($2::int * interval '1 second') THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < $3::timestamptz - ($2::int * interval '1 second') THEN $3::timestamptz ELSE rate_limits.window_start END
     RETURNING count`,
    [key, windowSeconds, now.toISOString()],
  );
  return (rows[0]?.count ?? 0) <= limit;
}
