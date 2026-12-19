import type { PostStatus } from "@reels/shared";
import type { Queryable } from "../db/types";

export interface LogEntry {
  postId?: string | null;
  videoId?: string | null;
  attemptId?: string | null;
  eventType: string;
  fromStatus?: PostStatus | null;
  toStatus?: PostStatus | null;
  actor?: "user" | "scheduler";
  message?: string;
  metadata?: Record<string, unknown>;
}

const SECRET_KEYS = /token|secret|password|authorization/i;

/** Strip anything that looks like a credential before persisting metadata. */
export function scrubMetadata(meta: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SECRET_KEYS.test(k)) continue;
    out[k] = typeof v === "string" ? v.replace(/access_token=[^&\s]+/g, "access_token=***") : v;
  }
  return out;
}

export async function logEvent(q: Queryable, e: LogEntry): Promise<void> {
  await q.query(
    `INSERT INTO publishing_logs (scheduled_post_id, video_id, attempt_id, event_type, from_status, to_status, actor, message, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
    [
      e.postId ?? null,
      e.videoId ?? null,
      e.attemptId ?? null,
      e.eventType,
      e.fromStatus ?? null,
      e.toStatus ?? null,
      e.actor ?? "scheduler",
      (e.message ?? "").slice(0, 2000),
      JSON.stringify(scrubMetadata(e.metadata)),
    ],
  );
}
