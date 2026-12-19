import { Hono } from "hono";
import {
  generateCustom,
  generateDaily,
  generateWeekly,
  postIdsSchema,
  scheduleCommitSchema,
  schedulePreviewSchema,
  type GeneratedSlot,
  type SchedulePreviewSlotDto,
} from "@reels/shared";
import type { AppEnv } from "../http";
import { deps, readJson } from "../http";
import { ApiError, badRequest, conflict, parse } from "../lib/errors";
import type { Queryable } from "../db/types";
import { getSettings, resolveCaption } from "../repos/settings";
import { logEvent } from "../repos/logs";
import { transitionPost } from "../repos/posts";
import { refreshNextWake } from "../publishing/gate";

interface SchedulableVideo {
  id: string;
  title: string;
  filename: string;
  caption: string;
  thumbnail_url: string | null;
  upload_status: string;
  is_sample: boolean;
  active_status: string | null;
  published: boolean;
}

async function loadVideos(q: Queryable, ids: string[]): Promise<Map<string, SchedulableVideo>> {
  const rows = await q.query<SchedulableVideo>(
    `SELECT v.id, v.title, v.filename, v.caption, v.thumbnail_url, v.upload_status, v.is_sample,
            (SELECT status FROM scheduled_posts sp WHERE sp.video_id = v.id AND sp.status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING') LIMIT 1) AS active_status,
            EXISTS (SELECT 1 FROM scheduled_posts sp WHERE sp.video_id = v.id AND sp.status = 'PUBLISHED') AS published
       FROM videos v WHERE v.id = ANY($1::uuid[]) AND v.deleted_at IS NULL`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

function videoProblem(v: SchedulableVideo | undefined): string | null {
  if (!v) return "Video not found.";
  if (v.upload_status !== "UPLOADED") return `"${v.title}" has not finished uploading.`;
  if (v.is_sample) return `"${v.title}" is a sample video and cannot be published.`;
  if (v.published) return `"${v.title}" has already been published.`;
  if (v.active_status) return `"${v.title}" is already scheduled.`;
  return null;
}

async function occupiedInstants(q: Queryable): Promise<string[]> {
  const rows = await q.query<{ t: Date | string }>(
    `SELECT scheduled_at_utc AS t FROM scheduled_posts WHERE status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING')`,
  );
  return rows.map((r) => new Date(r.t).toISOString());
}

export const scheduleRoutes = new Hono<AppEnv>()
  /** Generate slots without saving anything. */
  .post("/preview", async (c) => {
    const { db, now } = deps(c);
    const input = parse(schedulePreviewSchema, await readJson(c));
    const videoIds = input.mode === "custom" ? input.slots.map((s) => s.videoId) : input.videoIds;
    if (new Set(videoIds).size !== videoIds.length) throw badRequest("The same Reel was selected more than once.");
    const [videos, occupied] = await Promise.all([loadVideos(db, videoIds), occupiedInstants(db)]);

    let slots: GeneratedSlot[];
    try {
      const opts = { now: now(), occupied };
      slots =
        input.mode === "daily"
          ? generateDaily(input, opts)
          : input.mode === "weekly"
            ? generateWeekly({ ...input, weekdayTimes: Object.fromEntries(Object.entries(input.weekdayTimes).map(([k, v]) => [Number(k), v])) }, opts)
            : generateCustom(input, opts);
    } catch (err) {
      throw badRequest((err as Error).message);
    }

    const out: SchedulePreviewSlotDto[] = slots.map((s) => {
      const v = videos.get(s.videoId);
      const problem = videoProblem(v);
      return {
        ...s,
        videoTitle: v?.title ?? "Unknown video",
        thumbnailUrl: v?.thumbnail_url ?? null,
        warnings: problem ? [...s.warnings, "UNAVAILABLE"] : s.warnings,
        ...(problem ? { problem } : {}),
      };
    });
    return c.json({ slots: out });
  })

  /** Save slots as drafts (or scheduled when activate=true) in one transaction. */
  .post("/commit", async (c) => {
    const { db, kv, now } = deps(c);
    const input = parse(scheduleCommitSchema, await readJson(c));
    const ids = input.slots.map((s) => s.videoId);
    if (new Set(ids).size !== ids.length) throw badRequest("The same Reel appears more than once in this schedule.");
    const earliest = now().getTime() + 60_000;
    const past = input.slots.find((s) => Date.parse(s.scheduledAtUtc) < earliest);
    if (past) throw badRequest("One or more times are in the past. Pick a later date or time.");

    const created = await db.tx(async (q) => {
      const [videos, settings] = await Promise.all([loadVideos(q, ids), getSettings(q)]);
      const problems = ids.map((id) => videoProblem(videos.get(id))).filter((p): p is string => p !== null);
      if (problems.length) throw conflict(problems.slice(0, 3).join(" ") + (problems.length > 3 ? ` (+${problems.length - 3} more)` : ""), { problems });

      const status = input.activate ? "SCHEDULED" : "DRAFT";
      const postIds: string[] = [];
      for (const s of input.slots) {
        const v = videos.get(s.videoId)!;
        const [row] = await q.query<{ id: string }>(
          `INSERT INTO scheduled_posts (video_id, scheduled_at_utc, timezone, caption, share_to_feed, status)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [s.videoId, s.scheduledAtUtc, s.timezone, s.caption ?? resolveCaption(settings, v), settings.shareToFeedDefault, status],
        );
        postIds.push(row!.id);
        await logEvent(q, { postId: row!.id, videoId: s.videoId, eventType: "CREATED", toStatus: status, actor: "user", message: `Scheduled for ${s.scheduledAtUtc} (${s.timezone}).` });
      }
      return postIds;
    });
    await refreshNextWake(db, kv);
    return c.json({ created: created.length, postIds: created, status: input.activate ? "SCHEDULED" : "DRAFT" }, 201);
  })

  /** Activate drafts: DRAFT → SCHEDULED. With no ids, activates every draft. */
  .post("/activate", async (c) => {
    const { db, kv, now } = deps(c);
    const body = (await readJson(c)) as { postIds?: unknown };
    const ids = body.postIds === undefined ? null : parse(postIdsSchema, body).postIds;
    const drafts = await db.query<{ id: string; scheduled_at_utc: Date | string }>(
      `SELECT id, scheduled_at_utc FROM scheduled_posts WHERE status = 'DRAFT' ${ids ? "AND id = ANY($1::uuid[])" : ""} ORDER BY scheduled_at_utc`,
      ids ? [ids] : [],
    );
    const skipped: { id: string; reason: string }[] = [];
    let activated = 0;
    for (const d of drafts) {
      if (new Date(d.scheduled_at_utc).getTime() < now().getTime() + 60_000) {
        skipped.push({ id: d.id, reason: "Its time has passed. Reschedule it first." });
        continue;
      }
      const r = await transitionPost(db, { postId: d.id, from: "DRAFT", to: "SCHEDULED", actor: "user", message: "Schedule activated." });
      if (r) activated++;
    }
    if (activated === 0 && drafts.length > 0 && skipped.length === drafts.length) {
      throw new ApiError(409, "ALL_PAST", "Every selected draft is in the past. Reschedule them first.", { skipped });
    }
    await refreshNextWake(db, kv);
    return c.json({ activated, skipped });
  });
