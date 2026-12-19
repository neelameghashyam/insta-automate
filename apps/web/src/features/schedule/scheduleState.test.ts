import { describe, expect, it } from "vitest";
import { blockingProblems, reorderKeepingTimes, swapVideos, type PreviewSlot } from "./scheduleState";

const slot = (i: number, warnings: string[] = []): PreviewSlot => ({
  videoId: `v${i}`,
  videoTitle: `Reel ${i}`,
  thumbnailUrl: null,
  localDate: `2026-12-2${i}`,
  localTime: "20:00",
  timezone: "Asia/Kolkata",
  scheduledAtUtc: `2026-12-2${i}T14:30:00.000Z`,
  warnings,
});

describe("schedule review helpers", () => {
  it("reorders videos while times stay fixed", () => {
    const r = reorderKeepingTimes([slot(1), slot(2), slot(3)], 0, 2);
    expect(r.map((s) => s.videoId)).toEqual(["v2", "v3", "v1"]);
    expect(r.map((s) => s.localDate)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
  });

  it("swaps two videos", () => {
    const r = swapVideos([slot(1), slot(2), slot(3), slot(4)], 0, 3);
    expect(r.map((s) => s.videoId)).toEqual(["v4", "v2", "v3", "v1"]);
    expect(r[0]!.scheduledAtUtc).toBe("2026-12-21T14:30:00.000Z");
  });

  it("moves the unavailable flag with the video, time warnings stay with the slot", () => {
    const r = reorderKeepingTimes([slot(1, ["IN_PAST"]), { ...slot(2, ["UNAVAILABLE"]), problem: "already scheduled" }], 1, 0);
    expect(r[0]).toMatchObject({ videoId: "v2", warnings: ["IN_PAST", "UNAVAILABLE"], problem: "already scheduled" });
    expect(r[1]).toMatchObject({ videoId: "v1", warnings: [] });
  });

  it("summarizes blocking problems", () => {
    expect(blockingProblems([slot(1, ["IN_PAST"]), slot(2, ["CONFLICT"]), slot(3, ["DST_GAP_SHIFTED"])])).toEqual([
      "1 time is in the past.",
      "1 slot clashes with another Reel at the same time.",
    ]);
  });
});
