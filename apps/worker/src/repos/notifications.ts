import type { NotificationDto, NotificationType } from "@reels/shared";
import type { Queryable } from "../db/types";
import { iso } from "./posts";

export interface NewNotification {
  type: NotificationType;
  title: string;
  body?: string;
  link?: string | null;
  /** Same key ⇒ only one notification (prevents repeated alerts for one ongoing problem). */
  dedupeKey?: string | null;
}

export async function notify(q: Queryable, n: NewNotification): Promise<void> {
  await q.query(
    `INSERT INTO notifications (type, title, body, link, dedupe_key) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [n.type, n.title.slice(0, 200), (n.body ?? "").slice(0, 2000), n.link ?? null, n.dedupeKey ?? null],
  );
}

/** Allow a deduplicated alert to fire again later (e.g. after the problem was resolved). */
export async function clearDedupe(q: Queryable, dedupeKey: string): Promise<void> {
  await q.query(`UPDATE notifications SET dedupe_key = NULL WHERE dedupe_key = $1`, [dedupeKey]);
}

export async function listNotifications(q: Queryable, limit = 50): Promise<{ items: NotificationDto[]; unread: number }> {
  const rows = await q.query<{ id: string; type: NotificationType; title: string; body: string; link: string | null; read_at: Date | string | null; created_at: Date | string; unread: string | number }>(
    `SELECT n.*, (SELECT count(*) FROM notifications WHERE read_at IS NULL) AS unread
       FROM notifications n ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return {
    unread: Number(rows[0]?.unread ?? 0),
    items: rows.map((r) => ({ id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, readAt: iso(r.read_at), createdAt: iso(r.created_at)! })),
  };
}
