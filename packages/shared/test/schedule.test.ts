import { describe, expect, it } from "vitest";
import { generateCustom, generateDaily, generateWeekly, hasBlockingWarnings, swapSlots } from "../src/schedule";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `v${i + 1}`);
const now = new Date("2026-12-19T10:00:00Z");

describe("generateDaily", () => {
  it("assigns one Reel per day at a fixed local time (brief example)", () => {
    const slots = generateDaily(
      { videoIds: ids(4), startDate: "2026-12-20", time: "20:00", timezone: "Asia/Kolkata", intervalDays: 1 },
      { now },
    );
    expect(slots.map((s) => `${s.videoId} ${s.localDate} ${s.localTime}`)).toEqual([
      "v1 2026-12-20 20:00",
      "v2 2026-12-21 20:00",
      "v3 2026-12-22 20:00",
      "v4 2026-12-23 20:00",
    ]);
    expect(slots[0]!.scheduledAtUtc).toBe("2026-12-20T14:30:00.000Z");
  });

  it("schedules 100 Reels over 100 consecutive days", () => {
    const slots = generateDaily(
      { videoIds: ids(100), startDate: "2026-12-20", time: "20:00", timezone: "Asia/Kolkata", intervalDays: 1 },
      { now },
    );
    expect(slots).toHaveLength(100);
    expect(slots[99]!.localDate).toBe("2027-03-29");
    expect(new Set(slots.map((s) => s.scheduledAtUtc)).size).toBe(100);
  });

  it("skips today when the time has already passed", () => {
    // now = 15:30 IST on 19 Dec; 08:00 today is past.
    const slots = generateDaily(
      { videoIds: ids(1), startDate: "2026-12-19", time: "08:00", timezone: "Asia/Kolkata", intervalDays: 1 },
      { now },
    );
    expect(slots[0]!.localDate).toBe("2026-12-20");
  });

  it("respects the interval", () => {
    const slots = generateDaily(
      { videoIds: ids(3), startDate: "2026-12-20", time: "09:00", timezone: "UTC", intervalDays: 2 },
      { now },
    );
    expect(slots.map((s) => s.localDate)).toEqual(["2026-12-20", "2026-12-22", "2026-12-24"]);
  });

  it("skips occupied instants", () => {
    const slots = generateDaily(
      { videoIds: ids(2), startDate: "2026-12-20", time: "20:00", timezone: "Asia/Kolkata", intervalDays: 1 },
      { now, occupied: ["2026-12-20T14:30:00.000Z"] },
    );
    expect(slots.map((s) => s.localDate)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("keeps the same local time across a DST change", () => {
    const slots = generateDaily(
      { videoIds: ids(3), startDate: "2027-03-13", time: "20:00", timezone: "America/New_York", intervalDays: 1 },
      { now },
    );
    expect(slots.map((s) => s.localTime)).toEqual(["20:00", "20:00", "20:00"]);
    expect(slots[0]!.scheduledAtUtc).toBe("2027-03-14T01:00:00.000Z"); // EST
    expect(slots[1]!.scheduledAtUtc).toBe("2027-03-15T00:00:00.000Z"); // EDT
  });

  it("rejects bad intervals", () => {
    expect(() =>
      generateDaily({ videoIds: ids(1), startDate: "2026-12-20", time: "20:00", timezone: "UTC", intervalDays: 0 }),
    ).toThrow();
  });
});

describe("generateWeekly", () => {
  it("uses each weekday's own time (brief example)", () => {
    // 2026-12-21 is a Monday.
    const slots = generateWeekly(
      {
        videoIds: ids(7),
        startDate: "2026-12-21",
        timezone: "Asia/Kolkata",
        weekdayTimes: {
          1: ["20:00"],
          2: ["19:00"],
          3: ["09:00"],
          4: ["20:30"],
          5: ["19:30"],
          6: ["11:00"],
          0: ["18:00"],
        },
      },
      { now },
    );
    expect(slots.map((s) => s.localTime)).toEqual(["20:00", "19:00", "09:00", "20:30", "19:30", "11:00", "18:00"]);
    expect(slots[6]!.localDate).toBe("2026-12-27");
  });

  it("skips weekdays with no time and supports several times per day", () => {
    const slots = generateWeekly(
      { videoIds: ids(4), startDate: "2026-12-21", timezone: "UTC", weekdayTimes: { 1: ["18:00", "09:00"] } },
      { now },
    );
    expect(slots.map((s) => `${s.localDate} ${s.localTime}`)).toEqual([
      "2026-12-21 09:00",
      "2026-12-21 18:00",
      "2026-12-28 09:00",
      "2026-12-28 18:00",
    ]);
  });

  it("requires at least one time", () => {
    expect(() => generateWeekly({ videoIds: ids(1), startDate: "2026-12-21", timezone: "UTC", weekdayTimes: {} })).toThrow();
  });
});

describe("generateCustom", () => {
  it("keeps the given times and flags past and duplicate slots", () => {
    const slots = generateCustom(
      {
        timezone: "Asia/Kolkata",
        slots: [
          { videoId: "v1", localDate: "2026-12-20", localTime: "20:00" },
          { videoId: "v2", localDate: "2026-12-21", localTime: "09:30" },
          { videoId: "v3", localDate: "2026-12-01", localTime: "09:30" },
          { videoId: "v4", localDate: "2026-12-21", localTime: "09:30" },
        ],
      },
      { now },
    );
    expect(slots[0]!.warnings).toEqual([]);
    expect(slots[2]!.warnings).toContain("IN_PAST");
    expect(slots[3]!.warnings).toContain("CONFLICT");
    expect(hasBlockingWarnings(slots)).toBe(true);
  });
});

describe("swapSlots", () => {
  it("swaps videos between two times without mutating the input", () => {
    const slots = generateDaily(
      { videoIds: ids(2), startDate: "2026-12-20", time: "20:00", timezone: "UTC", intervalDays: 1 },
      { now },
    );
    const swapped = swapSlots(slots, 0, 1);
    expect(swapped.map((s) => s.videoId)).toEqual(["v2", "v1"]);
    expect(swapped[0]!.localDate).toBe("2026-12-20");
    expect(slots[0]!.videoId).toBe("v1");
  });
});
