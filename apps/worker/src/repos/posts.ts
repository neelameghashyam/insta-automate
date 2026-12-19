import { assertTransition, type FailureKind, type PostDto, type PostStatus, type PublishStage } from "@reels/shared";
import type { Queryable } from "../db/types";
import { logEvent } from "./logs";

export interface PostRow {
  id: string;
  video_id: string;
  instagram_account_id: string | null;
  scheduled_at_utc: Date | string;
  timezone: string;
  caption: string;
  share_to_feed: boolean;
  status: PostStatus;
  publish_stage: PublishStage | null;
  failure_kind: FailureKind | null;
  attempt_id: string | null;
  attempts: number;
  transient_failures: number;
  last_attempt_at: Date | string | null;
  next_check_at: Date | string | null;
  ig_container_id: string | null;
  container_created_at: Date | string | null;
  instagram_media_id: string | null;
  instagram_permalink: string | null;
  published_at: Date | string | null;
  error_code: string | null;
  error_message: string | null;
  lock_expires_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PostRowWithVideo extends PostRow {
  video_title: string;
  thumbnail_url: string | null;
}

export const iso = (v: Date | string | null | undefined): string | null => (v == null ? null : new Date(v).toISOString());

export function toPostDto(r: PostRowWithVideo): PostDto {
  return {
    id: r.id,
    videoId: r.video_id,
    videoTitle: r.video_title,
    thumbnailUrl: r.thumbnail_url,
    scheduledAtUtc: iso(r.scheduled_at_utc)!,
    timezone: r.timezone,
    caption: r.caption,
    shareToFeed: r.share_to_feed,
    status: r.status,
    publishStage: r.publish_stage,
    failureKind: r.failure_kind,
    attempts: r.attempts,
    lastAttemptAt: iso(r.last_attempt_at),
    publishedAt: iso(r.published_at),
    instagramMediaId: r.instagram_media_id,
    instagramPermalink: r.instagram_permalink,
    errorMessage: r.error_message,
    createdAt: iso(r.created_at)!,
  };
}

export const POST_SELECT = `
  SELECT p.*, v.title AS video_title, v.thumbnail_url
    FROM scheduled_posts p JOIN videos v ON v.id = p.video_id`;

export async function getPost(q: Queryable, id: string): Promise<PostRowWithVideo | null> {
  const rows = await q.query<PostRowWithVideo>(`${POST_SELECT} WHERE p.id = $1`, [id]);
  return rows[0] ?? null;
}

/** Columns a transition may set besides status. Internal callers only; keys are never user input. */
type PatchableColumn =
  | "scheduled_at_utc"
  | "timezone"
  | "caption"
  | "share_to_feed"
  | "publish_stage"
  | "failure_kind"
  | "attempt_id"
  | "attempts"
  | "transient_failures"
  | "last_attempt_at"
  | "next_check_at"
  | "ig_container_id"
  | "container_created_at"
  | "instagram_media_id"
  | "instagram_permalink"
  | "published_at"
  | "error_code"
  | "error_message"
  | "lock_expires_at"
  | "instagram_account_id";

export interface TransitionArgs {
  postId: string;
  from: PostStatus | PostStatus[];
  to: PostStatus;
  patch?: Partial<Record<PatchableColumn, unknown>>;
  /** Extra guard: only update if the row still belongs to this attempt (scheduler). */
  attemptId?: string;
  actor: "user" | "scheduler";
  message: string;
  metadata?: Record<string, unknown>;
  eventType?: string;
}

/**
 * Conditionally move a post between statuses. Returns the updated row, or null when the row was not
 * in an expected state (someone else changed it first). Writes an audit log entry.
 */
export async function transitionPost(q: Queryable, a: TransitionArgs): Promise<PostRow | null> {
  const froms = Array.isArray(a.from) ? a.from : [a.from];
  for (const f of froms) if (f !== a.to) assertTransition(f, a.to);

  const sets = ["status = $1", "updated_at = now()"];
  const params: unknown[] = [a.to];
  for (const [col, val] of Object.entries(a.patch ?? {})) {
    params.push(val instanceof Date ? val.toISOString() : val);
    sets.push(`${col} = $${params.length}`);
  }
  params.push(a.postId);
  const idIdx = params.length;
  params.push(froms);
  const fromIdx = params.length;
  let where = `scheduled_posts.id = $${idIdx} AND scheduled_posts.status = ANY($${fromIdx}::text[])`;
  if (a.attemptId) {
    params.push(a.attemptId);
    where += ` AND scheduled_posts.attempt_id = $${params.length}`;
  }
  // Read the previous status in the same statement for an accurate audit log.
  const rows = await q.query<PostRow & { prev_status: PostStatus }>(
    `WITH prev AS (SELECT id, status AS prev_status FROM scheduled_posts WHERE id = $${idIdx})
     UPDATE scheduled_posts SET ${sets.join(", ")}
       FROM prev
      WHERE scheduled_posts.id = prev.id AND ${where}
     RETURNING scheduled_posts.*, prev.prev_status`,
    params,
  );
  const row = rows[0];
  if (!row) return null;
  await logEvent(q, {
    postId: row.id,
    videoId: row.video_id,
    attemptId: (a.patch?.attempt_id as string | undefined) ?? a.attemptId ?? row.attempt_id,
    eventType: a.eventType ?? "STATUS_CHANGE",
    fromStatus: row.prev_status,
    toStatus: a.to,
    actor: a.actor,
    message: a.message,
    metadata: a.metadata,
  });
  return row;
}
