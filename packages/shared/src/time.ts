/**
 * Dependency-free, DST-aware timezone helpers built on Intl.
 * Local dates are "YYYY-MM-DD" strings and local times are "HH:mm" strings.
 */

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    partsFormatter(tz);
    return true;
  } catch {
    return false;
  }
}

export function isValidLocalDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidLocalTime(s: string): boolean {
  return TIME_RE.test(s);
}

export interface WallClock {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

/** Wall-clock reading of `instant` in `timeZone`. */
export function wallClockAt(instant: Date | number, timeZone: string): WallClock {
  const parts = partsFormatter(timeZone).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** Offset of `timeZone` from UTC at `instant`, in minutes (e.g. +330 for Asia/Kolkata). */
export function tzOffsetMinutes(timeZone: string, instant: number): number {
  const w = wallClockAt(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return Math.round((asUtc - Math.floor(instant / 60000) * 60000) / 60000);
}

export interface ZonedConversion {
  /** The UTC instant. */
  utc: Date;
  /** Set when the requested wall time does not exist (DST spring-forward gap) and was moved later. */
  shiftedForDstGap: boolean;
  /** Set when the wall time occurs twice (DST fall-back overlap); the earlier instant is used. */
  ambiguousDstOverlap: boolean;
}

/**
 * Convert a local wall time in `timeZone` to a UTC instant.
 * - DST gap (e.g. 02:30 on spring-forward day): moved forward by the gap length (→ 03:30).
 * - DST overlap (e.g. 01:30 on fall-back day): the first occurrence is used.
 */
export function zonedToUtc(localDate: string, localTime: string, timeZone: string): ZonedConversion {
  if (!isValidLocalDate(localDate)) throw new RangeError(`Invalid date: ${localDate}`);
  if (!isValidLocalTime(localTime)) throw new RangeError(`Invalid time: ${localTime}`);
  const [y, mo, d] = localDate.split("-").map(Number) as [number, number, number];
  const [h, mi] = localTime.split(":").map(Number) as [number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi);

  // The real offset is one of the offsets in effect within ±1 day of the naive guess.
  const offsets = new Set<number>([
    tzOffsetMinutes(timeZone, naive - 86_400_000),
    tzOffsetMinutes(timeZone, naive),
    tzOffsetMinutes(timeZone, naive + 86_400_000),
  ]);
  const candidates = [...offsets].map((o) => naive - o * 60_000).sort((a, b) => a - b);
  const matches = candidates.filter((c) => {
    const w = wallClockAt(c, timeZone);
    return w.year === y && w.month === mo && w.day === d && w.hour === h && w.minute === mi;
  });

  if (matches.length > 0) {
    const unique = [...new Set(matches)];
    return { utc: new Date(unique[0]!), shiftedForDstGap: false, ambiguousDstOverlap: unique.length > 1 };
  }
  // Gap: using the pre-transition offset lands after the gap, shifted by its length.
  return { utc: new Date(candidates[candidates.length - 1]!), shiftedForDstGap: true, ambiguousDstOverlap: false };
}

/** "YYYY-MM-DD" and "HH:mm" of `instant` in `timeZone`. */
export function utcToLocalParts(instant: Date | string | number, timeZone: string): { localDate: string; localTime: string } {
  const w = wallClockAt(new Date(instant).getTime(), timeZone);
  return {
    localDate: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
    localTime: `${pad(w.hour)}:${pad(w.minute)}`,
  };
}

export function addDaysToLocalDate(localDate: string, days: number): string {
  const [y, mo, d] = localDate.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** 0 = Sunday … 6 = Saturday, for a calendar date (timezone independent). */
export function weekdayOfLocalDate(localDate: string): number {
  const [y, mo, d] = localDate.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  return utcToLocalParts(now, timeZone).localDate;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
