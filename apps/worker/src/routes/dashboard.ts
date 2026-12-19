import { Hono } from "hono";
import type { ActivityDto, DashboardSummaryDto, SchedulerHealthDto } from "@reels/shared";
import type { AppEnv } from "../http";
import { deps } from "../http";
import type { Deps } from "../deps";
import { getSettings } from "../repos/settings";
import { iso, POST_SELECT, toPostDto, type PostRowWithVideo } from "../repos/posts";
import { getActiveAccount } from "../instagram/accounts";
import { storageSummary } from "../services/storageUsage";
import { NEXT_WAKE_KEY, NO_WORK } from "../publishing/gate";

export const STALL_AFTER_MS = 90 * 60_000;

export async function schedulerHealth(d: Deps): Promise<SchedulerHealthDto> {
  const [last] = await d.db.query<{ started_at: Date | string; outcome: string | null; error_message: string | null }>(
    `SELECT started_at, outcome, error_message FROM scheduler_runs ORDER BY started_at DESC LIMIT 1`,
  );
  const [lastErr] = await d.db.query<{ error_message: string }>(
    `SELECT error_message FROM scheduler_runs WHERE error_message IS NOT NULL AND started_at > $1 ORDER BY started_at DESC LIMIT 1`,
    [new Date(d.now().getTime() - 86_400_000).toISOString()],
  );
  const settings = await getSettings(d.db);
  const next = await d.kv.get(NEXT_WAKE_KEY);
  const lastAt = last ? new Date(last.started_at) : null;
  return {
    lastTickAt: iso(lastAt),
    lastDbRunAt: iso(lastAt),
    lastOutcome: last?.outcome ?? null,
    lastError: lastErr?.error_message ?? null,
    stalled: settings.publishingEnabled && (!lastAt || d.now().getTime() - lastAt.getTime() > STALL_AFTER_MS),
    nextWakeAt: next && next !== NO_WORK ? next : null,
  };
}

export const dashboardRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const d = deps(c);
  const [counts] = await d.db.query<Record<string, string | number>>(`
    WITH latest AS (
      SELECT v.id,
             (SELECT sp.status FROM scheduled_posts sp WHERE sp.video_id = v.id
               ORDER BY (sp.status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING')) DESC, (sp.status = 'PUBLISHED') DESC, sp.created_at DESC LIMIT 1) AS status
        FROM videos v WHERE v.deleted_at IS NULL AND v.upload_status = 'UPLOADED')
    SELECT count(*) AS total_videos,
           count(*) FILTER (WHERE status IS NULL OR status = 'CANCELLED') AS unscheduled,
           count(*) FILTER (WHERE status = 'DRAFT') AS draft,
           count(*) FILTER (WHERE status = 'SCHEDULED') AS scheduled,
           count(*) FILTER (WHERE status = 'PAUSED') AS paused,
           count(*) FILTER (WHERE status = 'PROCESSING') AS processing,
           count(*) FILTER (WHERE status = 'PUBLISHED') AS published,
           count(*) FILTER (WHERE status = 'FAILED') AS failed
      FROM latest`);
  const [next] = await d.db.query<PostRowWithVideo>(`${POST_SELECT} WHERE p.status = 'SCHEDULED' ORDER BY p.scheduled_at_utc LIMIT 1`);
  const activity = await d.db.query<{ id: string | number; scheduled_post_id: string | null; title: string | null; event_type: string; message: string; created_at: Date | string }>(
    `SELECT l.id, l.scheduled_post_id, v.title, l.event_type, l.message, l.created_at
       FROM publishing_logs l
       LEFT JOIN scheduled_posts p ON p.id = l.scheduled_post_id
       LEFT JOIN videos v ON v.id = COALESCE(l.video_id, p.video_id)
      WHERE l.event_type NOT IN ('STATUS_POLLED')
      ORDER BY l.created_at DESC, l.id DESC LIMIT 10`,
  );
  const [settings, account, storage, scheduler] = await Promise.all([getSettings(d.db), getActiveAccount(d.db), storageSummary(d.db), schedulerHealth(d)]);
  const n = (k: string) => Number(counts?.[k] ?? 0);
  const body: DashboardSummaryDto = {
    counts: {
      totalVideos: n("total_videos"),
      unscheduled: n("unscheduled"),
      draft: n("draft"),
      scheduled: n("scheduled"),
      paused: n("paused"),
      processing: n("processing"),
      published: n("published"),
      failed: n("failed"),
    },
    nextPost: next ? toPostDto(next) : null,
    recentActivity: activity.map(
      (a): ActivityDto => ({ id: String(a.id), postId: a.scheduled_post_id, videoTitle: a.title, eventType: a.event_type, message: a.message, createdAt: iso(a.created_at)! }),
    ),
    publishingEnabled: settings.publishingEnabled,
    instagram: { status: account?.connection_status ?? "NOT_CONNECTED", username: account?.username ?? null },
    storage,
    scheduler,
  };
  return c.json(body);
});
