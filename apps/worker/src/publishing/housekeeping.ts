import { formatBytes } from "@reels/shared";
import type { Deps } from "../deps";
import { getActiveAccount, refreshIfNeeded } from "../instagram/accounts";
import { notify } from "../repos/notifications";
import { getSettings } from "../repos/settings";
import { storageSummary } from "../services/storageUsage";

/** Hourly maintenance. Each part is independent; one failing does not stop the others. */
export async function runHousekeeping(d: Deps): Promise<string[]> {
  const done: string[] = [];
  const now = d.now();
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      done.push(name);
    } catch (err) {
      done.push(`${name}: failed (${(err as Error).message})`);
    }
  };

  await step("token-refresh", async () => {
    const account = await getActiveAccount(d.db);
    if (account) await refreshIfNeeded(d, account);
  });

  await step("storage-check", async () => {
    const s = await storageSummary(d.db);
    if (s.level !== "ok") {
      const month = now.toISOString().slice(0, 7);
      await notify(d.db, {
        type: "STORAGE_LOW",
        title: s.level === "critical" ? "Storage almost full" : "Storage getting full",
        body: `${formatBytes(s.usedBytes)} of ${formatBytes(s.limitBytes)} used. Consider turning on "delete videos after publishing" in Settings.`,
        link: "/settings",
        dedupeKey: `storage:${s.level}:${month}`,
      });
    }
  });

  await step("abandoned-uploads", async () => {
    const stale = await d.db.query<{ id: string; r2_object_key: string; thumbnail_object_key: string | null; multipart_upload_id: string | null }>(
      `SELECT id, r2_object_key, thumbnail_object_key, multipart_upload_id FROM videos
        WHERE upload_status IN ('PENDING','FAILED') AND created_at < $1 LIMIT 20`,
      [new Date(now.getTime() - 24 * 3600_000).toISOString()],
    );
    for (const v of stale) {
      if (v.multipart_upload_id) await d.storage.abortMultipart(v.r2_object_key, v.multipart_upload_id);
      await d.storage.delete([v.r2_object_key, v.thumbnail_object_key ?? ""].filter(Boolean));
      await d.db.query(`DELETE FROM videos WHERE id = $1 AND upload_status IN ('PENDING','FAILED') AND NOT EXISTS (SELECT 1 FROM scheduled_posts WHERE video_id = $1)`, [v.id]);
    }
  });

  await step("overdue-check", async () => {
    const settings = await getSettings(d.db);
    if (!settings.publishingEnabled) return;
    const [r] = await d.db.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM scheduled_posts WHERE status = 'SCHEDULED' AND scheduled_at_utc < $1 AND next_check_at IS NULL`,
      [new Date(now.getTime() - 30 * 60_000).toISOString()],
    );
    if (Number(r?.n ?? 0) > 0) {
      await notify(d.db, {
        type: "SCHEDULER_STALLED",
        title: "Some Reels are running late",
        body: `${r!.n} scheduled Reel(s) are more than 30 minutes overdue. Check the Instagram connection and the scheduler status in Settings.`,
        link: "/queue",
        dedupeKey: `overdue:${now.toISOString().slice(0, 13)}`,
      });
    }
  });

  await step("prune", async () => {
    const iso = (ms: number) => new Date(now.getTime() - ms).toISOString();
    await d.db.query(`DELETE FROM scheduler_runs WHERE started_at < $1`, [iso(7 * 86_400_000)]);
    await d.db.query(`DELETE FROM sessions WHERE expires_at < $1`, [now.toISOString()]);
    await d.db.query(`DELETE FROM oauth_states WHERE expires_at < $1`, [now.toISOString()]);
    await d.db.query(`DELETE FROM rate_limits WHERE window_start < $1`, [iso(86_400_000)]);
  });

  return done;
}
