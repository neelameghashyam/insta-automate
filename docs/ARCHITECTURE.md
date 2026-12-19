# Architecture

## Overview

One Cloudflare Worker does everything server-side:

| Part                               | What it does                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Static Assets**                  | Serves the built React SPA (`apps/web/dist`) with SPA fallback.                                        |
| **`fetch` → Hono `/api`**          | JSON API: auth, uploads, videos, schedule, posts, Instagram OAuth, settings, dashboard, notifications. |
| **`scheduled` (Cron `* * * * *`)** | The publisher. Runs every minute, independent of any browser.                                          |

State lives in:

- **Neon PostgreSQL**: all application data. One pooled WebSocket connection per request or cron run (`Pool` with `max: 1`, closed at the end); queries are not sent over HTTP, because each HTTP query would count as a subrequest.
- **Cloudflare R2**: video and thumbnail files.
- **Workers KV**: two tiny keys that let the per-minute cron skip the database (see _KV gate_).

```
apps/web (React)  ──fetch /api──▶  Worker ──▶ Neon
      │                              │  └────▶ R2 binding (HEAD/DELETE/multipart complete)
      └── presigned PUT ──────────▶  R2 (S3 API)          Instagram ──GET video_url──▶ R2 custom domain
Cron ──▶ Worker.scheduled ──▶ KV gate ──(work due)──▶ Neon + graph.instagram.com
```

`packages/shared` holds everything both sides must agree on: Zod request schemas, DTO types, post statuses and the state machine, and DST-safe timezone and schedule generation. The browser preview and the server's saved schedule are computed by the same code.

## Uploads

1. `POST /api/uploads/init`: the Worker validates name, size and type and creates a `videos` row (`PENDING`). It returns a presigned **PUT** URL, or for files over 64 MB a **multipart** upload id and presigned part URLs (16 MB parts). The thumbnail also gets a presigned URL.
2. The browser reads duration and resolution and grabs a thumbnail frame locally (no server CPU), then uploads the bytes **directly to R2** with progress, cancel and retry per part.
3. `POST /api/uploads/:id/complete`: the Worker completes the multipart upload through the binding, **HEAD-checks the object exists with the expected size**, stores metadata and marks the video `UPLOADED`.

Keys: `instagram-reels/<yyyy>/<mm>/<uuid>.<mp4|mov>` plus `.jpg` thumbnail. File names are never used in keys. Incomplete uploads are aborted and cleaned up by housekeeping.

## Scheduling

The schedule builder supports **daily** (time and interval), **weekly** (per-weekday times) and **custom** (per-Reel date and time) rules in an IANA timezone. Generation (`packages/shared/src/schedule.ts`) converts wall-clock times to UTC with `Intl`:

- **DST gap** (e.g. 02:30 on a spring-forward day): moved forward, flagged `DST_GAP_SHIFTED`.
- **DST overlap**: the first occurrence is used, flagged `DST_AMBIGUOUS`.
- Times in the past or clashing with another active post are flagged `IN_PAST` or `CONFLICT`, and saving is blocked.

`/api/schedule/preview` returns slots without saving anything; `/api/schedule/commit` re-validates everything in one transaction and inserts `DRAFT` or `SCHEDULED` posts. Database constraints make double-booking impossible: partial unique indexes allow **one active post per video** and **one published post per video**.

## Post state machine

```
DRAFT ──activate──▶ SCHEDULED ──claim──▶ PROCESSING ──▶ PUBLISHED
  │                   │  ▲                   │
  │              pause│  │resume             ├──▶ FAILED ──retry──▶ SCHEDULED
  │                   ▼  │                   │      │
  │                 PAUSED                   │      └──mark published──▶ PUBLISHED
  └────────── unschedule ──────────▶ CANCELLED   (PROCESSING ──auth lost before any call──▶ SCHEDULED)
```

`packages/shared/src/stateMachine.ts` is the single source of allowed transitions. Every status change goes through `transitionPost()`, which updates conditionally (`WHERE status = <expected>`) and writes a `publishing_logs` row in the same statement. A concurrent change therefore makes the update a no-op instead of corrupting state.

## The publisher

### KV gate (keeps Neon within its free tier)

Every minute the cron reads `sched:enabled` and `sched:next_wake_at` from KV:

- paused or nothing scheduled → exit (no database connection),
- next work more than a minute away → exit,
- otherwise, or if KV state is unknown → run a database tick.

Minute `:00` always runs a tick with **hourly housekeeping**: token refresh, overdue-post alerts, abandoned-upload cleanup, storage warnings, and pruning of old runs, sessions and rate-limit rows. (Stuck jobs need no special recovery: an expired lease simply makes the job eligible again in the next tick.) Every API change that affects timing recomputes `next_wake_at` from the database.

### One tick (`runTick`)

1. **In-flight first**: jobs already in `PROCESSING` whose `next_check_at` is due and whose lease (`lock_expires_at`) is free are leased with `FOR UPDATE SKIP LOCKED`.
2. **Then new work**: up to 2 due `SCHEDULED` posts are **claimed** atomically (`SCHEDULED → PROCESSING`, stage `CLAIMED`, new `attempt_id`, 3-minute lease).
3. Each job advances through **resumable stages**:

| Stage                                                | Action                                                                                                                                                 | Persisted before the next step          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `CLAIMED`                                            | Verify the video URL is publicly reachable, then `POST /{ig-user}/media` (REELS container)                                                             | container id, stage `CONTAINER_CREATED` |
| `CONTAINER_CREATED`                                  | Poll `GET /{container}?fields=status_code` (`IN_PROGRESS` → check again next minute)                                                                   |                                         |
|                                                      | `FINISHED` → check `content_publishing_limit`; if quota is left, **first** persist stage `PUBLISH_REQUESTED`, **then** `POST /{ig-user}/media_publish` | media id, `PUBLISHED`                   |
| `PUBLISH_REQUESTED` (found after a crash or timeout) | **Reconcile**: re-read the container's `status_code`. `PUBLISHED` → mark published; `FINISHED` → the publish never happened, so publish once           |                                         |

Every update is conditional on the job's `attempt_id`, so a worker that lost its lease can't overwrite newer state.

### Duplicate safety

The system **never automatically retries a publish whose outcome is unknown**. If reconciliation cannot confirm the result (after 6 attempts, or the processing timeout), the post becomes `FAILED` with `failure_kind = AMBIGUOUS`. A manual retry then requires the owner to confirm they checked Instagram (`confirmPossibleDuplicate`), or they can **Mark as published**.

### Error classification (`instagram/errors.ts`)

| Class        | Examples                                   | Handling                                                                                 |
| ------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `AUTH`       | OAuthException 190, codes 102, 10, 200–299 | Account marked _needs reconnecting_, notification, unstarted jobs go back to `SCHEDULED` |
| `RATE_LIMIT` | codes 4, 17, 32, 613, 9/2207042            | Wait 15 minutes (30 minutes for publishing quota)                                        |
| `TRANSIENT`  | 1, 2, 5xx, `is_transient`, network         | Backoff 2, 4, 8 … 32 minutes, up to 5 tries → `FAILED/TRANSIENT_EXHAUSTED`               |
| `PERMANENT`  | invalid media, container `ERROR`/`EXPIRED` | `FAILED/PERMANENT` with Instagram's message                                              |

### Budgets (Workers Free)

- **Subrequests**: at most 50 per invocation. All Instagram and URL-check calls go through a counting proxy capped at 40 per tick. When the cap is hit, work is deferred to the next minute, never dropped.
- **CPU**: 10 ms per invocation. The Worker does I/O only; thumbnails and metadata are produced in the browser.
- **Wall time**: `TICK_BUDGET_MS` (25 s) stops starting new work late in a tick.

## Security

- **Single owner**: `OWNER_EMAIL` plus a PBKDF2-SHA256 (100k iterations) `OWNER_PASSWORD_HASH`, compared in constant time. Login is rate-limited.
- **Sessions**: random 256-bit id in a `__Host-sid` cookie (`HttpOnly; Secure; SameSite=Lax; Path=/`). Only its SHA-256 is stored. Sessions last 30 days and are extended when used in the second half of that period; logout deletes the row.
- **CSRF**: synchronizer token (returned by `/auth/me`, sent as `X-CSRF-Token` on every mutation) plus an `Origin` check against `APP_ORIGIN`.
- **Instagram tokens**: AES-256-GCM encrypted at rest (`TOKEN_ENCRYPTION_KEY`). They are never returned by any endpoint, logged or put in the browser. OAuth uses a single-use `state` bound to the session with a 10-minute TTL.
- **R2**: keys stay in Worker secrets. The browser gets single-object presigned URLs that expire in 15 to 60 minutes.
- **Headers**: the static app is served with a strict Content-Security-Policy (`apps/web/public/_headers`): scripts only from the app itself, network calls only to the app and R2's upload endpoint, no framing. API responses send `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` and `Cache-Control: no-store`.
- **Validation**: every request body and query is parsed with the shared Zod schemas. SQL is always parameterized.

## Data model

| Table                  | Purpose                                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `users`, `sessions`    | Owner and hashed sessions                                                                                                               |
| `oauth_states`         | One-time OAuth `state` values                                                                                                           |
| `instagram_accounts`   | Connected account, encrypted token, expiry, status                                                                                      |
| `videos`               | Library: R2 keys, public URL, size, duration, dimensions, caption, upload status                                                        |
| `scheduled_posts`      | One row per publish attempt chain: time and timezone, status, stage, container and media ids, attempt id, lease, failure kind and error |
| `publishing_logs`      | Append-only activity log per post                                                                                                       |
| `scheduler_runs`       | One row per database tick (health page)                                                                                                 |
| `notifications`        | In-app notifications, deduplicated by `dedupe_key`                                                                                      |
| `application_settings` | Defaults, publishing switch, storage allowance                                                                                          |
| `rate_limits`          | Fixed-window counters (login, connection tests, run-now)                                                                                |

## Testing

- `packages/shared`: timezone/DST conversion, schedule generation, state machine.
- `apps/worker`: real SQL against **PGlite** (in-process Postgres) cloned per test from a migrated template. Instagram and R2 are replaced by scripted fakes (`test/fakes.ts`), so the scheduler's crash, reconcile, quota, auth and duplicate paths run deterministically. **No test contacts Instagram.**
- `apps/web`: React Testing Library on jsdom with a mocked `fetch`, covering every page.
