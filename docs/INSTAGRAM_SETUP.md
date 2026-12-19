# Instagram setup

The app publishes through Meta's **official Instagram API with Instagram Login** (host `graph.instagram.com`). It never uses your Instagram password, cookies, browser automation or unofficial APIs.

> Meta's dashboard wording changes often. The steps below follow the official docs as of December 2026. If a screen looks different, the concepts (app, Instagram product, redirect URI, tester, permissions) stay the same. Reference: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/

## Requirements

- An Instagram **professional account** (Business or Creator). Switch in the Instagram app: Settings → Account type and tools → Switch to professional account. It does **not** need a Facebook Page.
- A Meta developer account: https://developers.facebook.com (log in with Facebook, then verify).
- The app deployed at its final HTTPS address (`APP_ORIGIN`), or at least that address decided on, because the redirect URI has to match it exactly.

## 1. Create the Meta app

1. https://developers.facebook.com/apps → **Create app**.
2. Use case: **Manage messaging & content on Instagram** (it may be listed under "Content management"). App type, if asked: **Business**.
3. Give it a name (for example "My Reels Scheduler") and create it.

## 2. Instagram API setup

In the app dashboard: **Instagram → API setup with Instagram login** (sometimes "Instagram business login").

1. Copy the **Instagram app ID** → `IG_APP_ID` and the **Instagram app secret** → `IG_APP_SECRET`.
   These are **not** the Facebook App ID and App Secret shown under App settings → Basic.
2. Under **Set up Instagram business login** → **Business login settings**:
   - **OAuth redirect URIs**: `https://<your APP_ORIGIN>/api/instagram/callback`
     e.g. `https://reels.example.com/api/instagram/callback`
     (For local development also add `http://localhost:5173/api/instagram/callback` if Meta accepts it. Otherwise test the connection on the deployed app.)
   - Deauthorize and data-deletion callback URLs can point to your app's home page. They are not used.
3. Permissions the app requests (already configured in code):
   - `instagram_business_basic`
   - `instagram_business_content_publish`

## 3. Add yourself as a tester (development mode)

While the Meta app is in **Development** mode, only accounts with a role on the app can authorize it. That is all a personal tool needs, and **no App Review** is required for your own account.

1. App dashboard → **App roles → Roles** → **Add people** → **Instagram Tester** → enter your Instagram username.
2. Accept the invite: on Instagram (web) go to Settings → **Apps and websites** → **Tester invites** → Accept. On mobile the location varies; the web is easiest.

## 4. Set the secrets

```bash
cd apps/worker
npx wrangler secret put IG_APP_ID
npx wrangler secret put IG_APP_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY   # from: npm run gen-key
```

Check `IG_GRAPH_VERSION` in `wrangler.jsonc` against the version shown in the dashboard (default `v23.0`). Redeploy after changing vars.

## 5. Connect

In the app: **Settings → Instagram → Connect Instagram**. You are sent to instagram.com, log in there (not in this app), approve the permissions, and land back on Settings with "Instagram connected".

What happens behind the scenes:

- The short-lived code is exchanged for a **long-lived token (about 60 days)** on the server.
- The token is encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) before it is stored. It is never sent to the browser.
- Hourly housekeeping **refreshes the token** when it is within 15 days of expiry. You can also click **Refresh token**.
- If Instagram rejects the token (password changed, access removed), the account is marked **Needs reconnecting**, publishing pauses safely, and you get a notification.

Click **Test connection** to confirm the token works.

## 6. Video requirements (Reels)

Meta's documentation is inconsistent on limits, so the app **warns** rather than blocks:

- Container MP4 or MOV, H.264 or HEVC video, AAC audio. Vertical 9:16 (1080×1920) recommended.
- Duration: 3 seconds to 15 minutes per the Reels spec. Some docs say 90 s, so longer videos show a warning.
- Size: up to 300 MB per the Reels spec (`MAX_UPLOAD_BYTES`). Some docs say 100 MB, so larger files show a warning.
- Publishing limit: Instagram allows a limited number of API posts per 24 hours. The app reads the live quota from `content_publishing_limit` before each publish and waits when it is used up.

Instagram downloads the video from `R2_PUBLIC_BASE_URL`, which must be a public HTTPS custom domain ([CLOUDFLARE_R2_SETUP.md](CLOUDFLARE_R2_SETUP.md#4-public-custom-domain-required-for-instagram)).

## 7. First real test post

**Do this once, deliberately, before relying on the schedule.** Automated tests never contact Instagram, so this is the only proof that publishing works with your app, account and bucket.

1. Upload a short test Reel (a few seconds) to the library.
2. **Settings → Integrations → "Can Instagram download a video?"**: choose it and click **Check**. It must say _Reachable_.
3. **Schedule** it (any time), then in **Queue** open its menu → **Publish now** → type `PUBLISH`.
4. The Reel shows _Publishing…_ while Instagram processes it (usually 30 s to a few minutes). The cron checks every minute.
5. It moves to **History → Published** with an **Open** link. Open it and confirm the Reel is on your profile.
6. Delete the test Reel from Instagram if you like.

If it fails, the Reel goes to **Queue → Needs attention** with Instagram's error message. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md#publishing). Only after this succeeds should you turn on **automatic publishing** for the full schedule.

## Going beyond development mode

Not needed for personal use. If you ever want other people's accounts to connect, the app needs **Advanced Access** for both permissions through **App Review** and **Business Verification**, then switch the app to **Live** mode.

## Disconnecting

**Settings → Instagram → Disconnect** deletes the stored token and turns off automatic publishing. To revoke the app on Instagram's side as well: Instagram → Settings → Apps and websites → Active → remove.
