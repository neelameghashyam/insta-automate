# Troubleshooting

Start with **Settings**: the Integrations tests, the Instagram card and **Scheduler health** cover most problems. Each Reel's details panel (click it in the Queue, Calendar or History) has a full activity log with Instagram's exact error messages.

## Signing in

| Symptom                                                    | Fix                                                                                                                                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Sign-in is not configured"                                | `OWNER_EMAIL` or `OWNER_PASSWORD_HASH` is missing. Set the secrets ([ENVIRONMENT_VARIABLES](ENVIRONMENT_VARIABLES.md)).                                                |
| "Email or password is incorrect." with the right password  | Regenerate the hash with `npm run hash-password` and paste the **whole** line (`pbkdf2$sha256$100000$…$…`). In `.dev.vars`, don't wrap it in quotes.                   |
| "Too many sign-in attempts"                                | 5 failed logins per 15 minutes per IP. Wait, or `DELETE FROM rate_limits;`.                                                                                            |
| Signed in, but every action fails with "unexpected origin" | `APP_ORIGIN` doesn't match the address in the browser bar: scheme, host and port must be exact, with no trailing slash. Locally with Vite use `http://localhost:5173`. |
| Login works in Chrome but not in Safari on localhost       | Safari refuses `Secure` cookies on `http://localhost`. Use Chrome or Firefox locally, or the deployed HTTPS app.                                                       |

## Uploads

| Symptom                                                      | Fix                                                                                                                                                            |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload fails immediately with a network/CORS error           | The R2 bucket CORS policy is missing or doesn't list your exact origin ([CLOUDFLARE_R2_SETUP §3](CLOUDFLARE_R2_SETUP.md#3-cors-required-for-browser-uploads)). |
| Large files (> 64 MB) fail: "Storage did not return an ETag" | CORS must include `"ExposeHeaders": ["ETag"]`.                                                                                                                 |
| "R2 is not fully configured"                                 | One of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` or the bucket binding is missing.                                                           |
| 403 SignatureDoesNotMatch                                    | The access keys belong to another account, or the token isn't scoped to this bucket. Make sure `R2_BUCKET_NAME` matches the binding's bucket.                  |
| No thumbnail or duration                                     | The browser couldn't decode the file (e.g. HEVC in Firefox). The upload is still fine; Instagram does its own processing.                                      |
| "Too large (…). The limit is …"                              | Over `MAX_UPLOAD_BYTES` (300 MB by default).                                                                                                                   |

## Instagram connection

| Symptom                                                 | Fix                                                                                                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Invalid redirect_uri" / "URL blocked" on facebook.com | The redirect URI in Meta must be **exactly** `APP_ORIGIN/api/instagram/callback`.                                                                                |
| "Invalid app ID" / "configuration not found"            | `IG_APP_ID` must be the Meta App ID and `IG_LOGIN_CONFIG_ID` the ID of a configuration created in that same app.                                                 |
| "No Instagram account was shared with this app"         | On the login screen, select your Instagram account as an asset, then **Reconnect**. The configuration must include Instagram accounts.                           |
| "Insufficient developer role" / can't authorize         | Your Instagram account isn't an accepted **Instagram Tester** on the app ([INSTAGRAM_SETUP §3](INSTAGRAM_SETUP.md#3-add-yourself-as-a-tester-development-mode)). |
| Connected, but the account type is "personal"           | Switch the Instagram account to Business or Creator, then **Reconnect**.                                                                                         |
| "The connection attempt didn't match this session"      | You started the connection in another tab or browser, or the attempt took over 10 minutes. Click Connect again.                                                  |
| Status "Needs reconnecting"                             | Instagram revoked the token (password change, security check, app removed). Click **Reconnect**. Publishing waits safely until then.                             |
| Decryption errors after changing `TOKEN_ENCRYPTION_KEY` | Expected: old tokens can't be read with a new key. Reconnect Instagram.                                                                                          |

## Publishing

| Symptom                                                             | Fix                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reels stay **Scheduled** past their time                            | Is **automatic publishing** on? Is Instagram connected? Does **Scheduler health** show recent runs? If not, check the Worker's cron trigger in the dashboard (Settings → Triggers) and `npx wrangler tail`.                                                                     |
| "Instagram cannot download the video: … returned HTTP 4xx"          | `R2_PUBLIC_BASE_URL` must be the bucket's **active custom domain**. Run Settings → "Can Instagram download a video?".                                                                                                                                                           |
| Container **ERROR** / "media type not supported" / 2207026          | The video doesn't meet the Reels spec (codec, length, size or aspect ratio). Re-export it as H.264 + AAC MP4, 9:16, under 15 minutes, then upload and schedule the new file.                                                                                                    |
| Container **EXPIRED**                                               | Instagram processed the video but it wasn't published within 24 h (e.g. publishing was paused mid-way). Retry: a new container is created.                                                                                                                                      |
| "Daily publishing limit reached; waiting"                           | Instagram's 24-hour API publishing quota is used up. The Reel publishes automatically when quota frees up. Spread the schedule out.                                                                                                                                             |
| Rate limited (codes 4, 17, 32, 613)                                 | The app waits 15 minutes and continues. Nothing to do.                                                                                                                                                                                                                          |
| **Needs attention → "Check Instagram before retrying"** (AMBIGUOUS) | The publish request was sent but the result couldn't be confirmed. **Open your Instagram profile.** If the Reel is there, choose **Mark as published** (optionally paste its link). If not, **Retry** and confirm. The app never retries these on its own, to avoid duplicates. |
| A Reel was posted twice                                             | This should not happen: it would need a manual retry of an AMBIGUOUS failure that had actually succeeded. Delete the duplicate on Instagram, and check that post's activity log.                                                                                                |
| Scheduler health "Not running: check the cron trigger"              | No database tick in the last 90 minutes while publishing is on. Even with nothing due, an hourly run should appear. Check that the cron trigger exists and that `SCHED_KV` has a real namespace id.                                                                             |

## Database

| Symptom                                                          | Fix                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Database error … password authentication failed"                | Wrong `DATABASE_URL`; copy the **pooled** string again from Neon.                                                                                                        |
| Everything fails with a database error at the start of the month | The Neon free compute allowance ran out and the project is suspended. Check the Neon console; it resumes next month. Don't keep external SQL clients connected for long. |
| "relation … does not exist"                                      | Run `npm run db:migrate` against that database.                                                                                                                          |

## Local development

| Symptom                                          | Fix                                                                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev:web` shows "Can't reach the server" | Start the Worker too (`npm run dev`, port 8787).                                                                                                            |
| Cron doesn't fire locally                        | Expected. Use **Run now**, or `npm run dev:cron -w apps/worker` and open `/cdn-cgi/handler/scheduled` ([SETUP §6](SETUP.md#running-the-scheduler-locally)). |
| Tests time out on a slow machine                 | Run a subset: `npx vitest run --project web` or `--project worker`.                                                                                         |
