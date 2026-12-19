import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, json, uploadVideo, type Harness } from "./helpers";
import { saveConnectedAccount } from "../src/instagram/accounts";
import { ENABLED_KEY } from "../src/publishing/gate";
import { runTick } from "../src/publishing/scheduler";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await h.login();
});
afterEach(async () => {
  await h.close();
});

async function connect() {
  const [u] = await h.deps.db.query<{ id: string }>(`SELECT id FROM users LIMIT 1`);
  await saveConnectedAccount(h.deps, u!.id, h.ig.profile, { accessToken: "tok", expiresIn: 60 * 86400 });
}

describe("dashboard", () => {
  it("summarizes counts, next Reel and activity", async () => {
    const vs = [await uploadVideo(h, "a.mp4"), await uploadVideo(h, "b.mp4"), await uploadVideo(h, "c.mp4")];
    await h.call("POST", "/api/schedule/commit", {
      activate: true,
      slots: [
        { videoId: vs[0].id, scheduledAtUtc: "2026-12-20T14:30:00Z", timezone: "Asia/Kolkata" },
        { videoId: vs[1].id, scheduledAtUtc: "2026-12-21T14:30:00Z", timezone: "Asia/Kolkata" },
      ],
    });
    const d = await json(await h.call("GET", "/api/dashboard"));
    expect(d.counts).toMatchObject({ totalVideos: 3, unscheduled: 1, scheduled: 2, published: 0, failed: 0 });
    expect(d.nextPost).toMatchObject({ videoTitle: "a", scheduledAtUtc: "2026-12-20T14:30:00.000Z" });
    expect(d.recentActivity.length).toBeGreaterThan(0);
    expect(d.instagram.status).toBe("NOT_CONNECTED");
    expect(d.publishingEnabled).toBe(false);
    expect(d.storage.level).toBe("ok");
  });
});

describe("settings", () => {
  it("never exposes secrets", async () => {
    const s = await json(await h.call("GET", "/api/settings"));
    const text = JSON.stringify(s);
    for (const secret of ["r2-secret-value", "ig-secret-value", h.deps.env.TOKEN_ENCRYPTION_KEY, "pbkdf2"]) expect(text).not.toContain(secret);
    expect(s.integrations).toMatchObject({ r2: true, instagramApp: true, encryptionKey: true });
  });

  it("validates and saves defaults", async () => {
    const ok = await json(await h.call("PATCH", "/api/settings", { defaultTimezone: "Europe/London", defaultPostTime: "19:30" }));
    expect(ok).toMatchObject({ defaultTimezone: "Europe/London", defaultPostTime: "19:30" });
    expect((await h.call("PATCH", "/api/settings", { defaultTimezone: "Nowhere/City" })).status).toBe(400);
  });

  it("requires Instagram before activating automation, then updates the gate", async () => {
    const res = await h.call("POST", "/api/settings/publishing", { enabled: true });
    expect(res.status).toBe(409);
    expect((await json(res)).error.message).toMatch(/Connect your Instagram/);
    await connect();
    expect((await json(await h.call("POST", "/api/settings/publishing", { enabled: true }))).publishingEnabled).toBe(true);
    expect(await h.deps.kv.get(ENABLED_KEY)).toBe("1");
    await h.call("POST", "/api/settings/publishing", { enabled: false });
    expect(await h.deps.kv.get(ENABLED_KEY)).toBe("0");
  });

  it("reports scheduler health and stalls", async () => {
    let health = await json(await h.call("GET", "/api/settings/health"));
    expect(health).toMatchObject({ lastTickAt: null, stalled: false });
    await connect();
    await h.call("POST", "/api/settings/publishing", { enabled: true });
    await runTick(h.deps, { force: true });
    health = await json(await h.call("GET", "/api/settings/health"));
    expect(health.lastOutcome).toBe("OK");
    expect(health.stalled).toBe(false);
    h.clock.now = new Date(h.clock.now.getTime() + 2 * 3600_000);
    expect((await json(await h.call("GET", "/api/settings/health"))).stalled).toBe(true);
  });

  it("tests a video URL", async () => {
    const v = await uploadVideo(h);
    expect((await json(await h.call("POST", "/api/settings/test/video-url", { videoId: v.id }))).ok).toBe(true);
  });

  it("tests the database", async () => {
    expect((await json(await h.call("POST", "/api/settings/test/database"))).ok).toBe(true);
  });
});

describe("notifications", () => {
  it("lists and marks read", async () => {
    await h.deps.db.query(`INSERT INTO notifications (type, title) VALUES ('PUBLISHED', 'one'), ('FAILED', 'two')`);
    let n = await json(await h.call("GET", "/api/notifications"));
    expect(n.unread).toBe(2);
    await h.call("POST", `/api/notifications/${n.items[0].id}/read`);
    expect((await json(await h.call("GET", "/api/notifications"))).unread).toBe(1);
    await h.call("POST", "/api/notifications/read-all");
    n = await json(await h.call("GET", "/api/notifications"));
    expect(n.unread).toBe(0);
  });
});

describe("publish now (manual test publication)", () => {
  it("requires typing PUBLISH and runs through the normal pipeline", async () => {
    await connect();
    await h.call("POST", "/api/settings/publishing", { enabled: true });
    const v = await uploadVideo(h);
    const { postIds } = await json(
      await h.call("POST", "/api/schedule/commit", { slots: [{ videoId: v.id, scheduledAtUtc: "2026-12-25T14:30:00Z", timezone: "Asia/Kolkata" }] }),
    );
    expect((await h.call("POST", `/api/posts/${postIds[0]}/publish-now`, {})).status).toBe(400);
    const r = await json(await h.call("POST", `/api/posts/${postIds[0]}/publish-now`, { confirm: "PUBLISH" }));
    expect(r.tick.claimed).toBe(1);
    expect(r.post.publishStage).toBe("CONTAINER_CREATED");
  });
});
