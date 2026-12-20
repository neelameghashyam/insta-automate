# Research Notes (Phase 1.2 verification)

Checked 2026-12-19 against official documentation. Re-check before relying on any figure: free tiers change.

## Cloudflare Workers — https://developers.cloudflare.com/workers/platform/limits/

- Free: 100,000 requests/day (resets 00:00 UTC).
- Free: **10 ms CPU per HTTP request and per Cron Trigger**. Time spent waiting on `fetch()`, the DB socket or R2 is _not_ CPU time.
- Free: **50 external subrequests per invocation** (each redirect counts), 1,000 to internal services (R2, KV).
- Cron Triggers: **5 per account** on Free. Scheduled invocations have a 15-minute wall-clock limit.
- Consequences: (1) a tick may make at most ~45 outbound calls, so we budget about 6 Graph calls per job and claim ≤ 2 jobs per tick; (2) no CPU-heavy work in the Worker (thumbnails and metadata are done in the browser); (3) PBKDF2 is capped at 100k iterations by Workers anyway; we use 100k.

## Cloudflare R2 — https://developers.cloudflare.com/r2/pricing/

- Free (Standard storage only): **10 GB-month storage, 1M Class A, 10M Class B per month. Egress is free.**
- Class A = writes (PutObject, multipart ops). Class B = reads (GetObject, HeadObject). DeleteObject and AbortMultipartUpload are free.
- Above free: Class A $4.50/M, Class B $0.36/M, storage ≈ $0.015/GB-month.
- Presigned URLs are supported through the S3-compatible API. They should be billed as the underlying operation, but no source confirms this; check the R2 presigned URL docs.
- `r2.dev` public URLs are rate-limited and meant for development only. Use a **custom domain** for Meta.

## Neon — https://neon.com/docs/introduction/plans

- Free: **100 CU-hours/month per project, 1 GB storage per project**, 10 branches, 5 GB egress, scale-to-zero after 5 min idle.
- No overage billing on Free. When compute runs out, the project is **suspended until next month**.
- **Consequence:** a 0.25 CU compute woken every minute never scales to zero: 0.25 × 730 h ≈ 182 CU-h, which is over 100. **We must not query Postgres every minute.**
  → Decision: a Workers KV key `sched:next_wake_at` gates the cron (see ARCHITECTURE.md). The DB is touched only when work is due, a job is in flight, or for hourly housekeeping (24 short wakes/day ≈ 24 × 5 min × 0.25 CU ≈ 15 CU-h/month).
- Workers KV free tier (100k reads/day, 1k writes/day) covers 1,440 reads/day plus a few writes.

## Instagram Platform — https://developers.facebook.com/docs/instagram-platform/content-publishing/

- **Update Dec 2026:** new Meta apps only offer the **Instagram API with Unified Login** (Meta's recommended setup), host `graph.facebook.com`, Business Integration System User access token (configuration expiry "Never"). The app now uses it. Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/
  - Login: `https://www.facebook.com/dialog/oauth?client_id=<META_APP_ID>&config_id=<CONFIG_ID>&redirect_uri=…&response_type=code&state=…` (permissions come from the configuration; no `scope`).
  - Code exchange: `GET https://graph.facebook.com/v27.0/oauth/access_token?client_id&client_secret&redirect_uri&code` (Meta app ID/secret).
  - Account: `GET /me/assigned_instagram_accounts?fields=id,username`. Permissions: `instagram_basic`, `instagram_content_publish`.
  - Publishing endpoints below are the same, on `graph.facebook.com`.
- (Original plan) **Instagram API with Instagram Login** ("Business Login for Instagram"), host `graph.instagram.com`, Instagram User access token.
- Permissions: `instagram_business_basic`, `instagram_business_content_publish`.
- Reels: `POST /<IG_ID>/media` with `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, optional `cover_url` / `thumb_offset`.
- Container status: `GET /<CONTAINER_ID>?fields=status_code`, with values `EXPIRED | ERROR | FINISHED | IN_PROGRESS | PUBLISHED`.
- Publish: `POST /<IG_ID>/media_publish` with `creation_id=<CONTAINER_ID>`.
- Publishing limit: the docs give **both 100 and 50** posts per 24 h in different sections. We read the real value from `GET /<IG_ID>/content_publishing_limit?fields=quota_usage,config` at run time.
- **Reel video spec**: the docs disagree (60 s / 100 MB in one place, up to 15 min / 300 MB in the reels spec table). Both limits are configurable: `MAX_UPLOAD_BYTES` (default 300 MB) and a duration warning setting. Videos over 100 MB or 90 s get a _warning_, not a block.
- OAuth endpoints (verify in the dashboard when creating the app): authorize `https://www.instagram.com/oauth/authorize`, short-lived token `POST https://api.instagram.com/oauth/access_token`, long-lived token `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token`, refresh `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` (token ≥ 24 h old, still valid; about 60-day lifetime).
- Graph version: configurable `IG_GRAPH_VERSION` (default `v23.0`). Set it to the version shown in your Meta app dashboard.
- Development mode: only accounts with a role on the app (Instagram Tester) can authorize. That is enough for personal use with Standard access. Advanced access or App Review is needed only for other people's accounts.

## Status of this verification

| Item                                        | Status                                                          |
| ------------------------------------------- | --------------------------------------------------------------- |
| Workers limits                              | Verified                                                        |
| Cron count / wall time                      | Verified                                                        |
| R2 free tier                                | Verified (presigned billing inferred)                           |
| Neon free tier                              | Verified → design changed (KV gate)                             |
| IG endpoints, fields, statuses              | Verified from docs                                              |
| IG publishing limit and Reel spec           | **Conflicting docs**, handled at run time and through config    |
| Dev-mode self-publishing without App Review | Per docs; **confirmed only by the Phase 4.7 real test publish** |
