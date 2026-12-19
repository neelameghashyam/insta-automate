# Local development setup

This gets the app running on your machine. It talks to a **real** Neon database and R2 bucket (free tiers). The in-process test database is only used by `npm test`.

## 1. Prerequisites

- **Node.js 22+** and npm 10+ (`node -v`). The repo includes `.nvmrc`.
- A free **Cloudflare** account (Workers, R2, KV).
- A free **Neon** account.
- Git.

Docker, pnpm and a local PostgreSQL are **not** needed.

## 2. Install

```bash
git clone <your repo url> insta-automate
cd insta-automate
npm install
```

## 3. Create the services

Do these once. Each guide stands on its own:

1. Database: [DATABASE_SETUP.md](DATABASE_SETUP.md). You get `DATABASE_URL`.
2. Storage: [CLOUDFLARE_R2_SETUP.md](CLOUDFLARE_R2_SETUP.md). You get the R2 keys, the bucket and the public domain. Add `http://localhost:5173` and `http://localhost:8787` to the bucket's CORS origins for development.
3. Instagram (needed only to connect and publish): [INSTAGRAM_SETUP.md](INSTAGRAM_SETUP.md).

## 4. Local secrets

```bash
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
npm run hash-password          # type your password; paste the output into OWNER_PASSWORD_HASH
npm run gen-key                # paste into TOKEN_ENCRYPTION_KEY
```

Fill in the rest of `apps/worker/.dev.vars` (see [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md)). The file is git-ignored.

> Use a **separate Neon branch** (for example `dev`) for development, so local experiments never touch production data.

## 5. Database

```bash
npm run db:migrate             # creates all tables (safe to re-run)
npm run db:seed                # creates the owner row (optional: sign-in also creates it)
npm run db:seed -- --samples   # optional: 5 fake library rows for UI work (they can never be scheduled)
```

## 6. Run

Two terminals:

```bash
npm run dev        # Worker + API on http://localhost:8787 (wrangler dev, with local KV)
npm run dev:web    # React app on http://localhost:5173, /api proxied to :8787
```

Open http://localhost:5173 and sign in with `OWNER_EMAIL` and your password.

`APP_ORIGIN` in `.dev.vars` must match the address in the browser bar. Use `http://localhost:5173` with Vite. To use the Worker's own asset serving instead, run `npm run build` and open `http://localhost:8787` with `APP_ORIGIN=http://localhost:8787`.

### Running the scheduler locally

`wrangler dev` does not fire cron triggers on its own. Either:

- click **Settings → Scheduler health → Run now** (same code path as the cron), or
- run `npm run dev:cron -w apps/worker` and open `http://localhost:8787/cdn-cgi/handler/scheduled?cron=*+*+*+*+*` (older Wrangler versions: `/__scheduled?cron=...`).

> Instagram must be able to download the video from `R2_PUBLIC_BASE_URL`, so real publishing works only with a real public R2 domain, even locally.

## 7. Tests and checks

```bash
npm test           # ~200 tests: shared logic, Worker (in-process PGlite Postgres, fake Instagram/R2), React pages
npm run typecheck
npm run lint
```

The tests never call Instagram, R2 or Neon, and **never publish anything**.
