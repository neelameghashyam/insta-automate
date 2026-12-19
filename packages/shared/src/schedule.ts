import {
  addDaysToLocalDate,
  isValidTimeZone,
  utcToLocalParts,
  weekdayOfLocalDate,
  zonedToUtc,
} from "./time";

export type SlotWarning = "DST_GAP_SHIFTED" | "DST_AMBIGUOUS" | "IN_PAST" | "CONFLICT";

export interface GeneratedSlot {
  videoId: string;
  localDate: string;
  localTime: string;
  timezone: string;
  scheduledAtUtc: string; // ISO
  warnings: SlotWarning[];
}

export interface GenerateOptions {
  /** Current time; slots at or before now + minLeadMinutes are skipped (daily/weekly) or flagged (custom). */
  now?: Date;
  minLeadMinutes?: number;
  /** UTC ISO instants already taken by other active posts; generated slots skip them. */
  occupied?: Iterable<string>;
}

export const MAX_SLOTS = 1000;
const MAX_DAYS_SCANNED = 3660;

export interface DailyRule {
  videoIds: string[];
  startDate: string;
  time: string;
  timezone: string;
  intervalDays: number;
}

export interface WeeklyRule {
  videoIds: string[];
  startDate: string;
  /** Keyed by weekday 0 (Sunday) … 6 (Saturday); each day may have zero or more "HH:mm" times. */
  weekdayTimes: Partial<Record<number, string[]>>;
  timezone: string;
}

export interface CustomSlotInput {
  videoId: string;
  localDate: string;
  localTime: string;
}

export interface CustomRule {
  slots: CustomSlotInput[];
  timezone: string;
}

function assertTz(tz: string) {
  if (!isValidTimeZone(tz)) throw new RangeError(`Unknown timezone: ${tz}`);
}

function assertVideoCount(n: number) {
  if (n > MAX_SLOTS) throw new RangeError(`At most ${MAX_SLOTS} Reels can be scheduled at once.`);
}

function makeContext(opts: GenerateOptions) {
  const now = opts.now ?? new Date();
  const earliest = now.getTime() + (opts.minLeadMinutes ?? 2) * 60_000;
  const occupied = new Set([...(opts.occupied ?? [])].map((s) => new Date(s).toISOString()));
  return { earliest, occupied };
}

function buildSlot(videoId: string, localDate: string, localTime: string, timezone: string): GeneratedSlot {
  const conv = zonedToUtc(localDate, localTime, timezone);
  const warnings: SlotWarning[] = [];
  if (conv.shiftedForDstGap) warnings.push("DST_GAP_SHIFTED");
  if (conv.ambiguousDstOverlap) warnings.push("DST_AMBIGUOUS");
  // Report the wall time that will actually be used (differs after a DST gap shift).
  const actual = utcToLocalParts(conv.utc, timezone);
  return {
    videoId,
    localDate: actual.localDate,
    localTime: actual.localTime,
    timezone,
    scheduledAtUtc: conv.utc.toISOString(),
    warnings,
  };
}

/** Mode 1 — one Reel every `intervalDays` days at a fixed local time. */
export function generateDaily(rule: DailyRule, opts: GenerateOptions = {}): GeneratedSlot[] {
  assertTz(rule.timezone);
  assertVideoCount(rule.videoIds.length);
  if (!Number.isInteger(rule.intervalDays) || rule.intervalDays < 1 || rule.intervalDays > 30) {
    throw new RangeError("Interval must be between 1 and 30 days.");
  }
  const { earliest, occupied } = makeContext(opts);
  const out: GeneratedSlot[] = [];
  let date = rule.startDate;
  let scanned = 0;
  for (const videoId of rule.videoIds) {
    for (;;) {
      if (++scanned > MAX_DAYS_SCANNED) throw new RangeError("Schedule extends too far into the future.");
      const slot = buildSlot(videoId, date, rule.time, rule.timezone);
      date = addDaysToLocalDate(date, rule.intervalDays);
      if (Date.parse(slot.scheduledAtUtc) < earliest) continue;
      if (occupied.has(slot.scheduledAtUtc)) continue;
      out.push(slot);
      break;
    }
  }
  return out;
}

/** Mode 3 — a weekly timetable: each weekday has its own posting time(s). */
export function generateWeekly(rule: WeeklyRule, opts: GenerateOptions = {}): GeneratedSlot[] {
  assertTz(rule.timezone);
  assertVideoCount(rule.videoIds.length);
  const hasAny = Object.values(rule.weekdayTimes).some((t) => t && t.length > 0);
  if (!hasAny) throw new RangeError("Choose a posting time for at least one weekday.");
  const { earliest, occupied } = makeContext(opts);
  const out: GeneratedSlot[] = [];
  const queue = [...rule.videoIds];
  let date = rule.startDate;
  for (let day = 0; queue.length > 0; day++) {
    if (day > MAX_DAYS_SCANNED) throw new RangeError("Schedule extends too far into the future.");
    const times = [...(rule.weekdayTimes[weekdayOfLocalDate(date)] ?? [])].sort();
    for (const time of times) {
      if (queue.length === 0) break;
      const slot = buildSlot(queue[0]!, date, time, rule.timezone);
      if (Date.parse(slot.scheduledAtUtc) < earliest || occupied.has(slot.scheduledAtUtc)) continue;
      occupied.add(slot.scheduledAtUtc);
      out.push(slot);
      queue.shift();
    }
    date = addDaysToLocalDate(date, 1);
  }
  return out;
}

/** Mode 2 — explicit date & time for every Reel. Problems are flagged, not skipped. */
export function generateCustom(rule: CustomRule, opts: GenerateOptions = {}): GeneratedSlot[] {
  assertTz(rule.timezone);
  assertVideoCount(rule.slots.length);
  const { earliest, occupied } = makeContext(opts);
  const seen = new Set<string>();
  return rule.slots.map((s) => {
    const slot = buildSlot(s.videoId, s.localDate, s.localTime, rule.timezone);
    if (Date.parse(slot.scheduledAtUtc) < earliest) slot.warnings.push("IN_PAST");
    if (occupied.has(slot.scheduledAtUtc) || seen.has(slot.scheduledAtUtc)) slot.warnings.push("CONFLICT");
    seen.add(slot.scheduledAtUtc);
    return slot;
  });
}

/** Swap the times of two slots in a preview list (by index). Returns a new array. */
export function swapSlots(slots: GeneratedSlot[], a: number, b: number): GeneratedSlot[] {
  const next = slots.map((s) => ({ ...s, warnings: [...s.warnings] }));
  const sa = next[a];
  const sb = next[b];
  if (!sa || !sb) throw new RangeError("Slot index out of range.");
  [sa.videoId, sb.videoId] = [sb.videoId, sa.videoId];
  return next;
}

/** True if any slot has a blocking problem (in the past or conflicting). */
export function hasBlockingWarnings(slots: GeneratedSlot[]): boolean {
  return slots.some((s) => s.warnings.includes("IN_PAST") || s.warnings.includes("CONFLICT"));
}
