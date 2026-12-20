# Manual checklist

Everything here needs your accounts, credentials or a decision, so the code can't do it for you. Work top to bottom; each item links to the detailed guide.

## A. Accounts (once)

- [ ] Cloudflare account (free). A domain on Cloudflare DNS is recommended for the R2 public domain and the app address. Registering a domain is the only likely cost.
- [ ] Neon account and project. Copy the **pooled** connection string. Optionally create a `dev` branch. → [DATABASE_SETUP](DATABASE_SETUP.md)
- [ ] Switch your Instagram account to **Professional** (Business or Creator).
- [ ] Meta developer account at developers.facebook.com.

## B. Storage → [CLOUDFLARE_R2_SETUP](CLOUDFLARE_R2_SETUP.md)

- [ ] Create the R2 bucket `reels`. Cloudflare may ask for a payment method to enable R2, even on the free tier.
- [ ] Connect a custom domain to it (e.g. `media.<domain>`) and wait for **Active**.
- [ ] Paste the CORS JSON with your app origin(s), including `ExposeHeaders: ["ETag"]`.
- [ ] Create an R2 API token (Object Read & Write, this bucket only). Copy the Access Key ID and Secret, and note your Account ID.
- [ ] Optional: lifecycle rule "abort incomplete multipart uploads after 1 day".

## C. Instagram app → [INSTAGRAM_SETUP](INSTAGRAM_SETUP.md)

- [ ] Create the Meta app (use case: manage content on Instagram), owned by a business portfolio → **API setup with Unified Login**.
- [ ] **Create new configuration** (system-user token, expiry Never, Instagram account asset, includes `instagram_content_publish`); copy its ID to `IG_LOGIN_CONFIG_ID`.
- [ ] Register the redirect URL `https://<app address>/api/instagram/callback`.
- [ ] Copy the Meta **App ID** and **App secret** (App settings → Basic) to `IG_APP_ID` / `IG_APP_SECRET`.
- [ ] Add your account as **Instagram Tester** and accept the invite on instagram.com.

## D. Deploy → [DEPLOYMENT](DEPLOYMENT.md)

- [ ] `npx wrangler login`
- [ ] `npx wrangler kv namespace create SCHED_KV`, then put the id into `apps/worker/wrangler.jsonc`.
- [ ] Set `APP_ORIGIN` and `R2_PUBLIC_BASE_URL` in `wrangler.jsonc`.
- [ ] `npm run hash-password` and `npm run gen-key`.
- [ ] `wrangler secret put` × 9 (see [ENVIRONMENT_VARIABLES](ENVIRONMENT_VARIABLES.md)).
- [ ] `npm run db:migrate` against the production database.
- [ ] `npm run deploy`. Optionally attach a custom domain to the Worker; `APP_ORIGIN` must match it.

## E. Verify (in the app)

- [ ] Sign in.
- [ ] Settings → Integrations: **Database → Test** and **R2 → Test** both green.
- [ ] Settings → Instagram: **Connect**, then **Test connection**.
- [ ] Upload one short test Reel. Run **"Can Instagram download a video?" → Check**: _Reachable_.
- [ ] **First real test post**: Queue → Publish now → type PUBLISH → it appears in History with a working Instagram link. → [INSTAGRAM_SETUP §7](INSTAGRAM_SETUP.md#7-first-real-test-post)
- [ ] Turn on **automatic publishing**.
- [ ] Unattended check: schedule a second test Reel 5 to 10 minutes ahead, **close the browser**, and confirm it was published.

## F. Go

- [ ] Upload your Reels (drag the whole folder in).
- [ ] Schedule → select all → Daily (or Weekly) → review → **Save & activate**.
- [ ] Check the Calendar.

## Ongoing

- [ ] Glance at the Dashboard now and then. Notifications flag failures, reconnects and storage.
- [ ] If Instagram shows **Needs reconnecting**, click Reconnect. Tokens refresh automatically otherwise.
- [ ] Watch the storage meter. Turn on "delete from R2 after publish" if you're near 10 GB.
- [ ] Re-check the free-tier limits once in a while ([COSTS](COSTS.md)).
