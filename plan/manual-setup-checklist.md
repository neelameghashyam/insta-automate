# Manual Setup Checklist (owner tasks)

These can't be automated by code and need your accounts or decisions. The order matters.

## Before Phase 2
- [ ] Answer the open questions in plan/README.md (domain, account type, captions, share_to_feed, file sizes).
- [ ] Create a **Cloudflare account** (free).
- [ ] Make sure you have a **domain on Cloudflare DNS** (buy or transfer one if needed; the only expected cost).
- [ ] Create a **Neon account** and a project (free). Create a `dev` branch.

## Before Phase 3 (uploads)
- [ ] Cloudflare dashboard → R2 → enable R2 (may ask for a payment method even on the free tier; verify).
- [ ] Create bucket `reels`.
- [ ] Connect custom domain `media.<domain>` to the bucket.
- [ ] Add a CORS policy (JSON supplied in CLOUDFLARE_R2_SETUP.md).
- [ ] Create an R2 API token (Object Read & Write, this bucket only) and copy the Access Key ID and Secret into `.dev.vars` (never commit it).

## Before Phase 4 (Instagram)
- [ ] Switch the Instagram account to **Professional (Creator or Business)** in the Instagram app.
- [ ] Create a **Meta developer account** at developers.facebook.com.
- [ ] Create an app (Business type) → add **Instagram** → "API setup with Instagram login".
- [ ] Add the redirect URI(s). Copy the Instagram App ID and Secret.
- [ ] Add your Instagram account as **Instagram Tester** and accept the invite (Instagram app → Settings → Website permissions → Apps and websites → Tester invites; verify the path).
- [ ] Prepare 1 throwaway test Reel for the first real publish.

## Before Phase 7 (production)
- [ ] `wrangler login` on this machine.
- [ ] Set all secrets with `wrangler secret put …` (list in ENVIRONMENT_VARIABLES.md).
- [ ] Attach custom domain `app.<domain>` to the Worker.
- [ ] Run production migrations.
- [ ] Log in, connect Instagram, run all "Test connection" buttons.
- [ ] Do the 5-minute smoke-test publish with the browser closed.
- [ ] Upload the 100 Reels, create the daily schedule, review, and **activate**.

## Ongoing
- [ ] Check the dashboard now and then. Watch for "Instagram authorization expired" (the token auto-refreshes, but reconnect if it's revoked).
- [ ] Watch the storage meter. Turn on "delete from R2 after publish" if close to 10 GB.
