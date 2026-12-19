import { describe, expect, it } from "vitest";
import { POST_STATUSES } from "../src/status";
import { assertTransition, canTransition, isTerminal, retryEligibility, TRANSITIONS } from "../src/stateMachine";
import { schedulePreviewSchema, videoPatchSchema } from "../src/schemas";
import { sanitizeDisplayFilename, titleFromFilename, videoSpecWarnings } from "../src/format";

describe("state machine", () => {
  it("covers every status", () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...POST_STATUSES].sort());
  });

  it("allows the happy path", () => {
    expect(canTransition("DRAFT", "SCHEDULED")).toBe(true);
    expect(canTransition("SCHEDULED", "PROCESSING")).toBe(true);
    expect(canTransition("PROCESSING", "PUBLISHED")).toBe(true);
  });

  it("never leaves PUBLISHED or CANCELLED", () => {
    for (const s of POST_STATUSES) {
      expect(canTransition("PUBLISHED", s)).toBe(false);
      expect(canTransition("CANCELLED", s)).toBe(false);
    }
    expect(isTerminal("PUBLISHED")).toBe(true);
  });

  it("forbids pausing or cancelling while publishing", () => {
    expect(() => assertTransition("PROCESSING", "PAUSED")).toThrow(/cannot become paused/);
    expect(canTransition("PROCESSING", "CANCELLED")).toBe(false);
  });

  it("paused posts cannot be claimed", () => {
    expect(canTransition("PAUSED", "PROCESSING")).toBe(false);
  });

  it("retry rules guard against duplicates", () => {
    expect(retryEligibility({ status: "PUBLISHED", failureKind: null }).allowed).toBe(false);
    expect(retryEligibility({ status: "FAILED", failureKind: "PERMANENT" })).toEqual({
      allowed: true,
      requiresConfirmation: false,
    });
    const amb = retryEligibility({ status: "FAILED", failureKind: "AMBIGUOUS" });
    expect(amb.allowed && amb.requiresConfirmation).toBe(true);
  });
});

describe("schemas", () => {
  it("validates schedule previews", () => {
    const ok = schedulePreviewSchema.safeParse({
      mode: "daily",
      videoIds: ["0b8e0b1e-8f5e-4a4c-9a77-5b7a3d3a5b11"],
      startDate: "2026-12-20",
      time: "20:00",
      timezone: "Asia/Kolkata",
    });
    expect(ok.success).toBe(true);
    if (ok.success && ok.data.mode === "daily") expect(ok.data.intervalDays).toBe(1);

    const bad = schedulePreviewSchema.safeParse({ mode: "daily", videoIds: [], startDate: "x", time: "25:00", timezone: "Mars/Base" });
    expect(bad.success).toBe(false);
  });

  it("limits caption length", () => {
    expect(videoPatchSchema.safeParse({ caption: "a".repeat(2201) }).success).toBe(false);
    expect(videoPatchSchema.safeParse({}).success).toBe(false);
  });
});

describe("format helpers", () => {
  it("sanitizes filenames for display", () => {
    expect(sanitizeDisplayFilename("C:\\evil\\..\\reel<1>.mp4")).toBe("reel1.mp4");
    expect(sanitizeDisplayFilename("../../etc/passwd")).toBe("passwd");
  });
  it("derives titles", () => {
    expect(titleFromFilename("reel_001-final.mp4")).toBe("reel 001 final");
  });
  it("warns about non-portrait or oversized videos", () => {
    expect(videoSpecWarnings({ size: 10, width: 1080, height: 1920, durationMs: 30000 })).toEqual([]);
    expect(videoSpecWarnings({ size: 200 * 1024 * 1024, width: 1920, height: 1080 })).toHaveLength(2);
  });
});
