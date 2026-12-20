import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, json, uploadVideo, type Harness } from "./helpers";
import { objectKeysFor } from "../src/r2/storage";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await h.login();
});
afterEach(async () => {
  await h.close();
});

const MB = 1024 * 1024;

describe("upload URL generation", () => {
  it("issues a presigned PUT under a sanitized, non-user-controlled key", async () => {
    const res = await h.call("POST", "/api/uploads/init", { filename: "../../evil name.mp4", size: 5 * MB, contentType: "video/mp4" });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.objectKey).toMatch(/^instagram-reels\/2026\/12\/[0-9a-f-]{36}\.mp4$/);
    expect(body.objectKey).not.toContain("evil");
    expect(body.uploadUrl).toContain("X-Amz-Signature");
    expect(body.multipart).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("r2-secret-value");
  });

  it("uses multipart for large files", async () => {
    const body = await json(await h.call("POST", "/api/uploads/init", { filename: "big.mp4", size: 200 * MB, contentType: "video/mp4" }));
    expect(body.uploadUrl).toBeUndefined();
    expect(body.multipart.partCount).toBe(13);
    expect(Object.keys(body.multipart.partUrls)).toHaveLength(13);
  });

  it("rejects files over the size limit and non-video types", async () => {
    const big = await h.call("POST", "/api/uploads/init", { filename: "x.mp4", size: 400 * MB, contentType: "video/mp4" });
    expect(big.status).toBe(413);
    expect((await json(big)).error.message).toMatch(/limit is 300\.0 MB/);
    const exe = await h.call("POST", "/api/uploads/init", { filename: "x.exe", size: 10, contentType: "application/x-msdownload" });
    expect(exe.status).toBe(400);
  });

  it("refuses uploads beyond the storage allowance", async () => {
    await h.deps.db.query(`UPDATE application_settings SET value = '8388608' WHERE key = 'storage_limit_bytes'`);
    await uploadVideo(h, "a.mp4", 5 * MB);
    const res = await h.call("POST", "/api/uploads/init", { filename: "b.mp4", size: 5 * MB, contentType: "video/mp4" });
    expect(res.status).toBe(413);
    expect((await json(res)).error.code).toBe("STORAGE_FULL");
  });

  it("generates keys by date and id", () => {
    expect(objectKeysFor("abc", "video/quicktime", new Date("2027-01-05T00:00:00Z"))).toEqual({
      videoKey: "instagram-reels/2027/01/abc.mov",
      thumbnailKey: "instagram-reels/2027/01/abc.jpg",
    });
  });
});

describe("upload completion", () => {
  it("stores metadata, public URL and thumbnail", async () => {
    const v = await uploadVideo(h);
    expect(v.uploadStatus).toBe("UPLOADED");
    expect(v.title).toBe("reel 001");
    expect(v.durationMs).toBe(30000);
    expect(v.width).toBe(1080);
    expect(v.publicVideoUrl).toMatch(/^https:\/\/media\.example\.com\/instagram-reels\//);
    expect(v.thumbnailUrl).toMatch(/\.jpg$/);
    expect(v.specWarnings).toEqual([]);
  });

  it("fails clearly when the object never arrived", async () => {
    const init = await json(await h.call("POST", "/api/uploads/init", { filename: "a.mp4", size: MB, contentType: "video/mp4" }));
    const res = await h.call("POST", `/api/uploads/${init.videoId}/complete`, {});
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe("UPLOAD_MISSING");
  });

  it("completes multipart uploads", async () => {
    const init = await json(await h.call("POST", "/api/uploads/init", { filename: "big.mp4", size: 100 * MB, contentType: "video/mp4" }));
    h.storage.put(init.objectKey, 100 * MB);
    const parts = Array.from({ length: init.multipart.partCount }, (_, i) => ({ partNumber: i + 1, etag: `"e${i}"` }));
    const res = await h.call("POST", `/api/uploads/${init.videoId}/complete`, { parts });
    expect(res.status).toBe(200);
    expect(h.storage.multipart.size).toBe(0);
  });

  it("aborts and cleans up", async () => {
    const init = await json(await h.call("POST", "/api/uploads/init", { filename: "a.mp4", size: MB, contentType: "video/mp4" }));
    expect((await h.call("POST", `/api/uploads/${init.videoId}/abort`)).status).toBe(200);
    expect((await json(await h.call("GET", "/api/videos"))).total).toBe(0);
  });
});

describe("video library", () => {
  it("sorts file names by their number, not alphabetically", async () => {
    for (const f of ["Reel_100_Vidula.mp4", "Reel_10_Arjuna.mp4", "Reel_2_Karna.mp4", "Reel_9_Karna.mp4", "intro.mp4"]) await uploadVideo(h, f);
    const asc = await json(await h.call("GET", "/api/videos?sort=filename&order=asc"));
    expect(asc.items.map((v: { filename: string }) => v.filename)).toEqual(["intro.mp4", "Reel_2_Karna.mp4", "Reel_9_Karna.mp4", "Reel_10_Arjuna.mp4", "Reel_100_Vidula.mp4"]);
  });

  it("lists, searches and sorts", async () => {
    await uploadVideo(h, "beta.mp4");
    h.clock.now = new Date(h.clock.now.getTime() + 1000);
    await uploadVideo(h, "alpha.mp4");
    const byName = await json(await h.call("GET", "/api/videos?sort=filename&order=asc"));
    expect(byName.items.map((v: { filename: string }) => v.filename)).toEqual(["alpha.mp4", "beta.mp4"]);
    const search = await json(await h.call("GET", "/api/videos?q=alp"));
    expect(search.total).toBe(1);
    const unscheduled = await json(await h.call("GET", "/api/videos?filter=unscheduled"));
    expect(unscheduled.total).toBe(2);
  });

  it("edits title and caption with validation", async () => {
    const v = await uploadVideo(h);
    const res = await h.call("PATCH", `/api/videos/${v.id}`, { title: "Sunset", caption: "Golden hour #reels" });
    expect((await json(res)).caption).toBe("Golden hour #reels");
    const bad = await h.call("PATCH", `/api/videos/${v.id}`, { caption: "x".repeat(2201) });
    expect(bad.status).toBe(400);
  });

  it("deletes unpublished videos and their R2 objects", async () => {
    const v = await uploadVideo(h);
    expect((await h.call("DELETE", `/api/videos/${v.id}`)).status).toBe(200);
    expect(h.storage.deleted).toContain(v.publicVideoUrl.replace("https://media.example.com/", ""));
    expect((await h.call("GET", `/api/videos/${v.id}`)).status).toBe(404);
  });

  it("refuses to delete published videos", async () => {
    const v = await uploadVideo(h);
    await h.deps.db.query(
      `INSERT INTO scheduled_posts (video_id, scheduled_at_utc, timezone, status, published_at, instagram_media_id) VALUES ($1, now(), 'UTC', 'PUBLISHED', now(), 'm1')`,
      [v.id],
    );
    const res = await h.call("DELETE", `/api/videos/${v.id}`);
    expect(res.status).toBe(409);
    expect((await json(res)).error.message).toMatch(/published/i);
  });

  it("bulk-deletes and reports skipped items", async () => {
    const a = await uploadVideo(h, "a.mp4");
    const b = await uploadVideo(h, "b.mp4");
    await h.deps.db.query(
      `INSERT INTO scheduled_posts (video_id, scheduled_at_utc, timezone, status, published_at) VALUES ($1, now(), 'UTC', 'PUBLISHED', now())`,
      [b.id],
    );
    const res = await json(await h.call("POST", "/api/videos/bulk-delete", { ids: [a.id, b.id] }));
    expect(res.deleted).toBe(1);
    expect(res.results[1].reason).toMatch(/published/i);
  });

  it("reports storage usage", async () => {
    await uploadVideo(h, "a.mp4", 5 * MB);
    const s = await json(await h.call("GET", "/api/videos/storage"));
    expect(s.usedBytes).toBe(5 * MB);
    expect(s.level).toBe("ok");
  });
});

describe("bulk caption import", () => {
  it("updates captions and titles, syncs pending schedules, reports unknown ids", async () => {
    const a = await uploadVideo(h, "reel_001.mp4");
    const b = await uploadVideo(h, "reel_002.mp4");
    await h.call("POST", "/api/schedule/commit", { slots: [{ videoId: a.id, scheduledAtUtc: "2026-12-25T14:30:00Z", timezone: "Asia/Kolkata" }] });
    const ghost = "00000000-0000-4000-8000-000000000999";
    const res = await h.call("POST", "/api/videos/bulk-captions", {
      items: [
        { id: a.id, caption: "Sunset 🌅\n\n#travel #ಕನ್ನಡ" },
        { id: b.id, caption: "Second", title: "Beach day" },
        { id: ghost, caption: "nope" },
      ],
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ updated: 2, schedulesUpdated: 1, missing: [ghost] });
    const va = await json(await h.call("GET", `/api/videos/${a.id}`));
    expect(va.caption).toBe("Sunset 🌅\n\n#travel #ಕನ್ನಡ");
    const vb = await json(await h.call("GET", `/api/videos/${b.id}`));
    expect(vb).toMatchObject({ caption: "Second", title: "Beach day" });
    const posts = await json(await h.call("GET", "/api/posts?status=ALL"));
    expect(posts.items[0].caption).toBe("Sunset 🌅\n\n#travel #ಕನ್ನಡ");
  });

  it("rejects over-long captions and duplicate rows", async () => {
    const a = await uploadVideo(h, "reel_001.mp4");
    const long = await h.call("POST", "/api/videos/bulk-captions", { items: [{ id: a.id, caption: "x".repeat(2201) }] });
    expect(long.status).toBe(400);
    const dup = await h.call("POST", "/api/videos/bulk-captions", { items: [{ id: a.id, caption: "1" }, { id: a.id, caption: "2" }] });
    expect(dup.status).toBe(400);
  });
});
