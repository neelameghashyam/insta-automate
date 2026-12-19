import { describe, expect, it } from "vitest";
import { dropTarget, groupByLocalDate, monthGrid, shiftAnchor, startOfWeek, utcRange, weekDays } from "./calendarGrid";

describe("calendar grid", () => {
  it("builds Monday-first month grids of whole weeks", () => {
    const g = monthGrid("2026-12-19");
    expect(g[0]).toBe("2026-11-30");
    expect(g.at(-1)).toBe("2027-01-03");
    expect(g).toHaveLength(35);
    expect(monthGrid("2027-02-10")).toHaveLength(28); // Feb 2027 starts on Monday
  });

  it("computes weeks and navigation", () => {
    expect(startOfWeek("2026-12-20")).toBe("2026-12-14"); // Sunday → previous Monday
    expect(weekDays("2026-12-16")).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(shiftAnchor("month", "2026-12-19", 1)).toBe("2027-01-01");
    expect(shiftAnchor("month", "2026-01-31", -1)).toBe("2025-12-01");
    expect(shiftAnchor("week", "2026-12-19", -1)).toBe("2026-12-12");
  });

  it("converts the visible range to UTC in the calendar timezone", () => {
    expect(utcRange(["2026-12-21"], "Asia/Kolkata")).toEqual({ from: "2026-12-20T18:30:00.000Z", to: "2026-12-21T18:30:00.000Z" });
  });

  it("groups posts by their local day", () => {
    const g = groupByLocalDate([{ scheduledAtUtc: "2026-12-21T19:00:00Z" }, { scheduledAtUtc: "2026-12-21T10:00:00Z" }], "Asia/Kolkata");
    expect([...g.keys()]).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("drop keeps the post's own time and timezone", () => {
    const r = dropTarget({ scheduledAtUtc: "2026-12-21T14:30:00Z", timezone: "Asia/Kolkata" }, "2026-12-24", "Asia/Kolkata");
    expect(r).toMatchObject({ delta: 3, localDate: "2026-12-24", localTime: "20:00", timezone: "Asia/Kolkata", scheduledAtUtc: "2026-12-24T14:30:00.000Z" });
    // Calendar shown in London; post lives in New York.
    const ny = dropTarget({ scheduledAtUtc: "2027-03-13T14:00:00Z", timezone: "America/New_York" }, "2027-03-15", "Europe/London");
    expect(ny).toMatchObject({ delta: 2, localDate: "2027-03-15", localTime: "09:00" });
    expect(ny.scheduledAtUtc).toBe("2027-03-15T13:00:00.000Z"); // NY switched to DST in between
  });
});
