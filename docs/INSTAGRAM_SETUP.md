# Instagram setup

The app publishes through Meta's **official Instagram API with Unified Login** (host `graph.facebook.com`), which Meta recommends for new apps; new apps no longer get the older "API setup with Instagram login". It never uses your Instagram password, cookies, browser automation or unofficial APIs.

> Meta's dashboard wording changes often. The steps below follow the official docs as of December 2026. Reference: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/

## Requirements

- An Instagram **professional account** (Business or Creator). Switch in the Instagram app: Settings → Account type and tools → Switch to professional account. It does **not** need a Facebook Page.
- A Meta developer account (https://developers.facebook.com) and a **business portfolio** that owns the Meta app. New Facebook accounts may have to wait before they can create a portfolio.
- The app deployed at its final HTTPS address (`APP_ORIGIN`), because the redirect URL has to match it exactly.

## 1. Create the Meta app

1. https://developers.facebook.com/apps → **Create app**.
2. Use case: **Manage messaging & content on Instagram**. Connect your business portfolio when asked.
3. Give it a name and create it.

## 2. API setup with Unified Login

App dashboard → **Use cases** → Instagram → **Customize** → **API setup with Unified Login**.

1. **Create new configuration** and keep Meta's defaults: login variation _General_, access token _System-user access token_, expiration _Never_, business asset _Instagram account_. The permissions must include `instagram_basic` and `instagram_content_publish` (the default set does).
2. Select the configuration (**Use this configuration**) and copy its **configuration ID** → `IG_LOGIN_CONFIG_ID` (a plain var in `wrangler.jsonc`; it is not a secret).
3. **Redirect URL** → register `https://<your APP_ORIGIN>/api/instagram/callback` and **Save**.
4. **App settings → Basic**: copy the **App ID** → `IG_APP_ID` and the **App secret** (Show) → `IG_APP_SECRET`.

## 3. Add yourself as a tester (development mode)

While the Meta app is in **Development** mode, only people with a role on the app can authorize it. That is enough for a personal tool: **no App Review** is needed for your own account.

1. In _API setup with Unified Login_ → **Generate access tokens** → **Add account**, or App roles → Roles → **Instagram Tester**, and enter your Instagram username.
2. Accept the invite: on Instagram (web) go to Settings → **Website permissions → Apps and websites** → **Tester invites** → Accept.
3. You don't need to copy the token shown there: the app gets its own token when you click **Connect Instagram**.

## 4. Set the secrets

```bash
cd apps/worker
npx wrangler secret put IG_APP_ID        # Meta App ID
npx wrangler secret put IG_APP_SECRET    # Meta App secret
npx wrangler secret put TOKEN_ENCRYPTION_KEY   # from: npm run gen-key (already set if you followed DEPLOYMENT)
```

Put the configuration ID in `IG_LOGIN_CONFIG_ID` in `wrangler.jsonc` and check `IG_GRAPH_VERSION` (default `v27.0`). Redeploy after changing vars.

## 5. Connect

In the app: **Settings → Instagram → Connect Instagram**. You are sent to Meta's login dialog (facebook.com): log in there (not in this app), **select your Instagram account** when asked which assets to share, approve, and land back on Settings with "Instagram connected".

What happens behind the scenes:

- The code is exchanged on the server for a **system-user access token** that does not expire (configuration expiry _Never_).
- The token is encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) before it is stored. It is never sent to the browser.
- Nothing needs refreshing. If you ever choose a 60-day expiry in the configuration, you'll need to reconnect before it ends.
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
