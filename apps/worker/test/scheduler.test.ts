import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, json, uploadVideo, type Harness } from "./helpers";
import { saveConnectedAccount } from "../src/instagram/accounts";
import { acquireInflight, claimDue, runTick } from "../src/publishing/scheduler";
import { ENABLED_KEY, NEXT_WAKE_KEY, shouldWake } from "../src/publishing/gate";
import { GraphError, GraphNetworkError } from "../src/instagram/errors";
import { updateSettings } from "../src/repos/settings";
import { memoryKv } from "../src/lib/kv";

let h: Harness;
const MIN = 60_000;

beforeEach(async () => {
  h = await createHarness();
  await h.login();
});
afterEach(async () => {
  await h.close();
});

async function setup({ connect = true, enabled = true } = {}) {
  const [u] = await h.deps.db.query<{ id: string }>(`SELECT id FROM users LIMIT 1`);
  if (connect) await saveConnectedAccount(h.deps, u!.id, h.ig.profile, { accessToken: "long-token", expiresIn: 60 * 86400 });
  await updateSettings(h.deps.db, { publishingEnabled: enabled });
}

/** Create a SCHEDULED post due `offsetMin` minutes from the harness clock. */
async function scheduledPost(offsetMin = 2, name = "reel.mp4", caption = "Hello #reels") {
  const v = await uploadVideo(h, name);
  await h.call("PATCH", `/api/videos/${v.id}`, { caption });
  const at = new Date(h.clock.now.getTime() + offsetMin * MIN).toISOString();
  const res = await json(await h.call("POST", "/api/schedule/commit", { activate: true, slots: [{ videoId: v.id, scheduledAtUtc: at, timezone: "Asia/Kolkata" }] }));
  return res.postIds[0] as string;
}

async function post(id: string) {
  const [p] = await h.deps.db.query<any>(`SELECT * FROM scheduled_posts WHERE id = $1`, [id]);
  return p;
}

const advance = (minutes: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + minutes * MIN);
};
const tick = () => runTick(h.deps, { force: true });

describe("due-job detection", () => {
  it("finds due posts and ignores future ones", async () => {
    await setup();
    const due = await scheduledPost(2);
    const future = await scheduledPost(60, "b.mp4");
    advance(3);
    const r = await tick();
    expect(r.claimed).toBe(1);
    expect((await post(due)).status).toBe("PROCESSING");
    expect((await post(future)).status).toBe("SCHEDULED");
  });

  it("ignores paused posts", async () => {
    await setup();
    const id = await scheduledPost(2);
    await h.call("POST", `/api/posts/${id}/pause`);
    advance(5);
    expect((await tick()).claimed).toBe(0);
    expect((await post(id)).status).toBe("PAUSED");
  });

  it("does nothing while publishing is globally paused", async () => {
    await setup({ enabled: false });
    const id = await scheduledPost(2);
    advance(5);
    expect((await tick()).outcome).toBe("SKIPPED_PAUSED");
    expect((await post(id)).status).toBe("SCHEDULED");
    expect(await h.deps.kv.get(ENABLED_KEY)).toBe("0");
  });

  it("ignores drafts and published posts", async () => {
    await setup();
    const v = await uploadVideo(h, "d.mp4");
    await h.call("POST", "/api/schedule/commit", { activate: false, slots: [{ videoId: v.id, scheduledAtUtc: new Date(h.clock.now.getTime() + 2 * MIN).toISOString(), timezone: "UTC" }] });
    advance(5);
    expect((await tick()).claimed).toBe(0);
  });
});

describe("full publishing flow", () => {
  it("publishes across ticks: container → processing → publish → permalink", async () => {
    await setup();
    h.ig.processingPolls = 2;
    const id = await scheduledPost(1);
    advance(2);

    await tick(); // claim + create container
    let p = await post(id);
    expect(p).toMatchObject({ status: "PROCESSING", publish_stage: "CONTAINER_CREATED", attempts: 1 });
    expect(h.ig.calls.find((c) => c.method === "createReelContainer")!.args[2]).toMatchObject({
      videoUrl: expect.stringMatching(/^https:\/\/media\.example\.com\/instagram-reels\//),
      caption: "Hello #reels",
      shareToFeed: true,
    });

    advance(1);
    await tick(); // IN_PROGRESS
    expect((await post(id)).publish_stage).toBe("CONTAINER_CREATED");
    advance(1);
    await tick(); // IN_PROGRESS
    advance(1);
    const r = await tick(); // FINISHED → publish
    expect(r.published).toBe(1);
    p = await post(id);
    expect(p.status).toBe("PUBLISHED");
    expect(p.instagram_media_id).toMatch(/^media-/);
    expect(p.instagram_permalink).toMatch(/^https:\/\/www\.instagram\.com\/reel\//);
    expect(h.ig.count("publishContainer")).toBe(1);

    const notes = await h.deps.db.query<any>(`SELECT type FROM notifications`);
    expect(notes.map((n) => n.type)).toContain("PUBLISHED");
    const detail = await json(await h.call("GET", `/api/posts/${id}`));
    expect(detail.logs.map((l: any) => l.eventType)).toEqual(expect.arrayContaining(["CREATED", "CONTAINER_CREATED", "STATUS_POLLED", "PUBLISH_REQUESTED", "PUBLISHED"]));
    const runs = await h.deps.db.query<any>(`SELECT outcome FROM scheduler_runs`);
    expect(runs.every((r) => r.outcome === "OK")).toBe(true);
  });

  it("checks the video URL before creating a container", async () => {
    await setup();
    const id = await scheduledPost(1);
    const p = await post(id);
    const [v] = await h.deps.db.query<any>(`SELECT r2_object_key FROM videos WHERE id = $1`, [p.video_id]);
    h.storage.urlStatus.set(v.r2_object_key, 403);
    advance(2);
    await tick();
    expect(await post(id)).toMatchObject({ status: "FAILED", failure_kind: "PERMANENT" });
    expect((await post(id)).error_message).toMatch(/returned HTTP 403/);
    expect(h.ig.count("createReelContainer")).toBe(0);
  });

  it("waits when the daily publishing quota is used up", async () => {
    await setup();
    h.ig.processingPolls = 0;
    h.ig.on("getPublishingLimit", { quotaUsage: 100, quotaTotal: 100 });
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    advance(1);
    await tick();
    const p = await post(id);
    expect(p.status).toBe("PROCESSING");
    expect(h.ig.count("publishContainer")).toBe(0);
    expect(new Date(p.next_check_at).getTime()).toBe(h.clock.now.getTime() + 30 * MIN);
  });

  it("deletes the R2 object after publishing when enabled", async () => {
    await setup();
    await updateSettings(h.deps.db, { deleteAfterPublish: true });
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    advance(1);
    await tick();
    expect((await post(id)).status).toBe("PUBLISHED");
    expect(h.storage.deleted.some((k) => k.endsWith(".mp4"))).toBe(true);
  });
});

describe("duplicate prevention & concurrency", () => {
  it("two overlapping ticks never claim the same post", async () => {
    await setup();
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await scheduledPost(1, `r${i}.mp4`));
    advance(2);
    const [a, b] = await Promise.all([
      h.deps.db.tx((q) => claimDue(q, h.deps.now(), 3)),
      h.deps.db.tx((q) => claimDue(q, h.deps.now(), 3)),
    ]);
    const all = [...a, ...b].map((j) => j.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([...ids].sort());
  });

  it("parallel full ticks create exactly one container per post", async () => {
    await setup();
    const id = await scheduledPost(1);
    advance(2);
    await Promise.all([tick(), tick(), tick()]);
    expect(h.ig.count("createReelContainer")).toBe(1);
    expect((await post(id)).attempts).toBe(1);
  });

  it("an in-flight job owned by a live lock is not picked up again", async () => {
    await setup();
    await scheduledPost(1);
    advance(2);
    const claimed = await h.deps.db.tx((q) => claimDue(q, h.deps.now(), 1));
    expect(claimed).toHaveLength(1);
    expect(await h.deps.db.tx((q) => acquireInflight(q, h.deps.now(), 5))).toHaveLength(0);
  });

  it("a stale attempt cannot overwrite a newer one", async () => {
    await setup();
    const id = await scheduledPost(1);
    advance(2);
    const [job] = await h.deps.db.tx((q) => claimDue(q, h.deps.now(), 1));
    await h.deps.db.query(`UPDATE scheduled_posts SET attempt_id = gen_random_uuid() WHERE id = $1`, [id]);
    const { transitionPost } = await import("../src/repos/posts");
    const r = await transitionPost(h.deps.db, { postId: id, from: "PROCESSING", to: "FAILED", attemptId: job!.attempt_id!, actor: "scheduler", message: "stale" });
    expect(r).toBeNull();
  });
});

describe("failure handling", () => {
  it("expired token: post stays scheduled, account invalid, notification, no further work", async () => {
    await setup();
    const a = await scheduledPost(1);
    const b = await scheduledPost(1, "b.mp4");
    h.ig.on("createReelContainer", new GraphError("Error validating access token", 190, 463, "OAuthException", false, 400));
    advance(2);
    await tick();
    expect((await post(a)).status).toBe("SCHEDULED");
    expect((await post(b)).status).toBe("SCHEDULED");
    expect(h.ig.count("createReelContainer")).toBe(1);
    expect((await json(await h.call("GET", "/api/instagram/status"))).status).toBe("INVALID");
    expect(await h.deps.db.query(`SELECT 1 FROM notifications WHERE type='AUTH_EXPIRED'`)).toHaveLength(1);
    advance(1);
    expect((await tick()).outcome).toBe("NO_ACCOUNT");
  });

  it("transient errors back off exponentially, then give up", async () => {
    await setup();
    const id = await scheduledPost(1);
    const netErr = () => new GraphNetworkError("connection reset");
    h.ig.on("createReelContainer", netErr(), netErr(), netErr(), netErr(), netErr());
    advance(2);
    await tick();
    let p = await post(id);
    expect(p.status).toBe("SCHEDULED");
    expect(new Date(p.next_check_at).getTime()).toBe(h.clock.now.getTime() + 2 * MIN);
    advance(1);
    expect((await tick()).claimed).toBe(0); // backoff respected
    for (let i = 0; i < 6; i++) {
      advance(40);
      await tick();
    }
    p = await post(id);
    expect(p).toMatchObject({ status: "FAILED", failure_kind: "TRANSIENT_EXHAUSTED" });
    expect(h.ig.count("createReelContainer")).toBe(5);
  });

  it("Instagram processing ERROR fails permanently with the reason", async () => {
    await setup();
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    const p = await post(id);
    h.ig.containers.get(p.ig_container_id)!.status = "ERROR";
    advance(1);
    await tick();
    expect(await post(id)).toMatchObject({ status: "FAILED", failure_kind: "PERMANENT" });
    expect((await post(id)).error_message).toMatch(/could not process/);
    expect(await h.deps.db.query(`SELECT 1 FROM notifications WHERE type='FAILED'`)).toHaveLength(1);
  });

  it("gives up when processing takes longer than an hour", async () => {
    await setup();
    h.ig.processingPolls = 10_000;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    for (let i = 0; i < 20; i++) {
      advance(5);
      await tick();
    }
    expect(await post(id)).toMatchObject({ status: "FAILED", failure_kind: "PERMANENT" });
    expect((await post(id)).error_message).toMatch(/60 minutes/);
  });

  it("rate limits postpone without consuming retries", async () => {
    await setup();
    const id = await scheduledPost(1);
    h.ig.on("createReelContainer", new GraphError("Application request limit reached", 4, null, "OAuthException", true, 400));
    advance(2);
    await tick();
    const p = await post(id);
    expect(p.status).toBe("SCHEDULED");
    expect(p.transient_failures).toBe(0);
    expect(new Date(p.next_check_at).getTime()).toBe(h.clock.now.getTime() + 15 * MIN);
  });
});

describe("recovery and ambiguous outcomes", () => {
  it("recovers a job interrupted after CLAIMED (crash before container)", async () => {
    await setup();
    const id = await scheduledPost(1);
    advance(2);
    await h.deps.db.tx((q) => claimDue(q, h.deps.now(), 1)); // worker died right after claiming
    advance(1);
    expect(h.ig.count("createReelContainer")).toBe(0);
    advance(3); // lock expired
    await tick();
    expect((await post(id)).publish_stage).toBe("CONTAINER_CREATED");
  });

  it("recovers a job interrupted after the container was created", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    // Simulate a crash holding the lock.
    await h.deps.db.query(`UPDATE scheduled_posts SET lock_expires_at = $2 WHERE id = $1`, [id, new Date(h.clock.now.getTime() + 3 * MIN).toISOString()]);
    advance(1);
    await tick();
    expect((await post(id)).status).toBe("PROCESSING");
    advance(3);
    await tick();
    expect((await post(id)).status).toBe("PUBLISHED");
    expect(h.ig.count("createReelContainer")).toBe(1);
  });

  it("publish timed out but Instagram published it → recorded once, never re-published", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    const p = await post(id);
    h.ig.on("publishContainer", () => {
      h.ig.forcePublished(p.ig_container_id);
      throw new GraphNetworkError("request timed out");
    });
    advance(1);
    await tick();
    const done = await post(id);
    expect(done.status).toBe("PUBLISHED");
    expect(done.instagram_media_id).toMatch(/^media-/);
    expect(h.ig.count("publishContainer")).toBe(1);
  });

  it("crash after PUBLISH_REQUESTED with the publish actually done → reconciled as published", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    const p = await post(id);
    // Worker persisted PUBLISH_REQUESTED, Instagram published, then the worker died.
    await h.deps.db.query(`UPDATE scheduled_posts SET publish_stage='PUBLISH_REQUESTED', lock_expires_at=$2 WHERE id=$1`, [id, h.clock.now.toISOString()]);
    h.ig.forcePublished(p.ig_container_id);
    advance(1);
    await tick();
    expect((await post(id)).status).toBe("PUBLISHED");
    expect(h.ig.count("publishContainer")).toBe(0);
  });

  it("publish failed and container still FINISHED → safely published with the same container", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    h.ig.on("publishContainer", new GraphError("Service unavailable", 2, null, "OAuthException", true, 503));
    advance(1);
    await tick();
    expect((await post(id))).toMatchObject({ status: "PROCESSING", publish_stage: "CONTAINER_CREATED" });
    advance(5);
    await tick();
    expect((await post(id)).status).toBe("PUBLISHED");
    expect(h.ig.count("publishContainer")).toBe(2);
    expect(h.ig.count("createReelContainer")).toBe(1);
  });

  it("outcome cannot be confirmed → FAILED/AMBIGUOUS and no automatic retry", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    const unreachable = () => new GraphNetworkError("unreachable");
    h.ig.on("publishContainer", unreachable());
    h.ig.on("getContainerStatus", ...Array.from({ length: 10 }, unreachable));
    advance(1);
    await tick(); // poll OK? no: first status call is scripted to fail → handled as transient
    for (let i = 0; i < 12; i++) {
      advance(40);
      await tick();
    }
    const p = await post(id);
    expect(p.status).toBe("FAILED");
    expect(h.ig.count("publishContainer")).toBeLessThanOrEqual(1);
    if (p.failure_kind === "AMBIGUOUS") {
      const retry = await h.call("POST", `/api/posts/${id}/retry`, {});
      expect((await json(retry)).error.code).toBe("CONFIRMATION_REQUIRED");
    }
    // Further ticks never touch a FAILED post.
    const calls = h.ig.calls.length;
    advance(60);
    await tick();
    expect(h.ig.calls.length).toBe(calls);
  });

  it("ambiguous publish with status lookups failing ends AMBIGUOUS", async () => {
    await setup();
    h.ig.processingPolls = 0;
    const id = await scheduledPost(1);
    advance(2);
    await tick();
    const p0 = await post(id);
    // Status lookup works for the pre-publish check, then fails during reconciliation.
    h.ig.on("getContainerStatus", { statusCode: "FINISHED", status: null }, ...Array.from({ length: 10 }, () => new GraphNetworkError("unreachable")));
    h.ig.on("publishContainer", new GraphNetworkError("timeout"));
    advance(1);
    await tick();
    for (let i = 0; i < 10; i++) {
      advance(40);
      await tick();
    }
    const p = await post(id);
    expect(p).toMatchObject({ status: "FAILED", failure_kind: "AMBIGUOUS" });
    expect(p.ig_container_id).toBe(p0.ig_container_id);
    expect(h.ig.count("publishContainer")).toBe(1);
  });
});

describe("KV gate (Neon free-tier protection)", () => {
  it("skips the database when nothing is due", async () => {
    const kv = memoryKv();
    await kv.put(ENABLED_KEY, "1");
    await kv.put(NEXT_WAKE_KEY, "2026-12-20T14:30:00.000Z");
    expect((await shouldWake(kv, new Date("2026-12-19T10:05:00Z"))).wake).toBe(false);
    expect((await shouldWake(kv, new Date("2026-12-20T14:29:30Z"))).wake).toBe(true);
    expect((await shouldWake(kv, new Date("2026-12-19T11:00:00Z"))).wake).toBe(true); // hourly
    await kv.put(NEXT_WAKE_KEY, "none");
    expect((await shouldWake(kv, new Date("2026-12-19T10:05:00Z"))).wake).toBe(false);
    await kv.put(ENABLED_KEY, "0");
    expect((await shouldWake(kv, new Date("2026-12-19T10:05:00Z"))).reason).toBe("publishing paused");
  });

  it("wakes when state is unknown", async () => {
    expect((await shouldWake(memoryKv(), new Date("2026-12-19T10:05:00Z"))).wake).toBe(true);
  });

  it("an unforced tick is gated until work is due", async () => {
    await setup();
    await scheduledPost(30);
    await h.deps.kv.put(ENABLED_KEY, "1");
    h.clock.now = new Date("2026-12-19T10:05:00Z");
    expect((await runTick(h.deps)).outcome).toBe("GATED");
    h.clock.now = new Date("2026-12-19T10:31:00Z");
    expect((await runTick(h.deps)).claimed).toBe(1);
  });
});
