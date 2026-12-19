import type { Queryable } from "../db/types";

export interface AppSettings {
  publishingEnabled: boolean;
  defaultTimezone: string;
  defaultPostTime: string;
  defaultIntervalDays: number;
  captionMode: "per_video" | "template";
  captionTemplate: string;
  shareToFeedDefault: boolean;
  storageLimitBytes: number;
  storageWarnRatio: number;
  deleteAfterPublish: boolean;
}

const KEY_MAP: Record<keyof AppSettings, string> = {
  publishingEnabled: "publishing_enabled",
  defaultTimezone: "default_timezone",
  defaultPostTime: "default_post_time",
  defaultIntervalDays: "default_interval_days",
  captionMode: "caption_mode",
  captionTemplate: "caption_template",
  shareToFeedDefault: "share_to_feed_default",
  storageLimitBytes: "storage_limit_bytes",
  storageWarnRatio: "storage_warn_ratio",
  deleteAfterPublish: "delete_after_publish",
};

export const DEFAULT_SETTINGS: AppSettings = {
  publishingEnabled: false,
  defaultTimezone: "Asia/Kolkata",
  defaultPostTime: "20:00",
  defaultIntervalDays: 1,
  captionMode: "per_video",
  captionTemplate: "",
  shareToFeedDefault: true,
  storageLimitBytes: 10 * 1024 ** 3,
  storageWarnRatio: 0.8,
  deleteAfterPublish: false,
};

export async function getSettings(q: Queryable): Promise<AppSettings> {
  const rows = await q.query<{ key: string; value: unknown }>(`SELECT key, value FROM application_settings`);
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const [prop, key] of Object.entries(KEY_MAP)) {
    if (byKey.has(key)) out[prop] = byKey.get(key);
  }
  return out as unknown as AppSettings;
}

export async function updateSettings(q: Queryable, patch: Partial<AppSettings>): Promise<void> {
  for (const [prop, value] of Object.entries(patch)) {
    const key = KEY_MAP[prop as keyof AppSettings];
    if (!key || value === undefined) continue;
    await q.query(
      `INSERT INTO application_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
  }
}

/** Fill a caption template ({title}, {filename}) or return the per-video caption. */
export function resolveCaption(settings: AppSettings, video: { title: string; filename: string; caption: string }): string {
  if (settings.captionMode === "template" && settings.captionTemplate) {
    return settings.captionTemplate
      .replaceAll("{title}", video.title)
      .replaceAll("{filename}", video.filename)
      .slice(0, 2200);
  }
  return video.caption;
}
