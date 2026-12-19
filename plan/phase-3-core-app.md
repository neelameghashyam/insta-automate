# Phase 3 — Core Application

**Exit criteria:** with a real R2 bucket and a Neon branch, you can log in, bulk-upload MP4s with progress, see them in the library, build a schedule in all 3 modes, preview it, commit it, and see it on the calendar and in the queue. Nothing publishes yet.

## 3.1 Design system (do this first)
- Tokens in Tailwind CSS variables: neutral zinc/stone base, **one accent** (a restrained magenta-to-orange, used for primary actions and the progress bar only), plus semantic status colours:
  Draft = slate, Scheduled = blue, Paused = amber, Processing = violet (pulsing dot), Published = green, Failed = red, Cancelled = grey strikethrough.
- Type scale (Inter or Geist), 4-px spacing grid, radius scale, light and dark mode.
- Shared components: `StatusBadge`, `StatCard`, `EmptyState` (illustration-free: icon + one sentence + one action), `PageHeader`, `ConfirmDialog`, `VideoThumb` (with duration overlay), `DateTimeText` (always shows the timezone), `ErrorState`, skeletons.
- Motion: 150–200 ms ease-out transitions, respects `prefers-reduced-motion`.
- **Done when:** a `/dev/components` page (dev builds only) shows every component in every state.

## 3.2 Authentication
- Backend: login, logout, me, sessions table, cookie, CSRF middleware, login rate limit (5 per 15 min per IP), session expiry (30 days, sliding).
- Frontend: `/login` page and a route guard.
- **Done when:** tests cover wrong password, rate limit, missing CSRF (403), and an expired session (401).

## 3.3 R2 integration (backend)
- `r2/presign.ts` (aws4fetch, PUT and multipart part URLs), `r2/keys.ts` (`instagram-reels/{yyyy}/{mm}/{uuid}.mp4`, `.jpg` thumbnail), `r2/service.ts` (head, delete, abort multipart through the binding or S3 API).
- Endpoints: `uploads/init`, `uploads/:id/parts`, `uploads/:id/complete`, `uploads/:id/abort`.
- Validation: `video/mp4` (or `quicktime`) only, `size ≤ MAX_UPLOAD_BYTES`, enough storage headroom, filename sanitized for display (strip paths and control characters, max 200 characters).
- **Done when:** unit tests check the key format, that secrets never appear in responses, size rejection, and the multipart complete flow (mocked S3).

## 3.4 Video library (frontend)
- Drag-and-drop zone plus file picker (multiple). Client-side checks: type, size, and spec warnings (duration, aspect ratio).
- Upload manager: queue with 3 at a time, progress per file, retry or cancel per file, overall progress, upload continues while you move between pages (state kept in a context store).
- Metadata and thumbnail capture in the browser before `complete`.
- Library grid/table toggle: thumbnail, title, filename, size, duration, resolution, uploaded date, status. Search (debounced, server-side), sort (filename, date, status), multi-select with a bulk action bar (schedule selected, delete selected).
- Preview dialog (`<video>` from the public URL). Edit title and caption (RHF + Zod), with a caption length counter (2,200 characters, verify).
- Delete: confirmation dialog, blocked or disabled if published or currently processing. Active schedules are cancelled first, after a warning.
- Storage meter: `used / limit`, amber at 80%, red at 95%.
- **Done when:** frontend tests for bulk selection and the progress UI pass, and a manual upload of 3 real files to R2 succeeds.

## 3.5 Scheduling engine (shared + backend)
- Implement `schedule.ts` generators (02 §8) with DST handling. **Write tests first**: Asia/Kolkata (no DST), America/New_York across the March and November transitions, Europe/London, leap day, start date today with time already passed.
- Endpoints: `schedule/preview` (pure), `schedule/commit` (transaction, duplicate check against the active unique index, returns any conflicts), `activate` (all or selected DRAFT → SCHEDULED), `swap`, `posts/:id/reschedule`, `bulk-reschedule` (shift by N days, or regenerate from a date), `unschedule` (→ CANCELLED, keeps the row for history).
- All mutations go through `assertTransition` and write `publishing_logs` rows.
- **Done when:** schedule tests pass, and concurrent commits of the same video produce one active post and one conflict response.

## 3.6 Scheduling page (frontend) — keep it to 3 steps
1. **Pick videos**: defaults to all unscheduled videos in library order (sortable: filename, upload date, drag order).
2. **Choose a rule**: tabs Daily / Weekly / Custom. Start date, time, interval, timezone (searchable, default Asia/Kolkata).
3. **Review**: table of `#, thumbnail, title, local date and time, weekday` with inline edit (date and time picker), swap by dragging rows, remove a row, and warnings (past times, DST shifts, clashes). Buttons: **Save as draft** and **Save & activate**.
- **Done when:** frontend tests for schedule generation, custom date/time edits and swap pass.

## 3.7 Calendar
- Month, week and day views. Items show a thumbnail, time and status dot. Clicking opens a side sheet with details, caption preview, logs and actions.
- Drag to another day or time → `PATCH reschedule` with an optimistic update and rollback plus a toast on conflict. Only DRAFT, SCHEDULED or PAUSED items can be dragged.
- Status legend. Timezone shown in the header.
- **Done when:** a calendar rendering test (fixed clock, items placed on the correct local day across a timezone boundary) passes.

## 3.8 Queue and history
- Queue: tabs Upcoming, Processing, Failed, Paused, Published (recent). Row actions: pause, resume, reschedule, retry (only when `canRetry`), details. AMBIGUOUS failures show the "Verify" flow.
- History: server-paginated table with filters (status, date range) and permalink links.
- **Done when:** status update tests (mocked API) pass.

## 3.9 Dashboard
- Counts (total, unscheduled, scheduled, published, failed), progress bar (`published / total`), "Next Reel" card (thumbnail, title, local date and time, countdown), recent activity (last 10 logs), quick actions (Upload, Create schedule, Calendar, **Pause/Resume publishing**, with a confirmation).
- Banners: Instagram not connected or invalid, publishing paused, scheduler stalled, storage low.
- **Done when:** the empty state guides a first-time user through upload, schedule, connect and activate.

## 3.10 Settings (non-Instagram parts) and notifications
- Defaults form (timezone, time, interval, caption mode and template, share_to_feed, delete-after-publish, storage limit).
- Status cards for DB, R2 and the scheduler (last tick, next expected tick), each with a **Test** button.
- Notifications: bell with unread count, dropdown list, mark read. Polled every 60 s by TanStack Query.
- **Done when:** no secret value is ever displayed (only "configured ✓" or "missing").

## 3.11 Commit per sub-step (`feat(library): …`, etc.)
