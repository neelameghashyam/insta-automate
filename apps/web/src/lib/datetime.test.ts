import { describe, expect, it } from "vitest";
import { allTimeZones, humanizeTimes } from "./datetime";

describe("time zone list", () => {
  it("uses current names and always contains the selected zone", () => {
    const zones = allTimeZones();
    expect(zones).toContain("Asia/Kolkata");
    expect(zones).not.toContain("Asia/Calcutta");
    expect(zones[0]).toBe("UTC");
    expect(allTimeZones("Mars/Olympus")[0]).toBe("Mars/Olympus");
  });
});

describe("humanizeTimes", () => {
  it("turns raw instants in log messages into readable local times", () => {
    const out = humanizeTimes("Scheduled for 2027-03-28T21:30:00.000Z (Asia/Kolkata).", "UTC");
    expect(out).toBe("Scheduled for Mon, 29 Mar 2027 · 3:00 AM GMT+5:30.");
    expect(humanizeTimes("Moved to 2026-12-21T14:30:00Z.", "Asia/Kolkata")).toContain("8:00 PM");
    expect(humanizeTimes("No time here.", "UTC")).toBe("No time here.");
  });
});
