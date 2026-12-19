# Phase 7 — Deployment and Documentation

**Exit criteria:** production is live at `https://app.<domain>`, the cron is running, the 9 docs are complete, the final status report is delivered, and the first real scheduled Reel has published by itself.

## 7.1 Production infrastructure (mostly manual; see manual-setup-checklist.md)
1. Neon: production project, branch `main`, run `npm run db:migrate` + `db:seed` (no samples).
2. R2: bucket `reels`, custom domain `media.<domain>`, CORS rule, S3 API token (Object Read & Write, scoped to the bucket).
3. Worker: `wrangler secret put` for each secret in ENVIRONMENT_VARIABLES.md. Custom domain `app.<domain>`.
4. Meta: production redirect URI added. Tester accepted.
5. `npm run deploy` = build web → `wrangler deploy` (assets + worker + cron).

## 7.2 Smoke test in production
- Log in → Settings: DB ✓, R2 ✓, Instagram connect ✓, video URL check ✓.
- Upload 1 test video → schedule for now+5 min → activate → **close the browser** → confirm it was published and is in history.
- Only after this: mark "Instagram publishing verified" in the final report.

## 7.3 Bulk run
- Upload the 100 Reels (batches of about 20 for easier monitoring) → Daily mode, 20:00 Asia/Kolkata → review → activate.

## 7.4 Documentation (in `/docs`, linked from the root README)
| File | Covers (brief §16 items) |
|---|---|
| README.md | What it is, features, quick start, links (1, 2) |
| ARCHITECTURE.md | Diagram, components, scheduler design, state machine, failure handling |
| SETUP.md | Install deps, local dev with Wrangler + Neon branch, `.dev.vars`, running tests (1, 2, 3) |
| DEPLOYMENT.md | Worker deploy, cron config, custom domain, frontend (static assets) (8, 9, 10) |
| INSTAGRAM_SETUP.md | Professional account, Meta app, Instagram login product, tester, redirect URI, connecting in the app, token refresh (6, 7, 11) |
| CLOUDFLARE_R2_SETUP.md | Bucket, API token, custom domain + DNS, CORS JSON, why not r2.dev, cost (4, 5) |
| DATABASE_SETUP.md | Neon project, connection string, migrations, seed, backups and branches (3) |
| ENVIRONMENT_VARIABLES.md | Every var: name, secret or var, example placeholder, where used |
| TROUBLESHOOTING.md | Failed publish codes, AMBIGUOUS recovery, token expiry, stalled scheduler, upload CORS errors, storage full (14) |
| + USER_GUIDE section in README | Uploading 100 Reels, daily schedule, monitoring (12, 13, 14) |
| + COSTS.md | Free-tier table with verified numbers and dates, what triggers charges, cheapest fallback |

## 7.5 Planned environment variables (finalise in ENVIRONMENT_VARIABLES.md)
```
# Worker vars (wrangler.jsonc)
APP_ORIGIN=https://app.example.com
R2_PUBLIC_BASE_URL=https://media.example.com
R2_BUCKET_NAME=reels
IG_GRAPH_VERSION=v2X.0            # set from Phase 1 verification
MAX_UPLOAD_BYTES=314572800
TICK_BUDGET_MS=20000
# Worker secrets (wrangler secret put)
DATABASE_URL=postgresql://user:password@host/db?sslmode=require
R2_ACCOUNT_ID=xxxxxxxx
R2_ACCESS_KEY_ID=xxxxxxxx
R2_SECRET_ACCESS_KEY=xxxxxxxx
IG_APP_ID=xxxxxxxx
IG_APP_SECRET=xxxxxxxx
TOKEN_ENCRYPTION_KEY=base64-32-bytes
SESSION_SECRET=base64-32-bytes
OWNER_EMAIL=you@example.com
OWNER_PASSWORD_HASH=pbkdf2$...
```
`npm run hash-password` script generates `OWNER_PASSWORD_HASH`. `npm run gen-key` generates the base64 keys.

## 7.6 Final report (delivered at the end)
Three lists, as the brief requires:
1. **Implemented and tested**: everything covered by automated tests.
2. **Implemented, needs your credentials**: R2, Neon, Meta app, domain.
3. **Blocked by external approval or setup**: anything that depends on Meta (tester acceptance, possible App Review if dev mode turns out to be insufficient).
Plus the project tree and the manual checklist.
