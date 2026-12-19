import type { Deps } from "../deps";
import type { Queryable } from "../db/types";
import type { InstagramApi, UrlChecker } from "../ports";
import { getSettings } from "../repos/settings";
import { transitionPost } from "../repos/posts";
import { getAccessToken, getActiveAccount } from "../instagram/accounts";
import { advanceJob, LOCK_MS, type JobRow, type PipelineContext } from "./pipeline";
import { refreshNextWake, setEnabledFlag, shouldWake } from "./gate";
import { runHousekeeping } from "./housekeeping";

export interface TickOptions {
  /** Skip the KV gate (manual "run now", tests). */
  force?: boolean;
  /** Run hourly housekeeping regardless of the minute. */
  housekeeping?: boolean;
  claimBatch?: number;
  inflightBatch?: number;
  /** Max Instagram/URL calls this tick (Workers Free: 50 subrequests per invocation incl. the DB socket). */
  maxExternalCalls?: number;
}

export interface TickResult {
  outcome: "GATED" | "SKIPPED_PAUSED" | "NO_ACCOUNT" | "OK" | "ERROR";
  reason?: string;
  claimed: number;
  advanced: number;
  published: number;
  failed: number;
  errors: string[];
}

const JOB_SELECT = `
  SELECT p.*, v.public_video_url, v.r2_deleted_at, v.r2_object_key, v.thumbnail_object_key, v.title AS video_title
    FROM scheduled_posts p JOIN videos v ON v.id = p.video_id`;

class BudgetExceeded extends Error {}

/** Wrap the Instagram client and URL checker so a tick never exceeds its subrequest budget. */
function budgeted(ig: InstagramApi, checkUrl: UrlChecker, max: number) {
  let used = 0;
  const spend = () => {
    if (used >= max) throw new BudgetExceeded("External call budget for this run is used up.");
    used++;
  };
  const wrapped = new Proxy(ig, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        spend();
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return {
    ig: wrapped,
    checkUrl: ((url: string) => {
      spend();
      return checkUrl(url);
    }) as UrlChecker,
    remaining: () => max - used,
  };
}

/** Take ownership of in-flight jobs whose lock expired and whose next check is due (also recovers crashed runs). */
export async function acquireInflight(q: Queryable, now: Date, limit: number): Promise<JobRow[]> {
  const ids = await q.query<{ id: string }>(
    `UPDATE scheduled_posts SET lock_expires_at = $2, updated_at = now()
      WHERE id IN (
        SELECT id FROM scheduled_posts
         WHERE status = 'PROCESSING' AND lock_expires_at <= $1 AND (next_check_at IS NULL OR next_check_at <= $1)
         ORDER BY next_check_at NULLS FIRST
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    [now.toISOString(), new Date(now.getTime() + LOCK_MS).toISOString(), limit],
  );
  if (!ids.length) return [];
  return q.query<JobRow>(`${JOB_SELECT} WHERE p.id = ANY($1::uuid[]) ORDER BY p.scheduled_at_utc`, [ids.map((r) => r.id)]);
}

/** Atomically claim due SCHEDULED posts. Concurrent ticks can never claim the same row. */
export async function claimDue(q: Queryable, now: Date, limit: number): Promise<JobRow[]> {
  const ids = await q.query<{ id: string }>(
    `UPDATE scheduled_posts
        SET status = 'PROCESSING', publish_stage = 'CLAIMED', attempt_id = gen_random_uuid(),
            attempts = attempts + 1, last_attempt_at = $1, lock_expires_at = $2, next_check_at = NULL,
            error_message = NULL, updated_at = now()
      WHERE id IN (
        SELECT id FROM scheduled_posts
         WHERE status = 'SCHEDULED' AND scheduled_at_utc <= $1 AND (next_check_at IS NULL OR next_check_at <= $1)
         ORDER BY scheduled_at_utc
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
      RETURNING id, attempt_id`,
    [now.toISOString(), new Date(now.getTime() + LOCK_MS).toISOString(), limit],
  );
  if (!ids.length) return [];
  for (const r of ids) {
    await q.query(
      `INSERT INTO publishing_logs (scheduled_post_id, attempt_id, event_type, from_status, to_status, actor, message)
       VALUES ($1, $2, 'STATUS_CHANGE', 'SCHEDULED', 'PROCESSING', 'scheduler', 'Picked up for publishing.')`,
      [r.id, (r as { attempt_id?: string }).attempt_id ?? null],
    );
  }
  return q.query<JobRow>(`${JOB_SELECT} WHERE p.id = ANY($1::uuid[]) ORDER BY p.scheduled_at_utc`, [ids.map((r) => r.id)]);
}

export async function runTick(d: Deps, opts: TickOptions = {}): Promise<TickResult> {
  const started = d.now();
  const result: TickResult = { outcome: "OK", claimed: 0, advanced: 0, published: 0, failed: 0, errors: [] };

  if (!opts.force) {
    const gate = await shouldWake(d.kv, started);
    if (!gate.wake) return { ...result, outcome: "GATED", reason: gate.reason };
  }

  const [run] = await d.db.query<{ id: string }>(`INSERT INTO scheduler_runs (started_at) VALUES ($1) RETURNING id`, [started.toISOString()]);
  const budgetMs = Number(d.env.TICK_BUDGET_MS) > 0 ? Number(d.env.TICK_BUDGET_MS) : 25_000;
  // Real elapsed time (the injected clock may be frozen in tests).
  const realStart = Date.now();
  const timeLeft = () => Date.now() - realStart < budgetMs;

  try {
    if (opts.housekeeping || started.getUTCMinutes() === 0) {
      await runHousekeeping(d).catch((err) => result.errors.push(`housekeeping: ${(err as Error).message}`));
    }

    const settings = await getSettings(d.db);
    await setEnabledFlag(d.kv, settings.publishingEnabled);
    if (!settings.publishingEnabled) {
      result.outcome = "SKIPPED_PAUSED";
      return result;
    }

    const account = await getActiveAccount(d.db);
    if (!account || account.connection_status !== "CONNECTED" || !account.encrypted_access_token) {
      result.outcome = "NO_ACCOUNT";
      result.reason = account ? "Instagram needs to be reconnected." : "No Instagram account connected.";
      return result;
    }

    const budget = budgeted(d.ig, d.checkUrl, opts.maxExternalCalls ?? 40);
    const ctx: PipelineContext = {
      d,
      ig: budget.ig,
      checkUrl: budget.checkUrl,
      account,
      token: await getAccessToken(d, account),
      authFailed: false,
      published: 0,
      failed: 0,
    };

    const process = async (jobs: JobRow[]) => {
      for (const job of jobs) {
        if (ctx.authFailed) {
          // Token is invalid: hand untouched claims back to the queue; others resume after reconnecting.
          if (job.publish_stage === "CLAIMED") {
            await transitionPost(d.db, {
              postId: job.id,
              from: "PROCESSING",
              to: "SCHEDULED",
              attemptId: job.attempt_id!,
              patch: { publish_stage: null, lock_expires_at: null },
              actor: "scheduler",
              message: "Returned to the queue: Instagram needs to be reconnected.",
            });
          } else {
            await d.db.query(`UPDATE scheduled_posts SET lock_expires_at = $2 WHERE id = $1 AND attempt_id = $3 AND status = 'PROCESSING'`, [job.id, d.now().toISOString(), job.attempt_id]);
          }
          continue;
        }
        if (!timeLeft() || budget.remaining() < 6) {
          // Leave the rest for the next tick: release our lock so they are picked up promptly.
          await d.db.query(`UPDATE scheduled_posts SET lock_expires_at = $2 WHERE id = $1 AND attempt_id = $3 AND status = 'PROCESSING'`, [job.id, d.now().toISOString(), job.attempt_id]);
          continue;
        }
        try {
          await advanceJob(ctx, job);
          result.advanced++;
        } catch (err) {
          // DB failure mid-job: the persisted stage lets the next tick resume safely once the lock expires.
          result.errors.push(`${job.id}: ${(err as Error).message}`);
        }
      }
    };

    // 1. Continue (and recover) in-flight jobs first, then 2. claim newly due ones.
    await process(await d.db.tx((q) => acquireInflight(q, d.now(), opts.inflightBatch ?? 3)));
    if (!ctx.authFailed && timeLeft() && budget.remaining() >= 6) {
      const claimed = await d.db.tx((q) => claimDue(q, d.now(), opts.claimBatch ?? 2));
      result.claimed = claimed.length;
      await process(claimed);
    }
    result.published = ctx.published;
    result.failed = ctx.failed;
    if (result.errors.length) result.outcome = "ERROR";
    return result;
  } catch (err) {
    result.outcome = "ERROR";
    result.errors.push((err as Error).message);
    return result;
  } finally {
    await refreshNextWake(d.db, d.kv).catch((err) => result.errors.push(`gate: ${(err as Error).message}`));
    await d.db
      .query(
        `UPDATE scheduler_runs SET finished_at = $2, outcome = $3, claimed = $4, advanced = $5, published = $6, failed = $7, error_message = $8 WHERE id = $1`,
        [run!.id, d.now().toISOString(), result.outcome, result.claimed, result.advanced, result.published, result.failed, result.errors.join("; ").slice(0, 2000) || null],
      )
      .catch(() => {});
    if (result.errors.length) console.error(JSON.stringify({ level: "error", where: "scheduler", errors: result.errors }));
  }
}
