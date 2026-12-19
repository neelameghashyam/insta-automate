import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, json, uploadVideo, type Harness } from "./helpers";
import { NEXT_WAKE_KEY } from "../src/publishing/gate";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await h.login();
});
afterEach(async () => {
  await h.close();
});

async function videos(n: number) {
  const out = [];
  for (let i = 1; i <= n; i++) out.push(await uploadVideo(h, `reel_${String(i).padStart(3, "0")}.mp4`));
  return out;
}

async function scheduleDaily(ids: string[], activate = true, startDate = "2026-12-20") {
  const preview = await json(
    await h.call("POST", "/api/schedule/preview", { mode: "daily", videoIds: ids, startDate, time: "20:00", timezone: "Asia/Kolkata" }),
  );
  const res = await h.call("POST", "/api/schedule/commit", {
    activate,
    slots: preview.slots.map((s: any) => ({ videoId: s.videoId, scheduledAtUtc: s.scheduledAtUtc, timezone: s.timezone })),
  });
  return { preview, res, body: await json(res) };
}

describe("schedule preview & commit", () => {
  it("previews a daily schedule with titles and thumbnails without saving", async () => {
    const vs = await videos(3);
    const preview = await json(
      await h.call("POST", "/api/schedule/preview", { mode: "daily", videoIds: vs.map((v) => v.id), startDate: "2026-12-20", time: "20:00", timezone: "Asia/Kolkata" }),
    );
    expect(preview.slots).toHaveLength(3);
    expect(preview.slots[0]).toMatchObject({ localDate: "2026-12-20", localTime: "20:00", videoTitle: "reel 001", scheduledAtUtc: "2026-12-20T14:30:00.000Z" });
    const posts = await json(await h.call("GET", "/api/posts"));
    expect(posts.total).toBe(0);
  });

  it("supports weekly and custom modes", async () => {
    const vs = await videos(2);
    const weekly = await json(
      await h.call("POST", "/api/schedule/preview", { mode: "weekly", videoIds: vs.map((v) => v.id), startDate: "2026-12-21", timezone: "Asia/Kolkata", weekdayTimes: { "1": ["20:00"], "3": ["09:00"] } }),
    );
    expect(weekly.slots.map((s: any) => `${s.localDate} ${s.localTime}`)).toEqual(["2026-12-21 20:00", "2026-12-23 09:00"]);
    const custom = await json(
      await h.call("POST", "/api/schedule/preview", {
        mode: "custom",
        timezone: "Asia/Kolkata",
        slots: [
          { videoId: vs[0].id, localDate: "2026-12-20", localTime: "20:00" },
          { videoId: vs[1].id, localDate: "2026-12-21", localTime: "09:30" },
        ],
      }),
    );
    expect(custom.slots[1].localTime).toBe("09:30");
  });

  it("commits as scheduled, logs creation and updates the scheduler gate", async () => {
    const vs = await videos(3);
    const { res, body } = await scheduleDaily(vs.map((v) => v.id));
    expect(res.status).toBe(201);
    expect(body.created).toBe(3);
    const posts = await json(await h.call("GET", "/api/posts?status=SCHEDULED"));
    expect(posts.total).toBe(3);
    expect(await h.deps.kv.get(NEXT_WAKE_KEY)).toBe("2026-12-20T14:30:00.000Z");
    const detail = await json(await h.call("GET", `/api/posts/${body.postIds[0]}`));
    expect(detail.logs[0].eventType).toBe("CREATED");
  });

  it("prevents scheduling the same video twice", async () => {
    const [v] = await videos(1);
    await scheduleDaily([v.id]);
    const again = await scheduleDaily([v.id], true, "2027-01-10");
    expect(again.res.status).toBe(409);
    expect(again.body.error.message).toMatch(/already scheduled/);
    expect(again.preview.slots[0].warnings).toContain("UNAVAILABLE");
  });

  it("prevents duplicates even when two commits race", async () => {
    const [v] = await videos(1);
    const slot = { videoId: v.id, scheduledAtUtc: "2026-12-20T14:30:00.000Z", timezone: "Asia/Kolkata" };
    const [a, b] = await Promise.all([
      h.call("POST", "/api/schedule/commit", { activate: true, slots: [slot] }),
      h.call("POST", "/api/schedule/commit", { activate: true, slots: [{ ...slot, scheduledAtUtc: "2026-12-21T14:30:00.000Z" }] }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it("rejects past times", async () => {
    const [v] = await videos(1);
    const res = await h.call("POST", "/api/schedule/commit", { slots: [{ videoId: v.id, scheduledAtUtc: "2026-12-01T00:00:00Z", timezone: "UTC" }] });
    expect(res.status).toBe(400);
  });

  it("saves drafts and activates them", async () => {
    const vs = await videos(2);
    await scheduleDaily(vs.map((v) => v.id), false);
    expect((await json(await h.call("GET", "/api/posts?status=DRAFT"))).total).toBe(2);
    const act = await json(await h.call("POST", "/api/schedule/activate", {}));
    expect(act.activated).toBe(2);
    expect((await json(await h.call("GET", "/api/posts?status=SCHEDULED"))).total).toBe(2);
  });
});

describe("editing schedules", () => {
  it("reschedules a single post with timezone conversion", async () => {
    const [v] = await videos(1);
    const { body } = await scheduleDaily([v.id]);
    const res = await h.call("POST", `/api/posts/${body.postIds[0]}/reschedule`, { localDate: "2026-12-25", localTime: "09:30", timezone: "Asia/Kolkata" });
    expect(res.status).toBe(200);
    expect((await json(res)).scheduledAtUtc).toBe("2026-12-25T04:00:00.000Z");
  });

  it("rejects moving onto an occupied time", async () => {
    const vs = await videos(2);
    const { body } = await scheduleDaily(vs.map((v) => v.id));
    const res = await h.call("POST", `/api/posts/${body.postIds[1]}/reschedule`, { localDate: "2026-12-20", localTime: "20:00", timezone: "Asia/Kolkata" });
    expect(res.status).toBe(409);
  });

  it("swaps two posts", async () => {
    const vs = await videos(2);
    const { body } = await scheduleDaily(vs.map((v) => v.id));
    expect((await h.call("POST", "/api/posts/swap", { a: body.postIds[0], b: body.postIds[1] })).status).toBe(200);
    const a = await json(await h.call("GET", `/api/posts/${body.postIds[0]}`));
    expect(a.scheduledAtUtc).toBe("2026-12-21T14:30:00.000Z");
  });

  it("bulk shifts and bulk regenerates", async () => {
    const vs = await videos(3);
    const { body } = await scheduleDaily(vs.map((v) => v.id));
    const shift = await json(await h.call("POST", "/api/posts/bulk-reschedule", { mode: "shift", postIds: body.postIds, shiftDays: 2 }));
    expect(shift.moved).toBe(3);
    expect((await json(await h.call("GET", `/api/posts/${body.postIds[0]}`))).scheduledAtUtc).toBe("2026-12-22T14:30:00.000Z");
    await h.call("POST", "/api/posts/bulk-reschedule", { mode: "daily", postIds: body.postIds, startDate: "2027-01-01", time: "08:00", timezone: "Asia/Kolkata" });
    expect((await json(await h.call("GET", `/api/posts/${body.postIds[2]}`))).scheduledAtUtc).toBe("2027-01-03T02:30:00.000Z");
  });

  it("pauses, resumes and unschedules (keeping history)", async () => {
    const [v] = await videos(1);
    const { body } = await scheduleDaily([v.id]);
    const id = body.postIds[0];
    expect((await json(await h.call("POST", `/api/posts/${id}/pause`))).status).toBe("PAUSED");
    expect((await json(await h.call("POST", `/api/posts/${id}/resume`))).status).toBe("SCHEDULED");
    expect((await json(await h.call("POST", `/api/posts/${id}/unschedule`))).status).toBe("CANCELLED");
    // the video is schedulable again; the cancelled row stays for history
    expect((await json(await h.call("GET", "/api/videos?filter=unscheduled"))).total).toBe(1);
    expect((await json(await h.call("GET", "/api/posts?status=CANCELLED"))).total).toBe(1);
  });

  it("refuses to pause or edit a post that is publishing", async () => {
    const [v] = await videos(1);
    const { body } = await scheduleDaily([v.id]);
    await h.deps.db.query(`UPDATE scheduled_posts SET status='PROCESSING', publish_stage='CLAIMED', attempt_id=gen_random_uuid(), lock_expires_at=now() WHERE id=$1`, [body.postIds[0]]);
    const res = await h.call("POST", `/api/posts/${body.postIds[0]}/pause`);
    expect(res.status).toBe(409);
    expect((await json(res)).error.message).toMatch(/being published/);
    expect((await h.call("POST", `/api/posts/${body.postIds[0]}/reschedule`, { localDate: "2026-12-25", localTime: "09:30", timezone: "UTC" })).status).toBe(409);
  });

  it("propagates caption edits to pending posts", async () => {
    const [v] = await videos(1);
    const { body } = await scheduleDaily([v.id]);
    await h.call("PATCH", `/api/videos/${v.id}`, { caption: "New caption" });
    expect((await json(await h.call("GET", `/api/posts/${body.postIds[0]}`))).caption).toBe("New caption");
  });
});

describe("retry & recovery actions", () => {
  async function failedPost(kind: string) {
    const [v] = await videos(1);
    const { body } = await scheduleDaily([v.id]);
    await h.deps.db.query(`UPDATE scheduled_posts SET status='FAILED', failure_kind=$2, ig_container_id='c1', error_message='boom' WHERE id=$1`, [body.postIds[0], kind]);
    return body.postIds[0] as string;
  }

  it("retries permanent failures with a fresh container", async () => {
    const id = await failedPost("PERMANENT");
    const r = await json(await h.call("POST", `/api/posts/${id}/retry`, {}));
    expect(r.status).toBe("SCHEDULED");
    const [row] = await h.deps.db.query<any>(`SELECT ig_container_id FROM scheduled_posts WHERE id=$1`, [id]);
    expect(row.ig_container_id).toBeNull();
  });

  it("requires confirmation to retry an ambiguous attempt", async () => {
    const id = await failedPost("AMBIGUOUS");
    const res = await h.call("POST", `/api/posts/${id}/retry`, {});
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe("CONFIRMATION_REQUIRED");
    expect((await h.call("POST", `/api/posts/${id}/retry`, { confirmPossibleDuplicate: true })).status).toBe(200);
  });

  it("can mark an ambiguous attempt as published", async () => {
    const id = await failedPost("AMBIGUOUS");
    const r = await json(await h.call("POST", `/api/posts/${id}/mark-published`, { permalink: "https://www.instagram.com/reel/abc/" }));
    expect(r.status).toBe("PUBLISHED");
    expect(r.instagramPermalink).toBe("https://www.instagram.com/reel/abc/");
    expect((await h.call("POST", `/api/posts/${id}/retry`, {})).status).toBe(409);
  });

  it("filters history by status and date range", async () => {
    const vs = await videos(3);
    await scheduleDaily(vs.map((v) => v.id));
    const range = await json(await h.call("GET", "/api/posts?from=2026-12-21T00:00:00Z&to=2026-12-23T00:00:00Z"));
    expect(range.total).toBe(2);
    expect((await json(await h.call("GET", "/api/posts?status=PENDING"))).total).toBe(3);
  });
});
