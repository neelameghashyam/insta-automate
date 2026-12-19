import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "./pgliteDb";
import { runMigrations, splitSql } from "../src/db/migrate";
import { loadMigrations } from "../scripts/load-migrations";
import { getSettings, updateSettings, resolveCaption, DEFAULT_SETTINGS } from "../src/repos/settings";
import { isUniqueViolation } from "../src/db/types";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(async () => {
  await db.close();
});

async function seedVideo() {
  const [u] = await db.query<{ id: string }>(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`);
  const [v] = await db.query<{ id: string }>(
    `INSERT INTO videos (user_id, filename, title, r2_object_key, file_size, content_type, upload_status)
     VALUES ($1, 'a.mp4', 'A', 'k/a.mp4', 10, 'video/mp4', 'UPLOADED') RETURNING id`,
    [u!.id],
  );
  return v!.id;
}

describe("migrations", () => {
  it("are idempotent", async () => {
    expect(await runMigrations(db, loadMigrations())).toEqual([]);
  });
  it("split statements and skip comments", () => {
    expect(splitSql("-- c\nSELECT 1;\nSELECT 2;\n")).toEqual(["SELECT 1", "SELECT 2"]);
  });
});

describe("constraints", () => {
  it("allow only one active schedule per video", async () => {
    const videoId = await seedVideo();
    const insert = (status: string) =>
      db.query(
        `INSERT INTO scheduled_posts (video_id, scheduled_at_utc, timezone, status) VALUES ($1, now(), 'UTC', $2)`,
        [videoId, status],
      );
    await insert("SCHEDULED");
    const err = await insert("DRAFT").catch((e) => e);
    expect(isUniqueViolation(err)).toBe(true);
    // Cancelled/failed history rows do not block a new schedule.
    await db.query(`UPDATE scheduled_posts SET status='CANCELLED'`);
    await insert("DRAFT");
  });

  it("reject PROCESSING rows without a lock", async () => {
    const videoId = await seedVideo();
    await expect(
      db.query(`INSERT INTO scheduled_posts (video_id, scheduled_at_utc, timezone, status) VALUES ($1, now(), 'UTC', 'PROCESSING')`, [videoId]),
    ).rejects.toThrow();
  });
});

describe("settings", () => {
  it("returns seeded defaults and persists updates", async () => {
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
    await updateSettings(db, { defaultPostTime: "09:30", publishingEnabled: true });
    const s = await getSettings(db);
    expect(s.defaultPostTime).toBe("09:30");
    expect(s.publishingEnabled).toBe(true);
  });
  it("resolves caption templates", () => {
    const s = { ...DEFAULT_SETTINGS, captionMode: "template" as const, captionTemplate: "{title} #reels" };
    expect(resolveCaption(s, { title: "Sunset", filename: "a.mp4", caption: "x" })).toBe("Sunset #reels");
    expect(resolveCaption(DEFAULT_SETTINGS, { title: "Sunset", filename: "a.mp4", caption: "x" })).toBe("x");
  });
});
