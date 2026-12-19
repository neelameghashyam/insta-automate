# Instagram Reel Automation — Implementation Plan

The original brief is broken into a set of ordered, checkable steps. Work through the files in order.
Each step has a **goal**, the **work**, and a **"done when"** check. Do not start a phase until the
previous phase's exit criteria are met.

| File | Purpose |
|---|---|
| [01-requirements-analysis.md](01-requirements-analysis.md) | What the brief actually asks for, what it rules out, and the gaps and risks in it |
| [02-architecture.md](02-architecture.md) | System design, technology decisions, scheduler/publishing design, state machine |
| [03-database-schema.md](03-database-schema.md) | Tables, constraints, indexes, migrations |
| [phase-1-analysis.md](phase-1-analysis.md) | Verify external facts (free tiers, Meta API), lock decisions |
| [phase-2-scaffolding.md](phase-2-scaffolding.md) | Monorepo, tooling, Worker, DB migrations, shared types |
| [phase-3-core-app.md](phase-3-core-app.md) | Auth, design system, dashboard, library + R2 uploads, scheduling, calendar, queue, history, settings |
| [phase-4-instagram.md](phase-4-instagram.md) | OAuth, token storage/refresh, Graph API publishing client |
| [phase-5-scheduler.md](phase-5-scheduler.md) | Cron Trigger, atomic claiming, resumable publish pipeline, recovery |
| [phase-6-testing-hardening.md](phase-6-testing-hardening.md) | Test suites, failure scenarios, concurrency, timezone, security pass |
| [phase-7-deployment-docs.md](phase-7-deployment-docs.md) | Production deploy, first real test publish, the 9 documentation files |
| [manual-setup-checklist.md](manual-setup-checklist.md) | Everything the owner must do by hand (accounts, DNS, Meta app, secrets) |

## Environment findings (2026-12-19)

- `C:\insta-automate` holds a git repo with one commit (`first commit`), a one-line `README.md`, and an empty `plan/`. There's no existing code to keep.
- Installed: Node **22.14.0**, npm **11.3.0**, git 2.47.
- Not installed: **pnpm**, **Docker**, **psql**, **Wrangler** (Wrangler becomes a dev dependency).
- No Docker means no local Postgres container. The plan instead uses **PGlite** (in-process Postgres) for fast tests, plus a **Neon dev branch** for integration and concurrency tests. Neon branches are free.

## Key decisions (details in 02-architecture.md)

1. **npm workspaces monorepo**: `apps/web` (React SPA), `apps/worker` (Cloudflare Worker), `packages/shared` (types, Zod schemas, schedule maths, state machine).
2. **One Worker serves everything.** It serves the SPA through Workers Static Assets, handles `/api/*` with Hono, and runs the `scheduled()` cron handler. Same origin means no CORS and simple first-party cookies. Cloudflare Pages remains a fallback. Both are free.
3. **Neon Postgres** through `@neondatabase/serverless`: HTTP for single queries, WebSocket `Pool` for transactions and `FOR UPDATE SKIP LOCKED`. Drizzle ORM with SQL migrations through drizzle-kit.
4. **Instagram API with Instagram Login** (graph.instagram.com, long-lived 60-day tokens that can be refreshed). It needs no Facebook Page. The app stays in development mode with the owner's account as tester, so no App Review is needed for personal use. *Verify this in Phase 1.*
5. **Resumable publishing.** Each cron tick moves a job forward one stage (claim → create container → poll status → publish → confirm). All state lives in Postgres. The Worker never sleeps waiting for Instagram.
6. **Single-user auth**: an owner password (hash in a secret), sessions in Postgres, HttpOnly cookie. Cloudflare Access can be added as an optional extra layer.

## Open questions for the owner (answer before Phase 2)

1. **Do you own a domain on Cloudflare DNS?** A public R2 custom domain is required: Meta must fetch the videos, and the `r2.dev` URL is rate-limited and not meant for production. A domain is the one likely unavoidable cost, roughly $10/year.
2. Is the Instagram account already a **Professional (Creator or Business)** account?
3. **Same caption for every Reel, or one per Reel?** Needed for the "default caption behaviour" setting. Options are a template with `{title}`, a per-video caption, or empty.
4. **Should Reels also appear in the main grid?** This is the `share_to_feed` default, on unless you say otherwise.
5. Rough **average file size** of the 100 Reels? 100 × 150 MB ≈ 15 GB is over R2's 10 GB free storage. See the cost note in 02-architecture.md.
