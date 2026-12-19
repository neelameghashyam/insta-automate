# Phase 4 — Instagram Integration

**Exit criteria:** the owner's account connects through OAuth, the token is stored encrypted, account info appears in Settings, and **one manual test publish of a real Reel succeeds** through the same client code the scheduler will use. Phase 4.7 is the first point where publishing can be claimed to work.

## 4.1 Meta app setup (manual, owner + docs)
- Create the Meta developer app (type Business). Add the "Instagram" product with **API setup with Instagram login**.
- Add the redirect URI `https://app.<domain>/api/instagram/callback` (plus a dev tunnel URI if testing locally, since Meta requires HTTPS).
- Add the owner's Instagram account as an **Instagram tester** and accept the invite in the Instagram app.
- Write down the App ID and App Secret and store them as secrets `IG_APP_ID`, `IG_APP_SECRET`.
- **Done when:** documented step by step in INSTAGRAM_SETUP.md (draft).

## 4.2 Graph client (`apps/worker/src/instagram/client.ts`)
- Interface `InstagramClient` with methods `exchangeCode`, `exchangeLongLived`, `refreshToken`, `getMe`, `createReelContainer`, `getContainerStatus`, `publishContainer`, `getMedia`, `listRecentMedia`, `getPublishingLimit`.
- One `request()` helper: version prefix from `IG_GRAPH_VERSION`, timeout through `AbortSignal.timeout`, parsing of Graph errors into `GraphError {code, subcode, type, isTransient, message}`, and a classifier `classify(err) → TRANSIENT | AUTH | RATE_LIMIT | PERMANENT`.
- Tokens are never logged. Logging strips `access_token` from URLs.
- **Done when:** unit tests against recorded-shape fixtures cover the error classifier for codes 1, 2, 4, 17, 32, 100, 190, 613, 9, and 5xx.

## 4.3 Token crypto
- `crypto/tokens.ts`: AES-256-GCM encrypt/decrypt with `TOKEN_ENCRYPTION_KEY`, a random 12-byte IV each time, and a version prefix (`v1:`) so the key can be rotated later.
- **Done when:** a round-trip test passes, a tampered ciphertext is rejected, and a wrong key is rejected.

## 4.4 OAuth flow
- `GET /api/instagram/connect` (auth required) → create an `oauth_states` row → 302 to the authorize URL.
- `GET /api/instagram/callback?code&state` → check the state (exists, not expired, matches the session) → exchange for a short-lived token, then a long-lived one → `getMe` → upsert `instagram_accounts` (encrypted token, expiry, CONNECTED) → redirect to `/settings?connected=1`. Errors redirect with `?error=<code>` and a friendly message.
- `POST /api/instagram/disconnect` → wipe the token, set DISCONNECTED, set `publishing_enabled=false`, notify.
- **Done when:** tests cover a bad state, an expired state, Meta returning an error, and a successful upsert (client mocked).

## 4.5 Token health and refresh
- `POST /api/instagram/test` → `getMe`. On failure, mark INVALID and notify (dedupe by key).
- `refreshIfNeeded(account)` refreshes when under 15 days remain and the token is more than 24 h old. Used by housekeeping and by the manual "Refresh" button.
- **Done when:** tests cover the refresh window logic and a 190 error setting INVALID with a notification.

## 4.6 Publishing service (`publishing/service.ts`), shared by the scheduler and the manual test
- Step functions that each take `(post, attempt_id)` and persist before and after: `createContainer`, `pollContainer`, `publish`, `confirm`, `reconcile`. Their behaviour is exactly as in 02 §6.
- **Done when:** unit tests with `FakeInstagram` cover every branch (FINISHED, IN_PROGRESS, ERROR, EXPIRED, publish timeout → reconcile → PUBLISHED, and reconcile → AMBIGUOUS).

## 4.7 Real test publish (manual, gated)
- In Settings, a hidden "Developer: publish test Reel now" action (requires typing `PUBLISH` to confirm). It pushes one chosen video through the service, ignoring its scheduled time.
- Use a throwaway video and caption. Delete the post from Instagram afterwards if you want.
- Record the result (media ID and permalink) in `docs/research-notes.md`.
- **Done when:** a real Reel appears on the account. **Until then, the status report must say "publishing not yet verified".**
