# 01 — Requirements Analysis

## 1. What the brief really is

A **single-user scheduling and publishing tool**: upload about 100 finished MP4 Reels to R2, give each one a time slot, and have a server-side cron publish them to Instagram through the official Graph API. Your browser and computer don't need to be on. Everything else (dashboard, calendar, queue, history, notifications) exists to **observe and adjust** that pipeline.

**The critical path, in priority order:**
1. Scheduler correctness: never double-post, never silently skip, and recover from interruptions.
2. Instagram publishing through the official API (container → status → publish).
3. R2 upload and public delivery that Meta can fetch.
4. Scheduling UI (daily, custom, or weekly) with correct timezones.
5. Everything else.

## 2. Functional requirements (condensed)

| Area | Must have |
|---|---|
| Auth | Secure dashboard login and sessions, CSRF protection, rate limiting |
| Instagram | OAuth connect and callback, encrypted token storage, account info, validity check, refresh, disconnect |
| R2 | Presigned PUT or multipart from the browser, sanitized keys `instagram-reels/{yyyy}/{mm}/{uuid}.mp4`, public custom-domain URL, delete, storage usage with configurable limit and warning, URL accessibility check |
| Library | Drag-and-drop bulk upload, progress per file, thumbnails, metadata (name, size, duration, width × height, date), preview, search, sort, multi-select, edit title and caption, delete if not published |
| Scheduling | Mode 1 daily fixed time; Mode 2 custom per Reel; Mode 3 weekly time table. Start date, timezone (default Asia/Kolkata), preview before saving, edit slot, swap, move, bulk reschedule, unschedule, duplicate prevention, keep history |
| Calendar | Month, week and day views, status colours (Draft, Scheduled, Publishing, Published, Failed, Paused), click for details, drag to reschedule with server validation |
| Queue | Upcoming, processing, published, failed and paused jobs. Pause, resume, reschedule, retry when safe, details |
| History | Every attempt: media ID, permalink, scheduled vs actual time, status, error, attempt count. Filters for status and date range |
| Dashboard | Counts, progress bar, next Reel (thumbnail, title, time), recent activity, quick actions including **global pause** |
| Settings | Integration status and tests, defaults (timezone, time, interval, caption), scheduler health (last and next run), storage |
| Notifications | In-app: success, failure, authorization expired, low storage, scheduler problems. No paid email |
| Docs | 9 markdown files (see Phase 7) and `.env.example` |
| Tests | Frontend, backend and scheduler suites, with Instagram and R2 mocked. No real posts in tests |

## 3. Explicit non-goals and prohibitions

- No AI generation, video editing, or multi-account social media management.
- No browser automation, Selenium or Playwright for Instagram, no unofficial APIs, no password or cookie login.
- No Redis, BullMQ, paid queues or VPS. No Google Drive, Firebase, S3 or other storage.
- No fake or simulated publishing and no hardcoded API responses in production code.
- No secrets in the frontend, localStorage, or committed `.env` files.
- Don't claim publishing works until a **real authorized test post** has succeeded.

## 4. Gaps and contradictions in the brief (with resolutions)

| # | Issue | Resolution |
|---|---|---|
| G1 | The state list mixes **video** states (DRAFT/UPLOADED) with **post** states | Split them. `videos.upload_status` = PENDING, UPLOADED or FAILED. `scheduled_posts.status` = DRAFT, SCHEDULED, PAUSED, PROCESSING, PUBLISHED, FAILED or CANCELLED. A video counts as "unscheduled" when it has no active post |
| G2 | "Activate the schedule" isn't defined | Generated slots are saved as **DRAFT**. **Activate** turns DRAFT into SCHEDULED. A global `publishing_enabled` setting is the master pause switch |
| G3 | PROCESSING needs sub-stages to be resumable | Add `publish_stage` (CLAIMED, CONTAINER_CREATED, PUBLISH_REQUESTED) plus `ig_container_id` and `attempt_id` |
| G4 | "Ambiguous outcome" has no state | FAILED with `failure_kind = AMBIGUOUS`. Automatic retry is blocked and the UI shows "Verify on Instagram, then mark as published or retry" |
| G5 | Pages frontend and Worker API on different origins would break cookie auth | Serve the SPA from the **same Worker** (Workers Static Assets) |
| G6 | `users` table in a single-user app | Keep it (single row) so foreign keys and future-proofing stay clean. Login uses the owner password secret |
| G7 | The brief assumes R2 stays within the free tier | 100 large Reels can exceed 10 GB. Add an **optional "delete from R2 after publish"** setting (off by default), and compute storage usage from the DB |
| G8 | A free custom domain is assumed | Not free. Flag it in the README open questions and the cost doc |
| G9 | Drag-and-drop on the calendar is "optional if safe" | Implement it through the same validated `PATCH /posts/:id/reschedule` endpoint, with an optimistic update and rollback on conflict |
| G10 | Thumbnails: where do they come from? | Captured in the browser (a `<video>` frame drawn to a canvas, saved as JPEG) and uploaded to R2 beside the video. Optionally sent as the Reel `cover_url` too |

## 5. Main risks

| Risk | Impact | Mitigation |
|---|---|---|
| Meta API or auth details change, or dev-mode limits | Publishing blocked | Phase 1 verification step. Graph API version kept in config. Early "spike" test publish in Phase 4 |
| Worker free-plan **10 ms CPU** limit | Cron or crypto timeouts | Spend I/O time rather than CPU. AES-GCM through WebCrypto is cheap. Keep password hashing cheap enough or use Access. Measure in Phase 6 |
| Cron delay or skipped ticks | Late posts | Posts are published within about 1–3 minutes of the slot, never early. Health widget shows the last tick |
| Double publish after a crash between `media_publish` and the DB write | Duplicate Reel | Store the container ID **before** publishing. Reconcile through the container's `status_code` (`PUBLISHED`). Never re-publish while the state is uncertain |
| Video fails Meta's spec (codec, aspect ratio, size, duration) | Processing ERROR | Check metadata on upload (duration, resolution, size) and show warnings. Store Meta's error text |
| Token expiry (60 days) | Silent stop | Refresh daily when under 15 days remain. Notification plus a dashboard banner when invalid |
| R2 storage above 10 GB | Small charge | Usage meter, warning at 80%, optional deletion after publishing |
