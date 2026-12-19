import type { Queryable } from "../db/types";
import type { KvLike } from "../lib/kv";

/**
 * The cron runs every minute but Neon's free tier (100 CU-h/month) cannot afford a DB wake-up every
 * minute. KV holds the earliest moment the scheduler has work, plus the global on/off switch, so most
 * ticks finish without touching Postgres. Writers keep these keys up to date; the hourly housekeeping
 * tick recomputes them from the DB, so a stale or missing key can only delay work, never lose it.
 */
export const NEXT_WAKE_KEY = "sched:next_wake_at";
export const ENABLED_KEY = "sched:enabled";
export const LAST_TICK_KEY = "sched:last_tick_at";
export const NO_WORK = "none";

export async function computeNextWake(q: Queryable): Promise<string> {
  const [r] = await q.query<{ next_due: Date | string | null; inflight: Date | string | null }>(
    `SELECT
       (SELECT min(GREATEST(scheduled_at_utc, COALESCE(next_check_at, scheduled_at_utc)))
          FROM scheduled_posts WHERE status = 'SCHEDULED') AS next_due,
       (SELECT min(COALESCE(next_check_at, lock_expires_at, now()))
          FROM scheduled_posts WHERE status = 'PROCESSING') AS inflight`,
  );
  const times = [r?.next_due, r?.inflight].filter((t): t is Date | string => t != null).map((t) => new Date(t).getTime());
  return times.length ? new Date(Math.min(...times)).toISOString() : NO_WORK;
}

async function putIfChanged(kv: KvLike, key: string, value: string) {
  if ((await kv.get(key)) !== value) await kv.put(key, value);
}

/** Recompute and store the next wake time. Call after any change to schedules. */
export async function refreshNextWake(q: Queryable, kv: KvLike): Promise<string> {
  const next = await computeNextWake(q);
  await putIfChanged(kv, NEXT_WAKE_KEY, next);
  return next;
}

export async function setEnabledFlag(kv: KvLike, enabled: boolean): Promise<void> {
  await putIfChanged(kv, ENABLED_KEY, enabled ? "1" : "0");
}

/**
 * Decide whether this minute's tick needs the database.
 * Unknown KV state ⇒ go to the DB (safe default).
 */
export async function shouldWake(kv: KvLike, now: Date): Promise<{ wake: boolean; reason: string }> {
  if (now.getUTCMinutes() === 0) return { wake: true, reason: "hourly housekeeping" };
  const [enabled, next] = await Promise.all([kv.get(ENABLED_KEY), kv.get(NEXT_WAKE_KEY)]);
  if (enabled === "0") return { wake: false, reason: "publishing paused" };
  if (next === null || enabled === null) return { wake: true, reason: "gate state unknown" };
  if (next === NO_WORK) return { wake: false, reason: "nothing scheduled" };
  const t = Date.parse(next);
  if (!Number.isFinite(t)) return { wake: true, reason: "gate state unreadable" };
  return t <= now.getTime() + 60_000 ? { wake: true, reason: "work due" } : { wake: false, reason: "next work at " + next };
}
