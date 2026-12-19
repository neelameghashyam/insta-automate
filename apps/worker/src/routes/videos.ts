import { Hono } from "hono";
import { idListSchema, videoCaptionsBulkSchema, videoListQuerySchema, videoPatchSchema } from "@reels/shared";
import type { AppEnv } from "../http";
import { deps, readJson } from "../http";
import { ApiError, notFound, parse } from "../lib/errors";
import type { Deps } from "../deps";
import { getVideoDto, getVideoRow, listVideos } from "../repos/videos";
import { transitionPost } from "../repos/posts";
import { storageSummary } from "../services/storageUsage";

type DeleteResult = { id: string; deleted: boolean; reason?: string };

/** Delete a video that has never been published. Cancels its pending schedule first. */
export async function deleteVideo(d: Deps, id: string): Promise<DeleteResult> {
  const v = await getVideoRow(d.db, id);
  if (!v) return { id, deleted: false, reason: "Video not found." };
  const posts = await d.db.query<{ id: string; status: string }>(`SELECT id, status FROM scheduled_posts WHERE video_id = $1`, [id]);
  if (posts.some((p) => p.status === "PUBLISHED")) {
    return { id, deleted: false, reason: "Already published; kept for your publishing history." };
  }
  if (posts.some((p) => p.status === "PROCESSING")) {
    return { id, deleted: false, reason: "Being published right now." };
  }
  await d.db.tx(async (q) => {
    for (const p of posts.filter((p) => ["DRAFT", "SCHEDULED", "PAUSED"].includes(p.status))) {
      const done = await transitionPost(q, {
        postId: p.id,
        from: ["DRAFT", "SCHEDULED", "PAUSED"],
        to: "CANCELLED",
        actor: "user",
        message: "Cancelled because the video was deleted.",
      });
      if (!done) throw new ApiError(409, "CONFLICT", "The schedule changed while deleting. Try again.");
    }
    if (posts.length === 0) {
      await q.query(`DELETE FROM videos WHERE id = $1`, [id]);
    } else {
      await q.query(`UPDATE videos SET deleted_at = now(), r2_deleted_at = now(), updated_at = now() WHERE id = $1`, [id]);
    }
  });
  if (v.multipart_upload_id) await d.storage.abortMultipart(v.r2_object_key, v.multipart_upload_id);
  await d.storage.delete([v.r2_object_key, v.thumbnail_object_key ?? ""].filter(Boolean));
  return { id, deleted: true };
}

export const videoRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const query = parse(videoListQuerySchema, c.req.query());
    const { items, total } = await listVideos(deps(c).db, query);
    return c.json({ items, total, page: query.page, pageSize: query.pageSize });
  })
  .get("/storage", async (c) => c.json(await storageSummary(deps(c).db)))
  .get("/:id", async (c) => {
    const v = await getVideoDto(deps(c).db, c.req.param("id"));
    if (!v) throw notFound("Video");
    return c.json(v);
  })
  .patch("/:id", async (c) => {
    const { db } = deps(c);
    const id = c.req.param("id");
    const patch = parse(videoPatchSchema, await readJson(c));
    if (!(await getVideoRow(db, id))) throw notFound("Video");
    await db.tx(async (q) => {
      if (patch.title !== undefined) await q.query(`UPDATE videos SET title = $2, updated_at = now() WHERE id = $1`, [id, patch.title]);
      if (patch.caption !== undefined) {
        await q.query(`UPDATE videos SET caption = $2, updated_at = now() WHERE id = $1`, [id, patch.caption]);
        // Keep not-yet-published schedules in sync with the edited caption.
        await q.query(
          `UPDATE scheduled_posts SET caption = $2, updated_at = now() WHERE video_id = $1 AND status IN ('DRAFT','SCHEDULED','PAUSED')`,
          [id, patch.caption],
        );
      }
    });
    return c.json(await getVideoDto(db, id));
  })
  .delete("/:id", async (c) => {
    const r = await deleteVideo(deps(c), c.req.param("id"));
    if (!r.deleted) throw new ApiError(r.reason === "Video not found." ? 404 : 409, "CANNOT_DELETE", r.reason ?? "Cannot delete.");
    return c.json(r);
  })
  /** Apply many captions at once (spreadsheet import). Also updates not-yet-published schedules. */
  .post("/bulk-captions", async (c) => {
    const { db } = deps(c);
    const { items } = parse(videoCaptionsBulkSchema, await readJson(c));
    if (new Set(items.map((i) => i.id)).size !== items.length) throw new ApiError(400, "DUPLICATE", "The same Reel appears more than once.");
    const result = await db.tx(async (q) => {
      const found = new Set(
        (await q.query<{ id: string }>(`SELECT id FROM videos WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [items.map((i) => i.id)])).map((r) => r.id),
      );
      let updated = 0;
      let schedulesUpdated = 0;
      for (const it of items) {
        if (!found.has(it.id)) continue;
        await q.query(`UPDATE videos SET caption = $2, title = COALESCE($3, title), updated_at = now() WHERE id = $1`, [it.id, it.caption, it.title ?? null]);
        const synced = await q.query<{ id: string }>(
          `UPDATE scheduled_posts SET caption = $2, updated_at = now() WHERE video_id = $1 AND status IN ('DRAFT','SCHEDULED','PAUSED') RETURNING id`,
          [it.id, it.caption],
        );
        updated++;
        schedulesUpdated += synced.length;
      }
      return { updated, schedulesUpdated, missing: items.filter((i) => !found.has(i.id)).map((i) => i.id) };
    });
    return c.json(result);
  })
  .post("/bulk-delete", async (c) => {
    const { ids } = parse(idListSchema, await readJson(c));
    const results: DeleteResult[] = [];
    for (const id of ids) results.push(await deleteVideo(deps(c), id));
    return c.json({ results, deleted: results.filter((r) => r.deleted).length });
  });
