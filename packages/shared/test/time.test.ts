import { describe, expect, it } from "vitest";
import {
  addDaysToLocalDate,
  isValidLocalDate,
  tzOffsetMinutes,
  utcToLocalParts,
  weekdayOfLocalDate,
  zonedToUtc,
} from "../src/time";

describe("zonedToUtc", () => {
  it("converts Asia/Kolkata (UTC+5:30, no DST)", () => {
    const r = zonedToUtc("2026-12-20", "20:00", "Asia/Kolkata");
    expect(r.utc.toISOString()).toBe("2026-12-20T14:30:00.000Z");
    expect(r.shiftedForDstGap).toBe(false);
  });

  it("handles a time that crosses the UTC date boundary", () => {
    expect(zonedToUtc("2026-12-20", "03:00", "Asia/Kolkata").utc.toISOString()).toBe(
      "2026-12-19T21:30:00.000Z",
    );
  });

  it("uses EDT vs EST correctly in America/New_York", () => {
    expect(zonedToUtc("2026-07-01", "20:00", "America/New_York").utc.toISOString()).toBe(
      "2026-07-02T00:00:00.000Z",
    );
    expect(zonedToUtc("2026-12-01", "20:00", "America/New_York").utc.toISOString()).toBe(
      "2026-12-02T01:00:00.000Z",
    );
  });

  it("shifts a nonexistent spring-forward time forward (New York, 2026-03-08 02:30)", () => {
    const r = zonedToUtc("2026-03-08", "02:30", "America/New_York");
    expect(r.shiftedForDstGap).toBe(true);
    expect(utcToLocalParts(r.utc, "America/New_York")).toEqual({ localDate: "2026-03-08", localTime: "03:30" });
  });

  it("picks the first occurrence of an ambiguous fall-back time (New York, 2026-11-01 01:30)", () => {
    const r = zonedToUtc("2026-11-01", "01:30", "America/New_York");
    expect(r.ambiguousDstOverlap).toBe(true);
    expect(r.utc.toISOString()).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT
  });

  it("handles Europe/London across BST", () => {
    expect(zonedToUtc("2026-06-15", "09:00", "Europe/London").utc.toISOString()).toBe("2026-06-15T08:00:00.000Z");
    expect(zonedToUtc("2026-01-15", "09:00", "Europe/London").utc.toISOString()).toBe("2026-01-15T09:00:00.000Z");
  });

  it("handles southern-hemisphere DST (Pacific/Auckland)", () => {
    expect(zonedToUtc("2026-01-10", "12:00", "Pacific/Auckland").utc.toISOString()).toBe("2026-01-09T23:00:00.000Z");
    expect(zonedToUtc("2026-07-10", "12:00", "Pacific/Auckland").utc.toISOString()).toBe("2026-07-10T00:00:00.000Z");
  });

  it("rejects invalid input", () => {
    expect(() => zonedToUtc("2026-02-30", "10:00", "UTC")).toThrow();
    expect(() => zonedToUtc("2026-02-10", "24:00", "UTC")).toThrow();
  });
});

describe("date helpers", () => {
  it("offset for Kolkata is +330", () => {
    expect(tzOffsetMinutes("Asia/Kolkata", Date.UTC(2026, 0, 1))).toBe(330);
  });
  it("adds days across month and leap boundaries", () => {
    expect(addDaysToLocalDate("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysToLocalDate("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("computes weekday", () => {
    expect(weekdayOfLocalDate("2026-12-20")).toBe(0); // Sunday
  });
  it("validates dates", () => {
    expect(isValidLocalDate("2028-02-29")).toBe(true);
    expect(isValidLocalDate("2026-02-29")).toBe(false);
  });
});
