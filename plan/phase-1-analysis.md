# Phase 1 — Analysis, Verification and Decisions

**Exit criteria:** every **(verify)** item in 02-architecture.md is confirmed or corrected, with source links, and the README open questions are answered.

## 1.1 Inspect the environment ✅ (done 2026-12-19)
- Repo is empty apart from README. Node 22.14 / npm 11.3 / git present. No pnpm, Docker, psql or Wrangler.
- **Done when:** findings recorded in plan/README.md. ✔

## 1.2 Verify external facts against official docs ✅ (docs/research-notes.md)
Record each answer with its URL and date in `docs/research-notes.md`.

| # | Question | Source to check |
|---|---|---|
| V1 | Workers Free: requests/day, CPU ms per invocation (fetch and cron), subrequest limit, wall-clock limit for cron | developers.cloudflare.com/workers/platform/limits |
| V2 | Cron Triggers: minimum interval, count allowed on the free plan, delivery guarantees | …/workers/configuration/cron-triggers |
| V3 | Workers Static Assets: free? SPA fallback (`not_found_handling = "single-page-application"`) | …/workers/static-assets |
| V4 | R2: free storage, Class A/B operations, egress, max single PUT size, multipart part limits, presigned URL support, custom domain requirements, r2.dev limits | …/r2/pricing, …/r2/api/s3/presigned-urls, …/r2/buckets/public-buckets |
| V5 | Neon Free: storage, compute hours, autosuspend, connection limits, branch count, serverless driver on Workers (HTTP vs WebSocket, transaction support) | neon.tech/pricing, neon.tech/docs/serverless |
| V6 | Instagram API with Instagram Login: current Graph version, OAuth endpoints, scope names, token lifetimes, refresh rules | developers.facebook.com/docs/instagram-platform |
| V7 | Content publishing: `media_type=REELS` fields, `status_code` values, container expiry, `media_publish`, `content_publishing_limit` quota | …/instagram-platform/content-publishing |
| V8 | Reel video spec (codecs, size, duration, aspect ratio, fps) | …/reference/ig-user/media#reel-specifications |
| V9 | Dev-mode access: can the owner publish to their own account without App Review? Tester setup steps | …/instagram-platform/overview, app roles docs |
| V10 | Graph error codes for rate limit, auth and transient errors | …/graph-api/guides/error-handling |

- **Done when:** the table is filled in and 02-architecture.md is corrected wherever a fact differs.

## 1.3 Decide the Neon-wake strategy ✅ KV gate
- Using V5, work out the compute hours used by a 1/minute DB check. If it's over budget, use the **KV `next_due_at` gate** (02 §3).
- **Done when:** the decision is written in 02-architecture.md §3.

## 1.4 Decide password hashing ✅ PBKDF2-SHA256 100k
- Benchmark PBKDF2 iterations in a Worker (Phase 2 spike if needed). Target under 10 ms CPU, or adopt Cloudflare Access.
- **Done when:** the algorithm and parameters are recorded.

## 1.5 Confirm owner inputs
- Domain available? Professional IG account? Caption mode? share_to_feed? Average video size?
- **Done when:** README open questions are answered.

## 1.6 Freeze the plan
- Update 02/03 with all corrections and commit: `docs: implementation plan`.
