# Phase 5 — Background Scheduler

**Exit criteria:** with the browser closed, a Reel scheduled about 5 minutes ahead is published by the deployed cron within about 3 minutes of its slot. Logs, the status change trail, the notification and the dashboard all reflect it. Concurrency and recovery tests pass.

## 5.1 Cron entrypoint
- `scheduled(event, env, ctx)` → `runTick(deps, now)`. Dependencies are injected (db, ig client, r2, clock) so it can be tested.
- Wall-clock budget guard: stop starting new work after about 20 s (configurable `TICK_BUDGET_MS`).
- Writes `scheduler_runs` (start and finish) and sets `last_tick_at`.
- Optional KV gate (if chosen in 1.3): return early when there's no in-flight job and `now < next_due_at - 60s`, apart from the hourly housekeeping minute.
- **Done when:** `wrangler dev --test-scheduled` runs a tick against the Neon branch.

## 5.2 Global gates
- `publishing_enabled = false` → record SKIPPED_PAUSED and exit.
- No CONNECTED account, or account INVALID → record and exit without touching jobs (they stay SCHEDULED). Raise an AUTH_EXPIRED notification (deduped).
- **Done when:** tests confirm paused or no-token states never claim a job.

## 5.3 Stale-lock recovery
- Exactly the per-stage rules in 02 §6.1 step 1. Each recovery writes a RECONCILE log.
- **Done when:** tests simulate a crash after CLAIMED, after CONTAINER_CREATED and after PUBLISH_REQUESTED, and each recovers correctly with no duplicate publish.

## 5.4 Atomic claim
- `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING` inside a transaction (WebSocket Pool). Batch size `CLAIM_BATCH` (default 2).
- **Done when:** the concurrency test (5.8) shows two simultaneous ticks never claim the same row.

## 5.5 Pipeline steps
- For each claimed or in-flight job: validate the URL (HEAD, expect 200, `content-type: video/*`, matching size) → `createContainer` → persist → status check → (next ticks) poll with backoff `next_check_at` → `getPublishingLimit` → persist PUBLISH_REQUESTED → `media_publish` → persist PUBLISHED + `getMedia(permalink)`.
- On success: notification "Published: {title}", optional R2 deletion if `delete_after_publish`, update the KV `next_due_at`.
- **Done when:** the end-to-end tick test with `FakeInstagram` goes SCHEDULED → PUBLISHED across 3 simulated ticks.

## 5.6 Failure handling and backoff
- Apply the classifier (02 §6.2). `attempts` cap of 5 for transient failures. Exponential `next_retry_at`. Rate-limit errors and a used-up publishing quota postpone until the quota window allows.
- DB errors mid-tick: caught for each job, the tick continues with the others, and the run is marked ERROR if any job failed this way.
- **Done when:** tests cover network error, 5xx, rate limit, code 190, container ERROR, URL 404, and the DB throwing on update.

## 5.7 Housekeeping (hourly)
- Token refresh, storage check and notification, aborting abandoned uploads, pruning `scheduler_runs` and expired sessions and oauth_states, and a stall check (no successful tick for 10 minutes).

## 5.8 Scheduler test matrix (required by the brief)
| Test | Setup | Expect |
|---|---|---|
| finds due posts | 1 post at now-1m | claimed |
| ignores future | 1 post at now+5m | not claimed |
| ignores paused | PAUSED due post / global pause | not claimed |
| prevents duplicates | same post, 2 ticks run in parallel (Neon branch, 2 Pools) | exactly 1 container created |
| concurrent executions | 10 due posts, 3 parallel ticks | each post claimed once |
| expired token | IG returns 190 | post stays SCHEDULED, account INVALID, notification |
| processing delay | IN_PROGRESS ×3 then FINISHED | published on tick 4 |
| API failures | 5xx on create | retried with backoff, FAILED after the cap |
| interrupted jobs | lock expired at each stage | recovered according to the rules, no double publish |
| ambiguous publish | publish times out, container then PUBLISHED | marked PUBLISHED, media found |
| ambiguous unresolved | publish times out, status lookup fails | FAILED/AMBIGUOUS, no auto retry |
