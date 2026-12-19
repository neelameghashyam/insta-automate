import type { SchedulePreviewSlotDto } from "@reels/shared";

export type PreviewSlot = SchedulePreviewSlotDto & { problem?: string };

/**
 * Move the Reel at `from` to position `to` while every time slot stays where it is,
 * i.e. reorder which video posts when. Returns a new array.
 */
export function reorderKeepingTimes(slots: PreviewSlot[], from: number, to: number): PreviewSlot[] {
  if (from === to) return slots;
  const videos = slots.map((s) => ({ videoId: s.videoId, videoTitle: s.videoTitle, thumbnailUrl: s.thumbnailUrl, problem: s.problem, unavailable: s.warnings.includes("UNAVAILABLE") }));
  const [moved] = videos.splice(from, 1);
  videos.splice(to, 0, moved!);
  return slots.map((s, i) => {
    const v = videos[i]!;
    const timeWarnings = s.warnings.filter((w) => w !== "UNAVAILABLE");
    return { ...s, videoId: v.videoId, videoTitle: v.videoTitle, thumbnailUrl: v.thumbnailUrl, problem: v.problem, warnings: v.unavailable ? [...timeWarnings, "UNAVAILABLE"] : timeWarnings };
  });
}

/** Swap the videos of two slots (times stay). */
export function swapVideos(slots: PreviewSlot[], a: number, b: number): PreviewSlot[] {
  if (a === b) return slots;
  const next = reorderKeepingTimes(slots, a, b);
  // reorder shifts everything between a and b; for a pure swap move b back into a's place
  return b > a ? reorderKeepingTimes(next, b - 1, a) : reorderKeepingTimes(next, b + 1, a);
}

export function blockingProblems(slots: PreviewSlot[]): string[] {
  const out: string[] = [];
  const past = slots.filter((s) => s.warnings.includes("IN_PAST")).length;
  const conflict = slots.filter((s) => s.warnings.includes("CONFLICT")).length;
  const unavailable = slots.filter((s) => s.warnings.includes("UNAVAILABLE"));
  if (past) out.push(`${past} time${past === 1 ? " is" : "s are"} in the past.`);
  if (conflict) out.push(`${conflict} slot${conflict === 1 ? " clashes" : "s clash"} with another Reel at the same time.`);
  if (unavailable.length) out.push(unavailable[0]!.problem ?? "Some Reels can't be scheduled.");
  return out;
}

export const WARNING_TEXT: Record<string, string> = {
  DST_GAP_SHIFTED: "Moved forward: that time doesn't exist on this day (clocks change).",
  DST_AMBIGUOUS: "This time happens twice on this day (clocks change); the first one is used.",
  IN_PAST: "This time has already passed.",
  CONFLICT: "Another Reel is scheduled at exactly this time.",
  UNAVAILABLE: "This Reel can't be scheduled.",
};

export const WEEKDAYS = [
  { day: 1, label: "Monday" },
  { day: 2, label: "Tuesday" },
  { day: 3, label: "Wednesday" },
  { day: 4, label: "Thursday" },
  { day: 5, label: "Friday" },
  { day: 6, label: "Saturday" },
  { day: 0, label: "Sunday" },
];
