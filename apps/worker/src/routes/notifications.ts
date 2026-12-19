import { Hono } from "hono";
import type { AppEnv } from "../http";
import { deps } from "../http";
import { listNotifications } from "../repos/notifications";

export const notificationRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await listNotifications(deps(c).db)))
  .post("/read-all", async (c) => {
    await deps(c).db.query(`UPDATE notifications SET read_at = now() WHERE read_at IS NULL`);
    return c.json({ ok: true });
  })
  .post("/:id/read", async (c) => {
    await deps(c).db.query(`UPDATE notifications SET read_at = now() WHERE id = $1 AND read_at IS NULL`, [c.req.param("id")]);
    return c.json({ ok: true });
  });
