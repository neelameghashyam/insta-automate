import { Hono } from "hono";
import { z } from "zod";
import { publishingToggleSchema, settingsPatchSchema, type SettingsDto } from "@reels/shared";
import type { AppEnv } from "../http";
import { deps, readJson, requireSession } from "../http";
import { ApiError, conflict, notFound, parse } from "../lib/errors";
import { integrationStatus, maxUploadBytes } from "../env";
import { getSettings, updateSettings } from "../repos/settings";
import { getActiveAccount } from "../instagram/accounts";
import { refreshNextWake, setEnabledFlag } from "../publishing/gate";
import { runTick } from "../publishing/scheduler";
import { rateLimit } from "../auth/sessions";
import { logEvent } from "../repos/logs";
import { schedulerHealth } from "./dashboard";

async function settingsDto(c: Parameters<typeof deps>[0]): Promise<SettingsDto> {
  const d = deps(c);
  const s = await getSettings(d.db);
  return { ...s, maxUploadBytes: maxUploadBytes(d.env), integrations: integrationStatus(d.env) };
}

export const settingsRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await settingsDto(c)))
  .patch("/", async (c) => {
    const patch = parse(settingsPatchSchema, await readJson(c));
    await updateSettings(deps(c).db, patch);
    return c.json(await settingsDto(c));
  })

  /** Master switch: activates or pauses all automatic publishing. */
  .post("/publishing", async (c) => {
    const d = deps(c);
    const { enabled } = parse(publishingToggleSchema, await readJson(c));
    if (enabled) {
      const account = await getActiveAccount(d.db);
      if (!account || account.connection_status !== "CONNECTED") {
        throw conflict("Connect your Instagram account before turning on automatic publishing.");
      }
    }
    await updateSettings(d.db, { publishingEnabled: enabled });
    await setEnabledFlag(d.kv, enabled);
    await refreshNextWake(d.db, d.kv);
    await logEvent(d.db, { eventType: enabled ? "PUBLISHING_RESUMED" : "PUBLISHING_PAUSED", actor: "user", message: enabled ? "Automatic publishing turned on." : "Automatic publishing paused." });
    return c.json(await settingsDto(c));
  })

  .get("/health", async (c) => c.json(await schedulerHealth(deps(c))))

  .post("/test/database", async (c) => {
    const d = deps(c);
    const started = Date.now();
    try {
      const [r] = await d.db.query<{ n: string | number }>(`SELECT count(*) AS n FROM schema_migrations`);
      return c.json({ ok: true, message: `Connected (${Date.now() - started} ms, ${r?.n ?? 0} migrations applied).` });
    } catch (err) {
      return c.json({ ok: false, message: `Database error: ${(err as Error).message}` });
    }
  })

  .post("/test/r2", async (c) => {
    const d = deps(c);
    const st = integrationStatus(d.env);
    if (!st.r2) return c.json({ ok: false, message: "R2 is not fully configured (account id, access keys, bucket binding)." });
    try {
      await d.storage.head("healthcheck/does-not-exist");
      await d.storage.presignPut("healthcheck/does-not-exist");
    } catch (err) {
      return c.json({ ok: false, message: `R2 bucket error: ${(err as Error).message}` });
    }
    if (!d.env.R2_PUBLIC_BASE_URL || /example\.com/.test(d.env.R2_PUBLIC_BASE_URL)) {
      return c.json({ ok: false, message: "Bucket reachable, but R2_PUBLIC_BASE_URL is not set to your public custom domain." });
    }
    try {
      const probe = await d.checkUrl(`${d.env.R2_PUBLIC_BASE_URL.replace(/\/+$/, "")}/healthcheck/does-not-exist`);
      // A 404 from the custom domain means DNS and TLS work and R2 is answering.
      const ok = probe.status === 404 || probe.ok;
      return c.json({ ok, message: ok ? "Bucket and public domain are working." : `Public domain answered HTTP ${probe.status}.` });
    } catch (err) {
      return c.json({ ok: false, message: `Public domain unreachable: ${(err as Error).message}` });
    }
  })

  /** Check that Meta will be able to fetch a specific video. */
  .post("/test/video-url", async (c) => {
    const d = deps(c);
    const { videoId } = parse(z.object({ videoId: z.uuid() }), await readJson(c));
    const [v] = await d.db.query<{ public_video_url: string | null; file_size: string | number }>(`SELECT public_video_url, file_size FROM videos WHERE id = $1`, [videoId]);
    if (!v?.public_video_url) throw notFound("Video");
    try {
      const r = await d.checkUrl(v.public_video_url);
      const sizeOk = r.size === null || r.size === Number(v.file_size);
      return c.json({
        ok: r.ok && sizeOk,
        message: r.ok ? (sizeOk ? `Reachable (${r.contentType ?? "unknown type"}).` : "Reachable, but the size does not match the upload.") : `Not reachable: HTTP ${r.status}.`,
      });
    } catch (err) {
      return c.json({ ok: false, message: `Not reachable: ${(err as Error).message}` });
    }
  })

  /** Run the scheduler immediately (same code path as the cron). */
  .post("/scheduler/run", async (c) => {
    const d = deps(c);
    const s = requireSession(c);
    if (!(await rateLimit(d.db, `run-now:${s.userId}`, 10, 600, d.now()))) throw new ApiError(429, "RATE_LIMITED", "Please wait a few minutes before running the scheduler again.");
    return c.json(await runTick(d, { force: true }));
  });
