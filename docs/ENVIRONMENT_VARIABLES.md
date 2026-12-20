# Environment variables

All configuration belongs to the **Worker**. The React app has **no** environment variables and no build-time secrets: it calls the same-origin `/api`. Nothing below is ever sent to the browser. **Settings → Integrations** shows only whether each value is set.

| Where      | Local development                   | Production                                            |
| ---------- | ----------------------------------- | ----------------------------------------------------- |
| Secrets    | `apps/worker/.dev.vars`             | `npx wrangler secret put NAME` (run in `apps/worker`) |
| Plain vars | `apps/worker/.dev.vars` (overrides) | `"vars"` in `apps/worker/wrangler.jsonc`              |
| Bindings   | `wrangler.jsonc` (local simulators) | `wrangler.jsonc`                                      |

A full placeholder list is in [`/.env.example`](../.env.example).

## Secrets

| Name                   | Required   | Description                                                                                                                                  | How to get it                                 |
| ---------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `DATABASE_URL`         | yes        | Neon **pooled** connection string, `postgresql://…-pooler…/neondb?sslmode=require`                                                           | [DATABASE_SETUP](DATABASE_SETUP.md)           |
| `R2_ACCOUNT_ID`        | yes        | Cloudflare account ID (used for the S3 endpoint `https://<id>.r2.cloudflarestorage.com`)                                                     | Dashboard → R2 → Overview (right side)        |
| `R2_ACCESS_KEY_ID`     | yes        | R2 API token access key (Object Read & Write, this bucket only)                                                                              | [CLOUDFLARE_R2_SETUP](CLOUDFLARE_R2_SETUP.md) |
| `R2_SECRET_ACCESS_KEY` | yes        | Its secret                                                                                                                                   | same                                          |
| `IG_APP_ID`            | to publish | Meta **App ID** (App settings → Basic). Used with the Unified Login configuration                                                            | [INSTAGRAM_SETUP](INSTAGRAM_SETUP.md)         |
| `IG_APP_SECRET`        | to publish | Meta **App secret** (App settings → Basic → Show)                                                                                            | same                                          |
| `TOKEN_ENCRYPTION_KEY` | to publish | 32 random bytes, base64. AES-256-GCM key for Instagram tokens at rest. **Changing it makes stored tokens unreadable** (reconnect Instagram). | `npm run gen-key`                             |
| `OWNER_EMAIL`          | yes        | The only account that can sign in                                                                                                            | your email                                    |
| `OWNER_PASSWORD_HASH`  | yes        | `pbkdf2$sha256$100000$<salt>$<hash>`                                                                                                         | `npm run hash-password`                       |

## Plain variables

| Name                 | Default              | Description                                                                                                                                                                              |
| -------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ORIGIN`         | (none)               | Exact origin the app is served from, no trailing slash, e.g. `https://reels.example.com`. Used for the CSRF origin check and the OAuth redirect URI `APP_ORIGIN/api/instagram/callback`. |
| `R2_PUBLIC_BASE_URL` | (none)               | Public **custom domain** of the bucket, e.g. `https://media.example.com`. Instagram downloads each video from here. `r2.dev` URLs are rate-limited and not suitable.                     |
| `R2_BUCKET_NAME`     | `reels`              | Must match `r2_buckets[0].bucket_name`.                                                                                                                                                  |
| `IG_GRAPH_VERSION`   | `v27.0`              | Graph API version, as shown in your Meta app dashboard.                                                                                                                                  |
| `IG_LOGIN_CONFIG_ID` | (none)               | ID of the Facebook Login for Business configuration created under _API setup with Unified Login_. Not a secret.                                                                          |
| `MAX_UPLOAD_BYTES`   | `314572800` (300 MB) | Largest upload accepted.                                                                                                                                                                 |
| `TICK_BUDGET_MS`     | `25000`              | Wall-clock budget for one scheduler run.                                                                                                                                                 |
| `ENVIRONMENT`        | `production`         | Informational.                                                                                                                                                                           |

## Bindings (`wrangler.jsonc`)

| Binding        | Type          | Notes                                                                                               |
| -------------- | ------------- | --------------------------------------------------------------------------------------------------- |
| `REELS_BUCKET` | R2 bucket     | `bucket_name` = your bucket                                                                         |
| `SCHED_KV`     | KV namespace  | Replace `REPLACE_WITH_KV_NAMESPACE_ID` with the id from `npx wrangler kv namespace create SCHED_KV` |
| `ASSETS`       | Static assets | `apps/web/dist`, SPA fallback                                                                       |

## Rotating secrets

- **Password**: run `npm run hash-password`, then `wrangler secret put OWNER_PASSWORD_HASH`. Existing sessions keep working until they expire; to end them, delete the rows from `sessions`.
- **R2 keys**: create a new token, put both secrets, then delete the old token.
- **Instagram app secret**: reset it in Meta, then `wrangler secret put IG_APP_SECRET`. Stored user tokens stay valid.
- **TOKEN_ENCRYPTION_KEY**: put the new key, then **Settings → Instagram → Reconnect**. Old encrypted tokens can no longer be read.
