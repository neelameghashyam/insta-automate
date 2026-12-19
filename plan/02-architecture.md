# 02 — Architecture

> Every quota and API detail marked **(verify)** must be confirmed against official docs in Phase 1, step 1.2.
> Values are from my knowledge as of mid-2026 and may be out of date.

## 1. System diagram

```
Browser (React SPA)
   │  same origin: https://app.<domain>
   ▼
Cloudflare Worker "reels"  ─────────────────────────────────────────────┐
 ├─ Static Assets  → serves built SPA (apps/web/dist)                   │
 ├─ fetch()  /api/* (Hono)                                              │
 │    ├─ Neon Postgres  (@neondatabase/serverless)                      │
 │    ├─ R2 binding (delete/head/list)  + S3 API presign (aws4fetch)    │
 │    └─ Instagram Graph API (OAuth exchange, account info, tests)      │
 └─ scheduled()  Cron "* * * * *"  ── Publishing pipeline ──────────────┘
                                         ├─ Neon (claim/advance jobs)
                                         ├─ HEAD https://media.<domain>/... (URL check)
                                         └─ graph.instagram.com (container → status → publish)

Browser ──PUT (presigned)──► R2 bucket "reels"  ◄──GET── Meta servers via https://media.<domain>
```

## 2. Technology decisions

| Concern | Choice | Why |
|---|---|---|
| Repo | npm workspaces: `apps/web`, `apps/worker`, `packages/shared` | pnpm isn't installed. npm is enough |
| Frontend | React 18+, TS, Vite, Tailwind, shadcn/ui, React Router, TanStack Query, RHF + Zod, Lucide | Required by the brief |
| Date/time | `date-fns` + `date-fns-tz` (or `Temporal` polyfill) | IANA timezone and DST-safe slot generation, shared by the frontend and the Worker |
| Calendar | Custom month/week/day grid built on shadcn primitives + `@dnd-kit` | Avoids a heavy calendar library, keeps the design consistent |
| API | Hono on Workers | Small router with middleware (auth, CSRF, rate limiting, Zod validation) |
| DB access | Drizzle ORM + drizzle-kit migrations. Neon HTTP driver for reads, `Pool` (WebSocket) for transactions | Typed queries. Transactions needed for claiming. Hyperdrive is an optional later step |
| R2 presign | `aws4fetch` signing against the R2 S3 endpoint | Lightweight. Keys stay in Worker secrets |
| Hosting | One Worker with Static Assets (SPA) | Same origin, one deploy, free (verify). Pages is the fallback |
| Tests | Vitest everywhere. `@cloudflare/vitest-pool-workers` for the Worker. Testing Library + MSW for web. PGlite for DB unit tests. Neon test branch for concurrency | No Docker on this machine |
| Lint/format | ESLint (typescript-eslint) + Prettier | Standard |

## 3. Free-tier budget (verify every value)

| Service | Assumed free allowance | Our expected use | Verdict |
|---|---|---|---|
| Workers Free | 100k requests/day; **10 ms CPU/invocation**; 50 subrequests/invocation; cron triggers (5 per account?) | 1,440 cron runs/day + light API traffic | OK. Watch CPU |
| R2 | 10 GB-month storage, 1M Class A, 10M Class B per month, **free egress** | ~100 videos + thumbnails | **Depends on file sizes.** ~$0.015/GB-month above that |
| Neon Free | **1 GB storage, 100 CU-hours/month**, scale-to-zero after 5 min (verified) | Tiny dataset. A 1/minute cron keeps compute waking, so check the compute-hour budget | **Verify** whether minute-level wakes fit. Fallback: return early when there's no due work (see §6.1) |
| Instagram API | Free. Publishing limit about 100 API posts per rolling 24 h (verify) | 1/day | OK |
| Domain | — | Needed for the R2 custom domain | ~$10/year unless already owned |

**Neon compute mitigation:** an every-minute DB query stops Neon from scaling to zero, which could use up free compute hours. Mitigation: keep a small **"next due at" cache in Workers KV** (free tier), or check `application_settings` cheaply. Better: the Worker keeps `next_due_at_utc` in KV, updated whenever the schedule changes. The cron only opens a DB connection when `now >= next_due_at - 1 min`, when a job is in flight, or once an hour for housekeeping. **DECIDED (Phase 1): KV gate is mandatory.** A Postgres wake every minute ≈ 182 CU-h/month, which is over the 100 CU-h free limit.

## 4. Auth and security model

- Single owner. Secrets: `OWNER_EMAIL`, `OWNER_PASSWORD_HASH` (PBKDF2-SHA256, tuned so it fits the CPU budget, or Argon2 precomputed offline and verified with WASM if CPU allows), `SESSION_SECRET`.
- `POST /api/auth/login` checks the login (rate-limited by IP in the DB or KV), creates a row in the `sessions` table, and sets the cookie `__Host-sid` (HttpOnly, Secure, SameSite=Lax, Path=/).
- CSRF: double-submit token. A `csrf` cookie (readable) plus an `X-CSRF-Token` header is required on every mutating request. Same-origin only, so there are no CORS headers.
- Instagram tokens: AES-256-GCM via WebCrypto with `TOKEN_ENCRYPTION_KEY` (32-byte base64 secret). Stored as `iv:ciphertext`. Never returned to the client.
- OAuth `state`: random value stored in the `oauth_states` table with a 10-minute expiry and tied to the session. Checked on callback.
- Uploads: the server picks the object key, content type `video/mp4` and maximum size (`MAX_UPLOAD_BYTES`), and validates the filename only for display. The presigned URL expires in 15 minutes. On "complete", the server `HEAD`s the object and checks its size and type.
- Optional: put Cloudflare Access in front of everything except `/api/instagram/callback` for zero-trust login.

## 5. Instagram integration (verify in Phase 1)

- **API**: Instagram API with Instagram Login (`graph.instagram.com`). No Facebook Page needed. Scopes `instagram_business_basic`, `instagram_business_content_publish`.
- **OAuth**: `https://www.instagram.com/oauth/authorize?client_id&redirect_uri&response_type=code&scope=...&state=` → callback → `POST https://api.instagram.com/oauth/access_token` (short-lived) → `GET graph.instagram.com/access_token?grant_type=ig_exchange_token` (long-lived, about 60 days).
- **Refresh**: `GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token`. Allowed once the token is at least 24 hours old and still valid. We refresh when under 15 days remain.
- **Account**: `GET /me?fields=user_id,username,account_type,profile_picture_url`.
- **Publishing**:
  1. `POST /{ig-user-id}/media` with `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, optional `cover_url` / `thumb_offset` → `{id: containerId}`
  2. `GET /{containerId}?fields=status_code,status` → `IN_PROGRESS | FINISHED | ERROR | EXPIRED | PUBLISHED`
  3. `POST /{ig-user-id}/media_publish` with `creation_id=containerId` → `{id: mediaId}`
  4. `GET /{mediaId}?fields=permalink,timestamp`
  5. `GET /{ig-user-id}/content_publishing_limit` before step 3
- Containers expire after about 24 hours, and a published container reports `PUBLISHED`. That is the **idempotency key** used to reconcile.
- **Dev mode**: an app in development mode can act for accounts that have a role on the app (the owner's account added as an Instagram tester). No App Review should be needed for personal use (verify).
- **Video spec** (verify): MP4/MOV, H.264/HEVC, AAC, 3 s–15 min, ≤ 300 MB(?), 9:16 recommended, 23–60 fps. Used for upload warnings.

## 6. Scheduler design

### 6.1 Cron tick (`* * * * *`), each run bounded to about 20 s of wall time and N jobs

```
tick():
  record scheduler_runs row (started)
  if !publishing_enabled → finish
  1. recoverStale(): PROCESSING rows with lock_expires_at < now
       stage CLAIMED           → back to SCHEDULED (nothing external happened)
       stage CONTAINER_CREATED → keep, re-lock, continue polling (safe)
       stage PUBLISH_REQUESTED → reconcile (see 6.3)
  2. advanceInFlight(): PROCESSING rows owned by no live lock, limit 3
       CONTAINER_CREATED → GET status:
           FINISHED → checkPublishLimit → stage=PUBLISH_REQUESTED (persist!) → media_publish → PUBLISHED
           IN_PROGRESS → next_check_at = now + backoff (1,2,4,8 min…; give up after ~60 min → FAILED/PROCESSING_TIMEOUT)
           ERROR/EXPIRED → FAILED (permanent, store status text)
  3. claimDue(limit 2):
       UPDATE scheduled_posts SET status='PROCESSING', publish_stage='CLAIMED',
              attempt_id=gen_random_uuid(), attempts=attempts+1, last_attempt_at=now(),
              lock_expires_at=now()+interval '5 min'
       WHERE id IN (SELECT id FROM scheduled_posts
                    WHERE status='SCHEDULED' AND scheduled_at_utc <= now()
                    ORDER BY scheduled_at_utc LIMIT $n FOR UPDATE SKIP LOCKED)
       RETURNING *;
     for each: validate token → HEAD video URL → create container
               → persist ig_container_id + stage=CONTAINER_CREATED  (before anything else)
               → one immediate status check (often still IN_PROGRESS; next tick continues)
  finish scheduler_runs row (ok / error, counts)
```
Each external call is **preceded by a DB write** of the intent. Each DB update is **conditional** (`WHERE id=$1 AND attempt_id=$2`), so a stale worker can't overwrite a newer attempt.

### 6.2 Error classification

| Class | Examples | Action |
|---|---|---|
| Transient | network error, 5xx, Graph `is_transient`, rate limit (codes 4/17/32/613, 9 for publish limit) | Back to SCHEDULED, or keep the stage, with `next_retry_at = now + 2^n min` (max 5 attempts) |
| Auth | Graph code 190, token expired | Post stays SCHEDULED (not consumed). Account marked `INVALID`. Notification. Scheduler skips everything until reconnected |
| Permanent | container ERROR/EXPIRED, invalid video URL (404), bad params (100) | FAILED, `failure_kind=PERMANENT`. Manual retry allowed (a new container is safe) |
| Ambiguous | timeout or 5xx **during `media_publish`** | Reconcile (6.3). Never retry blindly |

### 6.3 Reconciliation (ambiguous publish)
1. `GET /{containerId}?fields=status_code`. If `PUBLISHED`, find the media: `GET /{ig-user-id}/media?fields=id,caption,timestamp,permalink&limit=10`, match by timestamp ≥ claim time and caption → mark PUBLISHED.
2. If `FINISHED` (not published), it's safe to call `media_publish` again with the **same** container.
3. Anything else, or the lookup fails → FAILED with `failure_kind=AMBIGUOUS`. Manual "Verify" action in the UI: **Mark as published** (paste the permalink) or **Retry**, with a confirmation that warns about a possible duplicate.

### 6.4 Manual retry rules
Retry is allowed only for `FAILED` with kind PERMANENT or TRANSIENT_EXHAUSTED, or AMBIGUOUS after explicit confirmation. Retry sets status=SCHEDULED, clears the container (or reuses a FINISHED one), and keeps `attempts` and the logs.

### 6.5 Housekeeping (cron, once an hour based on the minute)
Refresh tokens when under 15 days remain. Check storage against the limit and send a notification. Prune old `scheduler_runs`. Alert when no successful tick for more than 10 min (shown in the UI as "scheduler stalled": the UI compares `last_tick_at` with now).

## 7. State machine (`scheduled_posts.status`)

```
DRAFT ──activate──► SCHEDULED ──claim──► PROCESSING ──► PUBLISHED (terminal)
  │                   │   ▲                  │
  │               pause│   │resume            ├──► FAILED ──retry──► SCHEDULED
  │                   ▼   │                  │        └─cancel──► CANCELLED
  │                  PAUSED                  └──(transient/auth)──► SCHEDULED
  └──────────── unschedule/cancel (any non-terminal, non-PROCESSING) ──► CANCELLED
```
- Allowed transitions are kept in `packages/shared/stateMachine.ts`. The API and scheduler both call `assertTransition(from, to)`, and the DB update uses `WHERE status = $from`.
- PROCESSING can't be paused, edited or cancelled from the UI (it shows "publishing now").
- Every transition writes a row to `publishing_logs` (event `STATUS_CHANGE`, from, to, attempt_id, actor = user/scheduler).

## 8. Scheduling maths (`packages/shared/schedule.ts`, pure and fully unit-tested)

- `generateDaily(videos, startDate, time, tz, intervalDays)`
- `generateWeekly(videos, startDate, weekdayTimes: Record<0..6, HH:mm | null>, tz)` skips days with no time set.
- `generateCustom(slots[])`
- Local wall time to UTC through `fromZonedTime`. DST gaps (a time that doesn't exist) move forward to the next valid instant with a warning. DST overlaps (a time that occurs twice) take the first occurrence.
- Skips slots in the past and slots that clash with existing active posts (configurable: "continue after last scheduled").
- Output is a preview (not saved). `POST /api/schedules/commit` saves it in one transaction as DRAFT, or straight to SCHEDULED if "activate now" is chosen.

## 9. R2 upload flow

1. `POST /api/uploads/init` with `{filename, size, contentType}` → server checks the size limit and storage left, creates a `videos` row (PENDING), and picks a key. For size ≤ 100 MB it returns **a single presigned PUT**. For larger files it runs `CreateMultipartUpload` and returns `uploadId` plus part URLs (10 MB parts, signed in batches).
2. The browser uploads with XHR (progress events), 3 files at a time, and retries a part up to 3×.
3. The browser captures a thumbnail and metadata (`<video>` → duration, width × height, a frame at 1 s), then gets a presigned PUT for `…/{uuid}.jpg`.
4. `POST /api/uploads/:id/complete` (with the part ETags for multipart) → server completes the upload, `HEAD`s the object, checks the size, stores the metadata, and sets UPLOADED. It also sets `public_video_url = ${R2_PUBLIC_BASE_URL}/${key}`.
5. Abandoned PENDING uploads older than 24 h are aborted and deleted by housekeeping.
6. R2 bucket CORS allows `PUT` from the app origin with the `ETag` header exposed (documented in CLOUDFLARE_R2_SETUP.md).

## 10. API surface (all under `/api`, JSON, Zod-validated)

```
auth:      POST login, POST logout, GET me
videos:    GET list (q, sort, status, page), GET :id, PATCH :id (title, caption), DELETE :id, POST bulk-delete
uploads:   POST init, POST :id/parts (more part URLs), POST :id/complete, POST :id/abort
schedule:  POST preview, POST commit, POST activate, POST swap {a,b}, PATCH posts/:id/reschedule,
           POST posts/bulk-reschedule, POST posts/:id/unschedule
posts:     GET list (status, from, to), GET :id (with logs), POST :id/pause|resume|retry|mark-published
dashboard: GET summary
instagram: GET status, GET connect (302 to Meta), GET callback, POST test, POST refresh, POST disconnect
settings:  GET, PATCH; POST test/{db|r2|instagram|video-url}; GET health (scheduler)
notifications: GET list, POST :id/read, POST read-all
```
