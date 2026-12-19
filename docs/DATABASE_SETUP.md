# Database setup (Neon PostgreSQL, free tier)

## 1. Create the project

1. Sign up at https://neon.com and create a project (PostgreSQL 16 or newer, a region near your Cloudflare users).
2. **Connect** → choose **Pooled connection** → copy the connection string. It contains `-pooler` in the host. This is `DATABASE_URL`.
3. Optional but recommended: create a `dev` branch and use its connection string in `apps/worker/.dev.vars`.

## 2. Create the tables

```bash
DATABASE_URL='postgresql://…' npm run db:migrate
# or rely on apps/worker/.dev.vars
npm run db:migrate
```

Migrations live in `apps/worker/migrations/*.sql`, run in order inside a transaction, and are recorded in `schema_migrations`. Re-running is safe.

Tables: `users`, `sessions`, `oauth_states`, `instagram_accounts`, `videos`, `scheduled_posts`, `publishing_logs`, `scheduler_runs`, `notifications`, `application_settings`, `rate_limits`. See [ARCHITECTURE.md](ARCHITECTURE.md#data-model).

## 3. Why the app rarely wakes the database

Neon Free includes **100 compute-hours a month** and suspends the project when they run out. A database queried every minute would never scale to zero and would use about 180 CU-h. So the per-minute cron first reads a tiny **Workers KV** key (`sched:next_wake_at`) and only connects to Postgres when:

- a Reel is due (or within the next minute),
- a publish is in progress (Instagram is still processing),
- or once an hour, for housekeeping (token refresh, cleanup, alerts).

Opening the app in your browser naturally wakes the database too. Expect roughly 15 to 30 CU-h a month.

## 4. Backups

The Neon free tier keeps a short point-in-time history. For your own copy:

```bash
pg_dump "$DATABASE_URL" --no-owner --format=custom -f reels-backup.dump
```

(`pg_dump` comes with any PostgreSQL client install.) Video files are in R2, not in the database.

## 5. Useful queries

```sql
-- What is scheduled next
SELECT p.scheduled_at_utc, p.status, v.title FROM scheduled_posts p JOIN videos v ON v.id = p.video_id
 WHERE p.status IN ('SCHEDULED','PROCESSING') ORDER BY 1 LIMIT 10;

-- Recent scheduler runs
SELECT started_at, outcome, claimed, published, failed, error_message FROM scheduler_runs ORDER BY started_at DESC LIMIT 20;

-- Sign out every session
DELETE FROM sessions;
```
