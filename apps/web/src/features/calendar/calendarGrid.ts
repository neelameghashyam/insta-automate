import { addDaysToLocalDate, utcToLocalParts, weekdayOfLocalDate, zonedToUtc } from "@reels/shared";

export type CalendarView = "month" | "week" | "day";

/** Whole days from a to b (both "YYYY-MM-DD"). */
export function daysBetween(a: string, b: string): number {
  const t = (d: string) => {
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: string): string {
  return addDaysToLocalDate(date, -((weekdayOfLocalDate(date) + 6) % 7));
}

export function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Full weeks (Mon–Sun) covering the month of `anchor`. */
export function monthGrid(anchor: string): string[] {
  const first = firstOfMonth(anchor);
  const start = startOfWeek(first);
  const [y, m] = first.split("-").map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = addDaysToLocalDate(first, daysInMonth - 1);
  const end = addDaysToLocalDate(startOfWeek(last), 6);
  const n = daysBetween(start, end) + 1;
  return Array.from({ length: n }, (_, i) => addDaysToLocalDate(start, i));
}

export function weekDays(anchor: string): string[] {
  const s = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDaysToLocalDate(s, i));
}

/** Local-date range shown by a view: [first, lastInclusive]. */
export function visibleDays(view: CalendarView, anchor: string): string[] {
  return view === "month" ? monthGrid(anchor) : view === "week" ? weekDays(anchor) : [anchor];
}

/** UTC bounds [from, to) for the API, given the visible local days in `tz`. */
export function utcRange(days: string[], tz: string): { from: string; to: string } {
  return {
    from: zonedToUtc(days[0]!, "00:00", tz).utc.toISOString(),
    to: zonedToUtc(addDaysToLocalDate(days[days.length - 1]!, 1), "00:00", tz).utc.toISOString(),
  };
}

export function shiftAnchor(view: CalendarView, anchor: string, dir: -1 | 1): string {
  if (view === "day") return addDaysToLocalDate(anchor, dir);
  if (view === "week") return addDaysToLocalDate(anchor, 7 * dir);
  const [y, m] = anchor.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + dir, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function groupByLocalDate<T extends { scheduledAtUtc: string }>(items: T[], tz: string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of [...items].sort((a, b) => a.scheduledAtUtc.localeCompare(b.scheduledAtUtc))) {
    const k = utcToLocalParts(it.scheduledAtUtc, tz).localDate;
    m.set(k, [...(m.get(k) ?? []), it]);
  }
  return m;
}

/**
 * Reschedule input for dropping a post onto `targetDate` (a day in the calendar's zone `tz`).
 * Keeps the post's own wall-clock time in its own timezone and moves it by the same number of days.
 */
export function dropTarget(post: { scheduledAtUtc: string; timezone: string }, targetDate: string, tz: string) {
  const shownDate = utcToLocalParts(post.scheduledAtUtc, tz).localDate;
  const delta = daysBetween(shownDate, targetDate);
  const own = utcToLocalParts(post.scheduledAtUtc, post.timezone);
  const localDate = addDaysToLocalDate(own.localDate, delta);
  return { delta, localDate, localTime: own.localTime, timezone: post.timezone, scheduledAtUtc: zonedToUtc(localDate, own.localTime, post.timezone).utc.toISOString() };
}
