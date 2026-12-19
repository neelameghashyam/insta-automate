import { Hono } from "hono";
import { z } from "zod";
import {
  addDaysToLocalDate,
  bulkRescheduleSchema,
  EDITABLE_POST_STATUSES,
  generateDaily,
  isEditable,
  markPublishedSchema,
  postListQuerySchema,
  postPatchSchema,
  rescheduleSchema,
  retryEligibility,
  retrySchema,
  swapSchema,
  utcToLocalParts,
  zonedToUtc,
  type PostDetailDto,
  type PostLogDto,
  type PostStatus,
} from "@reels/shared";
import type { AppEnv } from "../http";
import { deps, readJson } from "../http";
import { ApiError, badRequest, conflict, notFound, parse } from "../lib/errors";
import type { Deps } from "../deps";
import type { Queryable } from "../db/types";
import { getPost, iso, POST_SELECT, toPostDto, transitionPost, type PostRowWithVideo } from "../repos/posts";
import { logEvent } from "../repos/logs";
import { refreshNextWake } from "../publishing/gate";
import { runTick } from "../publishing/scheduler";

const EDITABLE = [...EDITABLE_POST_STATUSES] as PostStatus[];

async function mustGetPost(q: Queryable, id: string): Promise<PostRowWithVideo> {
  const p = await getPost(q, id);
  if (!p) throw notFound("Scheduled Reel");
  return p;
}

function assertFuture(d: Deps, utc: Date) {
  if (utc.getTime() < d.now().getTime() + 60_000) throw badRequest("That time has already passed. Pick a later date or time.");
}

async function assertSlotFree(q: Queryable, utc: Date, exceptIds: string[]) {
  const rows = await q.query(
    `SELECT 1 FROM scheduled_posts WHERE scheduled_at_utc = $1 AND status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING') AND NOT (id = ANY($2::uuid[]))`,
    [utc.toISOString(), exceptIds],
  );
  if (rows.length) throw conflict("Another Reel is already scheduled at exactly that time.");
}

/** Move one post to a new instant (editable statuses only). */
async function moveTo(q: Queryable, post: PostRowWithVideo, utc: Date, timezone: string, message: string): Promise<void> {
  if (!isEditable(post.status)) throw conflict(`"${post.video_title}" is ${post.status.toLowerCase()} and can no longer be moved.`);
  const r = await transitionPost(q, {
    postId: post.id,
    from: post.status,
    to: post.status,
    patch: { scheduled_at_utc: utc, timezone, next_check_at: null },
    actor: "user",
    eventType: "RESCHEDULED",
    message,
  });
  if (!r) throw conflict("This Reel changed while you were editing it. Refresh and try again.");
}

const bulkActionSchema = z.object({
  action: z.enum(["pause", "resume", "unschedule"]),
  postIds: z.array(z.uuid()).min(1).max(1000),
});

async function simpleTransition(d: Deps, id: string, action: "pause" | "resume" | "unschedule"): Promise<void> {
  const post = await mustGetPost(d.db, id);
  if (action === "pause") {
    const r = await transitionPost(d.db, { postId: id, from: "SCHEDULED", to: "PAUSED", actor: "user", message: "Paused." }).catch(() => null);
    if (!r) throw conflict(post.status === "PROCESSING" ? "This Reel is being published right now and cannot be paused." : `A ${post.status.toLowerCase()} Reel cannot be paused.`);
  } else if (action === "resume") {
    if (post.status !== "PAUSED") throw conflict("Only paused Reels can be resumed.");
    if (new Date(post.scheduled_at_utc).getTime() < d.now().getTime() + 60_000) {
      throw conflict("This Reel's time has passed while it was paused. Reschedule it to resume.");
    }
    const r = await transitionPost(d.db, { postId: id, from: "PAUSED", to: "SCHEDULED", actor: "user", message: "Resumed." });
    if (!r) throw conflict("This Reel changed. Refresh and try again.");
  } else {
    const r = await transitionPost(d.db, { postId: id, from: EDITABLE, to: "CANCELLED", actor: "user", message: "Unscheduled." }).catch(() => null);
    if (!r) throw conflict(post.status === "PROCESSING" ? "This Reel is being published right now." : `A ${post.status.toLowerCase()} Reel cannot be unscheduled.`);
  }
}

export const postRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const query = parse(postListQuerySchema, c.req.query());
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.status === "PENDING") where.push(`p.status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING')`);
    else if (query.status !== "ALL") {
      params.push(query.status);
      where.push(`p.status = $${params.length}`);
    }
    if (query.from) {
      params.push(query.from);
      where.push(`p.scheduled_at_utc >= $${params.length}`);
    }
    if (query.to) {
      params.push(query.to);
      where.push(`p.scheduled_at_utc < $${params.length}`);
    }
    params.push(query.pageSize, (query.page - 1) * query.pageSize);
    const rows = await deps(c).db.query<PostRowWithVideo & { total: string | number }>(
      `SELECT p.*, v.title AS video_title, v.thumbnail_url, count(*) OVER () AS total
         FROM scheduled_posts p JOIN videos v ON v.id = p.video_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY p.scheduled_at_utc ${query.order === "desc" ? "DESC" : "ASC"}, p.created_at
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return c.json({ items: rows.map(toPostDto), total: Number(rows[0]?.total ?? 0), page: query.page, pageSize: query.pageSize });
  })

  .get("/:id", async (c) => {
    const { db } = deps(c);
    const post = await mustGetPost(db, c.req.param("id"));
    const logs = await db.query<{ id: string | number; event_type: string; from_status: PostStatus | null; to_status: PostStatus | null; actor: "user" | "scheduler"; message: string; created_at: Date | string }>(
      `SELECT id, event_type, from_status, to_status, actor, message, created_at FROM publishing_logs WHERE scheduled_post_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200`,
      [post.id],
    );
    const body: PostDetailDto = {
      ...toPostDto(post),
      logs: logs.map((l): PostLogDto => ({ id: String(l.id), eventType: l.event_type, fromStatus: l.from_status, toStatus: l.to_status, actor: l.actor, message: l.message, createdAt: iso(l.created_at)! })),
    };
    return c.json(body);
  })

  .patch("/:id", async (c) => {
    const { db } = deps(c);
    const post = await mustGetPost(db, c.req.param("id"));
    const patch = parse(postPatchSchema, await readJson(c));
    if (!isEditable(post.status)) throw conflict(`A ${post.status.toLowerCase()} Reel can no longer be edited.`);
    const r = await transitionPost(db, {
      postId: post.id,
      from: post.status,
      to: post.status,
      patch: { ...(patch.caption !== undefined ? { caption: patch.caption } : {}), ...(patch.shareToFeed !== undefined ? { share_to_feed: patch.shareToFeed } : {}) },
      actor: "user",
      eventType: "EDITED",
      message: "Details edited.",
    });
    if (!r) throw conflict("This Reel changed. Refresh and try again.");
    return c.json(toPostDto((await getPost(db, post.id))!));
  })

  .post("/:id/reschedule", async (c) => {
    const d = deps(c);
    const input = parse(rescheduleSchema, await readJson(c));
    const utc = zonedToUtc(input.localDate, input.localTime, input.timezone).utc;
    assertFuture(d, utc);
    await d.db.tx(async (q) => {
      const post = await mustGetPost(q, c.req.param("id"));
      await assertSlotFree(q, utc, [post.id]);
      await moveTo(q, post, utc, input.timezone, `Moved to ${input.localDate} ${input.localTime} (${input.timezone}).`);
    });
    await refreshNextWake(d.db, d.kv);
    return c.json(toPostDto((await getPost(d.db, c.req.param("id")))!));
  })

  .post("/swap", async (c) => {
    const d = deps(c);
    const { a, b } = parse(swapSchema, await readJson(c));
    await d.db.tx(async (q) => {
      const pa = await mustGetPost(q, a);
      const pb = await mustGetPost(q, b);
      const ta = new Date(pa.scheduled_at_utc);
      const tb = new Date(pb.scheduled_at_utc);
      await moveTo(q, pa, tb, pb.timezone, `Swapped with "${pb.video_title}".`);
      await moveTo(q, pb, ta, pa.timezone, `Swapped with "${pa.video_title}".`);
    });
    await refreshNextWake(d.db, d.kv);
    return c.json({ ok: true });
  })

  .post("/bulk-reschedule", async (c) => {
    const d = deps(c);
    const input = parse(bulkRescheduleSchema, await readJson(c));
    let moved = 0;
    await d.db.tx(async (q) => {
      const posts = await q.query<PostRowWithVideo>(`${POST_SELECT} WHERE p.id = ANY($1::uuid[]) ORDER BY p.scheduled_at_utc`, [input.postIds]);
      if (posts.length !== input.postIds.length) throw notFound("One or more Reels");
      const locked = posts.find((p) => !isEditable(p.status));
      if (locked) throw conflict(`"${locked.video_title}" is ${locked.status.toLowerCase()} and cannot be moved.`);
      const ids = posts.map((p) => p.id);
      let targets: { post: PostRowWithVideo; utc: Date; tz: string }[];
      if (input.mode === "shift") {
        targets = posts.map((p) => {
          const local = utcToLocalParts(p.scheduled_at_utc, p.timezone);
          const utc = zonedToUtc(addDaysToLocalDate(local.localDate, input.shiftDays), local.localTime, p.timezone).utc;
          return { post: p, utc, tz: p.timezone };
        });
      } else {
        const occupied = (
          await q.query<{ t: Date | string }>(
            `SELECT scheduled_at_utc AS t FROM scheduled_posts WHERE status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING') AND NOT (id = ANY($1::uuid[]))`,
            [ids],
          )
        ).map((r) => new Date(r.t).toISOString());
        const slots = generateDaily({ videoIds: posts.map((p) => p.id), startDate: input.startDate, time: input.time, timezone: input.timezone, intervalDays: input.intervalDays }, { now: d.now(), occupied });
        targets = slots.map((s, i) => ({ post: posts[i]!, utc: new Date(s.scheduledAtUtc), tz: s.timezone }));
      }
      for (const t of targets) assertFuture(d, t.utc);
      for (const t of targets) await assertSlotFree(q, t.utc, ids);
      for (const t of targets) {
        await moveTo(q, t.post, t.utc, t.tz, input.mode === "shift" ? `Shifted by ${input.shiftDays} day(s).` : "Rescheduled in bulk.");
        moved++;
      }
    });
    await refreshNextWake(d.db, d.kv);
    return c.json({ moved });
  })

  .post("/bulk", async (c) => {
    const d = deps(c);
    const { action, postIds } = parse(bulkActionSchema, await readJson(c));
    const results: { id: string; ok: boolean; reason?: string }[] = [];
    for (const id of postIds) {
      try {
        await simpleTransition(d, id, action);
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, reason: (err as Error).message });
      }
    }
    await refreshNextWake(d.db, d.kv);
    return c.json({ results, succeeded: results.filter((r) => r.ok).length });
  })

  .post("/:id/pause", async (c) => {
    const d = deps(c);
    await simpleTransition(d, c.req.param("id"), "pause");
    await refreshNextWake(d.db, d.kv);
    return c.json(toPostDto((await getPost(d.db, c.req.param("id")))!));
  })
  .post("/:id/resume", async (c) => {
    const d = deps(c);
    await simpleTransition(d, c.req.param("id"), "resume");
    await refreshNextWake(d.db, d.kv);
    return c.json(toPostDto((await getPost(d.db, c.req.param("id")))!));
  })
  .post("/:id/unschedule", async (c) => {
    const d = deps(c);
    await simpleTransition(d, c.req.param("id"), "unschedule");
    await refreshNextWake(d.db, d.kv);
    return c.json(toPostDto((await getPost(d.db, c.req.param("id")))!));
  })

  /** Retry a failed post. Never automatic for ambiguous outcomes: requires explicit confirmation. */
  .post("/:id/retry", async (c) => {
    const d = deps(c);
    const post = await mustGetPost(d.db, c.req.param("id"));
    const { confirmPossibleDuplicate } = parse(retrySchema, await readJson(c));
    const elig = retryEligibility({ status: post.status, failureKind: post.failure_kind });
    if (!elig.allowed) throw conflict(elig.reason);
    if (elig.requiresConfirmation && !confirmPossibleDuplicate) {
      throw new ApiError(409, "CONFIRMATION_REQUIRED", elig.reason ?? "Confirmation required.");
    }
    const [active] = await d.db.query(`SELECT 1 FROM scheduled_posts WHERE video_id = $1 AND status = 'PUBLISHED'`, [post.video_id]);
    if (active) throw conflict("This video has already been published.");
    const when = new Date(Math.max(d.now().getTime() + 60_000, new Date(post.scheduled_at_utc).getTime()));
    const r = await transitionPost(d.db, {
      postId: post.id,
      from: "FAILED",
      to: "SCHEDULED",
      patch: {
        scheduled_at_utc: when,
        publish_stage: null,
        failure_kind: null,
        ig_container_id: null,
        container_created_at: null,
        transient_failures: 0,
        next_check_at: null,
        error_code: null,
        error_message: null,
        lock_expires_at: null,
      },
      actor: "user",
      eventType: "RETRY",
      message: elig.requiresConfirmation ? "Retry requested after confirming no duplicate exists on Instagram." : "Retry requested.",
    });
    if (!r) throw conflict("This Reel changed. Refresh and try again.");
    await refreshNextWake(d.db, d.kv);
    return c.json(toPostDto((await getPost(d.db, post.id))!));
  })

  /**
   * Publish one Reel right now through the normal scheduler pipeline (used for the first real test
   * publication). Requires typing PUBLISH. Instagram processing takes a minute or more, so the
   * cron finishes the job on later ticks.
   */
  .post("/:id/publish-now", async (c) => {
    const d = deps(c);
    parse(z.object({ confirm: z.literal("PUBLISH", { error: "Type PUBLISH to confirm." }) }), await readJson(c));
    const post = await mustGetPost(d.db, c.req.param("id"));
    if (!isEditable(post.status)) throw conflict(`A ${post.status.toLowerCase()} Reel cannot be published now.`);
    const r = await transitionPost(d.db, {
      postId: post.id,
      from: post.status,
      to: "SCHEDULED",
      patch: { scheduled_at_utc: d.now(), next_check_at: null },
      actor: "user",
      eventType: "PUBLISH_NOW",
      message: "Publish-now requested by the owner.",
    });
    if (!r) throw conflict("This Reel changed. Refresh and try again.");
    await refreshNextWake(d.db, d.kv);
    const tick = await runTick(d, { force: true });
    return c.json({ post: toPostDto((await getPost(d.db, post.id))!), tick });
  })

  /** Owner confirms an ambiguous attempt actually went live on Instagram. */
  .post("/:id/mark-published", async (c) => {
    const d = deps(c);
    const post = await mustGetPost(d.db, c.req.param("id"));
    const { permalink } = parse(markPublishedSchema, await readJson(c));
    if (post.status !== "FAILED") throw conflict("Only failed Reels can be marked as published.");
    const r = await transitionPost(d.db, {
      postId: post.id,
      from: "FAILED",
      to: "PUBLISHED",
      patch: { published_at: d.now(), instagram_permalink: permalink ?? null, failure_kind: null, error_message: null, publish_stage: null, lock_expires_at: null },
      actor: "user",
      eventType: "MARKED_PUBLISHED",
      message: "Marked as published by the owner after checking Instagram.",
    });
    if (!r) throw conflict("This Reel changed. Refresh and try again.");
    await logEvent(d.db, { postId: post.id, eventType: "NOTE", actor: "user", message: permalink ? `Permalink: ${permalink}` : "No permalink provided." });
    return c.json(toPostDto((await getPost(d.db, post.id))!));
  });
