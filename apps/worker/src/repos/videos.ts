import type { PostStatus, UploadStatus, VideoDto, VideoListQuery } from "@reels/shared";
import type { Queryable } from "../db/types";
import { iso } from "./posts";

export interface VideoRow {
  id: string;
  user_id: string;
  filename: string;
  title: string;
  caption: string;
  r2_object_key: string;
  thumbnail_object_key: string | null;
  public_video_url: string | null;
  thumbnail_url: string | null;
  file_size: string | number;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  content_type: string;
  upload_status: UploadStatus;
  multipart_upload_id: string | null;
  spec_warnings: string[];
  r2_deleted_at: Date | string | null;
  deleted_at: Date | string | null;
  is_sample: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface VideoListRow extends VideoRow {
  post_id: string | null;
  post_status: PostStatus | null;
  post_scheduled_at: Date | string | null;
  total?: string | number;
}

export function toVideoDto(r: VideoListRow): VideoDto {
  return {
    id: r.id,
    filename: r.filename,
    title: r.title,
    caption: r.caption,
    publicVideoUrl: r.r2_deleted_at ? null : r.public_video_url,
    thumbnailUrl: r.thumbnail_url,
    fileSize: Number(r.file_size),
    durationMs: r.duration_ms,
    width: r.width,
    height: r.height,
    uploadStatus: r.upload_status,
    specWarnings: r.spec_warnings ?? [],
    createdAt: iso(r.created_at)!,
    postStatus: r.post_status,
    postId: r.post_id,
    scheduledAtUtc: iso(r.post_scheduled_at),
  };
}

/** The video's current post: active first, then published, then the most recent. */
const LATEST_POST_JOIN = `
  LEFT JOIN LATERAL (
    SELECT sp.id, sp.status, sp.scheduled_at_utc
      FROM scheduled_posts sp
     WHERE sp.video_id = v.id
     ORDER BY (sp.status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING')) DESC,
              (sp.status = 'PUBLISHED') DESC,
              sp.created_at DESC
     LIMIT 1
  ) p ON true`;

const SELECT_VIDEO = `
  SELECT v.*, p.id AS post_id, p.status AS post_status, p.scheduled_at_utc AS post_scheduled_at
    FROM videos v ${LATEST_POST_JOIN}`;

export async function listVideos(q: Queryable, query: VideoListQuery): Promise<{ items: VideoDto[]; total: number }> {
  const where = ["v.deleted_at IS NULL"];
  const params: unknown[] = [];
  if (query.q) {
    params.push(`%${query.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(lower(v.filename) LIKE $${params.length} OR lower(v.title) LIKE $${params.length})`);
  }
  if (query.filter === "unscheduled") {
    where.push(`v.upload_status = 'UPLOADED' AND (p.status IS NULL OR p.status IN ('CANCELLED','FAILED'))`);
  } else if (query.filter === "scheduled") {
    where.push(`p.status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING')`);
  } else if (query.filter === "published") {
    where.push(`p.status = 'PUBLISHED'`);
  }
  const dir = query.order === "asc" ? "ASC" : "DESC";
  const orderBy =
    query.sort === "filename"
      ? `lower(substring(v.filename from '^[^0-9]*')) ${dir}, NULLIF(substring(v.filename from '[0-9]+'), '')::numeric ${dir} NULLS FIRST, lower(v.filename) ${dir}, v.created_at ${dir}`
      : query.sort === "status"
        ? `COALESCE(p.status, v.upload_status) ${dir}, v.created_at DESC`
        : `v.created_at ${dir}, lower(v.filename) ASC`;
  params.push(query.pageSize, (query.page - 1) * query.pageSize);
  const rows = await q.query<VideoListRow>(
    `SELECT v.*, p.id AS post_id, p.status AS post_status, p.scheduled_at_utc AS post_scheduled_at,
            count(*) OVER () AS total
       FROM videos v ${LATEST_POST_JOIN}
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy}
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: rows.map(toVideoDto), total: Number(rows[0]?.total ?? 0) };
}

export async function getVideoDto(q: Queryable, id: string): Promise<VideoDto | null> {
  const rows = await q.query<VideoListRow>(`${SELECT_VIDEO} WHERE v.id = $1 AND v.deleted_at IS NULL`, [id]);
  return rows[0] ? toVideoDto(rows[0]) : null;
}

export async function getVideoRow(q: Queryable, id: string): Promise<VideoRow | null> {
  const rows = await q.query<VideoRow>(`SELECT * FROM videos WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0] ?? null;
}

/** Bytes currently held in R2 (uploaded or in progress, not yet removed). */
export async function storageUsedBytes(q: Queryable): Promise<number> {
  const [r] = await q.query<{ used: string | number | null }>(
    `SELECT COALESCE(sum(file_size), 0) AS used FROM videos
      WHERE r2_deleted_at IS NULL AND (deleted_at IS NULL) AND upload_status IN ('PENDING','UPLOADED')`,
  );
  return Number(r?.used ?? 0);
}
