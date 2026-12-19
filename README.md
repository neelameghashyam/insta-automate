# Reels Scheduler

A private web app that uploads ready-made Instagram Reels to Cloudflare R2, schedules them, and publishes them automatically through the **official Instagram API**, even when your computer is off.

- **Video library**: drag-and-drop bulk upload (large files use resumable multipart uploads), search, sort, preview, captions, storage meter.
- **Caption import from Excel**: fill a sheet with `filename`, `caption`, `hashtags` (and optional `title`) columns; rows are matched to uploaded Reels by file name, checked against Instagram limits (2,200 characters, 30 hashtags) and applied in one go. A template with your file names can be downloaded from the Library.
- **Scheduling**: daily, weekly or custom rules in any timezone (DST-safe), with a review step where you can drag, swap or edit individual slots before saving.
- **Calendar**: month, week and day views; drag a Reel to another day to reschedule it.
- **Queue and history**: pause, resume, reschedule, publish now, retry and bulk actions, with an activity log for each Reel.
- **Dashboard and notifications**: counts, next Reel, failures, storage and scheduler health.
- **Unattended publishing**: a Cloudflare Cron Trigger runs every minute. A duplicate-safe, resumable publishing pipeline never posts the same Reel twice on its own.

Everything runs on free tiers: Cloudflare Workers, R2 and KV, plus Neon PostgreSQL. See [docs/COSTS.md](docs/COSTS.md).

> **Status:** the code, tests and the Instagram integration (against Meta's documented API) are complete. **Real publishing is not verified yet.** It is confirmed only once you do the first authorized test post described in [docs/INSTAGRAM_SETUP.md](docs/INSTAGRAM_SETUP.md#7-first-real-test-post).

## How it fits together

```
 Browser (React SPA)                         Cloudflare
 ───────────────────                         ─────────────────────────────────────────────
  Library / Schedule / Calendar ──/api──▶  Worker (Hono API) ──▶ Neon PostgreSQL
        │                                    │   ▲                       ▲
        │ presigned PUT (video bytes)        │   │ KV gate               │ only when work is due
        ▼                                    ▼   │                       │
  R2 bucket ◀── public custom domain ◀── Instagram fetches video_url    Cron Trigger (every minute)
                                             │
                                             └──▶ graph.instagram.com (container → status → publish)
```

Video bytes go straight from the browser to R2; they never pass through the Worker. Instagram tokens are encrypted in the database and never reach the browser.

## Quick start (local)

```bash
npm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # fill in: see docs/SETUP.md
npm run hash-password            # paste the output into OWNER_PASSWORD_HASH
npm run gen-key                  # paste into TOKEN_ENCRYPTION_KEY
npm run db:migrate
npm run dev                      # Worker + API on http://localhost:8787
npm run dev:web                  # (other terminal) React app on http://localhost:5173
```

## Scripts

| Command                                     | What it does                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run dev` / `npm run dev:web`           | Worker (wrangler dev) / Vite dev server with `/api` proxy              |
| `npm run build`                             | Type-check and build the React app into `apps/web/dist`                |
| `npm test`                                  | All tests (shared logic, Worker with in-process Postgres, React pages) |
| `npm run typecheck` / `npm run lint`        | TypeScript / ESLint                                                    |
| `npm run db:migrate` / `npm run db:seed`    | Apply SQL migrations / create the owner row                            |
| `npm run hash-password` / `npm run gen-key` | Generate `OWNER_PASSWORD_HASH` / `TOKEN_ENCRYPTION_KEY`                |
| `npm run deploy`                            | Build the web app and `wrangler deploy` the Worker                     |

## Documentation

| Doc                                                    |                                                    |
| ------------------------------------------------------ | -------------------------------------------------- |
| [SETUP](docs/SETUP.md)                                 | Local development from zero                        |
| [DEPLOYMENT](docs/DEPLOYMENT.md)                       | Deploy to Cloudflare, step by step                 |
| [INSTAGRAM_SETUP](docs/INSTAGRAM_SETUP.md)             | Meta app, permissions, connecting, first test post |
| [CLOUDFLARE_R2_SETUP](docs/CLOUDFLARE_R2_SETUP.md)     | Bucket, API token, CORS, public custom domain      |
| [DATABASE_SETUP](docs/DATABASE_SETUP.md)               | Neon project, migrations, backups                  |
| [ENVIRONMENT_VARIABLES](docs/ENVIRONMENT_VARIABLES.md) | Every variable and secret                          |
| [ARCHITECTURE](docs/ARCHITECTURE.md)                   | Design, scheduler, state machine, security         |
| [TROUBLESHOOTING](docs/TROUBLESHOOTING.md)             | Common problems and fixes                          |
| [COSTS](docs/COSTS.md)                                 | Free-tier budget and limits                        |
| [MANUAL_CHECKLIST](docs/MANUAL_CHECKLIST.md)           | Everything you have to do by hand, in order        |

## Repository layout

```
packages/shared   Types, Zod schemas, state machine, timezone + schedule generation (used by both apps)
apps/worker       Cloudflare Worker: API, auth, R2, Instagram client, scheduler, migrations, tests
apps/web          React + Vite + Tailwind app and its tests
docs/             Guides (this list)
```
