# Deployment (Cloudflare Workers)

Everything (the React app, the API and the cron publisher) deploys as **one Worker**. After this you can close your browser and turn off your computer; publishing keeps running on Cloudflare.

## 0. Before you start

- Services created: [DATABASE_SETUP](DATABASE_SETUP.md), [CLOUDFLARE_R2_SETUP](CLOUDFLARE_R2_SETUP.md).
- Decide the app's address. Either:
  - the free `https://reels-automation.<your-subdomain>.workers.dev`, or
  - a custom domain such as `https://reels.example.com` (recommended; the domain must be on Cloudflare).

## 1. Log in to Cloudflare

```bash
cd apps/worker
npx wrangler login
npx wrangler whoami
```

## 2. Create the KV namespace

```bash
npx wrangler kv namespace create SCHED_KV
```

Copy the printed `id` into `apps/worker/wrangler.jsonc` in place of `REPLACE_WITH_KV_NAMESPACE_ID`.

## 3. Set plain variables in `apps/worker/wrangler.jsonc`

```jsonc
"vars": {
  "APP_ORIGIN": "https://reels.example.com",          // exact address of the app, no trailing slash
  "R2_PUBLIC_BASE_URL": "https://media.example.com",  // bucket custom domain
  "R2_BUCKET_NAME": "reels",
  "IG_GRAPH_VERSION": "v27.0",
  "IG_LOGIN_CONFIG_ID": "1234567890",              // Unified Login configuration ID
  ...
}
```

Also check `r2_buckets[0].bucket_name`.

## 4. Set secrets

Run each command and paste the value when prompted. Values never touch your shell history or the repo.

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put IG_APP_ID
npx wrangler secret put IG_APP_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY    # npm run gen-key
npx wrangler secret put OWNER_EMAIL
npx wrangler secret put OWNER_PASSWORD_HASH     # npm run hash-password
```

If `wrangler secret put` says the Worker doesn't exist yet, do step 6 first, then come back.

## 5. Migrate the production database

From the repo root:

```bash
DATABASE_URL='postgresql://…production pooled url…' npm run db:migrate
```

(PowerShell: `$env:DATABASE_URL='…'; npm run db:migrate`)

## 6. Build and deploy

```bash
cd ../..            # repo root
npm test            # optional but recommended
npm run deploy      # builds apps/web, then wrangler deploy
```

Wrangler prints the Worker URL. The cron trigger (`* * * * *`) is registered automatically.

## 7. Custom domain (optional)

Dashboard → Workers & Pages → `reels-automation` → **Settings → Domains & Routes → Add → Custom domain** → `reels.example.com`. Then make sure `APP_ORIGIN` matches it exactly and redeploy.

## 8. After the first deploy

1. Open the app and sign in.
2. **Settings → Integrations**: test the Database and R2.
3. Add the app's origin to the R2 bucket **CORS** policy if you haven't ([CLOUDFLARE_R2_SETUP](CLOUDFLARE_R2_SETUP.md#3-cors-required-for-browser-uploads)).
4. Set the Meta redirect URI to `APP_ORIGIN/api/instagram/callback` and connect Instagram ([INSTAGRAM_SETUP](INSTAGRAM_SETUP.md)).
5. Upload one short Reel and do the **first real test post** ([INSTAGRAM_SETUP §7](INSTAGRAM_SETUP.md#7-first-real-test-post)).
6. Turn on **automatic publishing** (Dashboard or Settings).
7. Within a few minutes **Settings → Scheduler health** should show a recent run. If nothing is due it may show the last hourly run, which is normal.

## Updating

```bash
git pull
npm install
npm run db:migrate   # if new migrations were added
npm run deploy
```

Deploys are atomic, and in-flight publishes are safe: each stage is persisted, so the next tick on the new version resumes where the old one stopped.

## Logs and monitoring

- `npx wrangler tail` (in `apps/worker`) streams live logs. Scheduler runs log one JSON line when they do work.
- Dashboard → Workers → `reels-automation` → **Logs** (observability is enabled in `wrangler.jsonc`).
- Cron history: Worker → **Settings → Triggers → Cron events**.

## Rollback

Dashboard → Worker → **Deployments** → choose an earlier version → **Rollback**, or `npx wrangler rollback`. Database migrations only ever add things; roll back the code, not the schema.
