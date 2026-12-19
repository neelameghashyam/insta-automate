# Cloudflare R2 setup

Videos and thumbnails are stored in one R2 bucket. The browser uploads them **directly** to R2 with short-lived presigned URLs created by the Worker, and Instagram downloads them from a **public custom domain**.

## 1. Create the bucket

Dashboard → **R2 Object Storage** → **Create bucket**

- Name: `reels` (or anything; then update `R2_BUCKET_NAME` and `r2_buckets[0].bucket_name` in `apps/worker/wrangler.jsonc`)
- Location: Automatic. Storage class: **Standard** (the free tier applies to Standard only).

Or from the CLI: `npx wrangler r2 bucket create reels`

## 2. API token (for presigned uploads)

R2 → **Manage API tokens** → **Create API token**

- Permissions: **Object Read & Write**
- Specify bucket: **only `reels`**
- TTL: as you prefer

Copy the **Access Key ID** → `R2_ACCESS_KEY_ID` and the **Secret Access Key** → `R2_SECRET_ACCESS_KEY` (shown once). Your **Account ID** (R2 overview page) → `R2_ACCOUNT_ID`.

These stay on the Worker. The browser only ever receives a URL for one object that expires after 15 to 60 minutes.

## 3. CORS (required for browser uploads)

Bucket → **Settings** → **CORS policy** → **Edit**, then paste the following, using your own origins:

```json
[
  {
    "AllowedOrigins": [
      "https://reels.example.com",
      "http://localhost:5173",
      "http://localhost:8787"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

- `AllowedOrigins` must contain your production `APP_ORIGIN` exactly (scheme, host, no trailing slash). Remove the localhost entries in production if you prefer.
- **`ExposeHeaders: ["ETag"]` is required.** Large files are uploaded in 16 MB parts, and the app needs each part's ETag to finish the upload.

## 4. Public custom domain (required for Instagram)

Instagram's servers fetch each video from a public URL, so the bucket needs a public domain:

1. The domain must be on Cloudflare (any plan, including free). For example `media.yourdomain.com`.
2. Bucket → **Settings** → **Custom Domains** → **Connect Domain** → `media.yourdomain.com`.
3. Wait until the status shows **Active**.
4. Set `R2_PUBLIC_BASE_URL=https://media.yourdomain.com`.

> Don't use the `*.r2.dev` development URL. It is rate-limited and not meant for production traffic.

Object keys are unguessable (`instagram-reels/<yyyy>/<mm>/<uuid>.mp4`), so videos are public but not listed. Directory listing is not exposed on custom domains.

## 5. Verify

In the app: **Settings → Integrations → Cloudflare R2 → Test**. This checks the bucket binding, presigning and that the public domain answers. After uploading a video, use **"Can Instagram download a video?" → Check** to confirm the exact URL Instagram will fetch.

## Storage and costs

The free tier covers 10 GB-month of storage, 1 million writes and 10 million reads a month, and free egress. About 100 Reels at 30 to 80 MB each fits well within it. The app shows usage against a configurable allowance (Settings → Defaults). Optionally, enable _Delete the video file from R2 after it's published_ to free space automatically. See [COSTS.md](COSTS.md).

## Abandoned uploads

The app aborts multipart uploads it knows failed, and hourly housekeeping cleans up stale pending uploads. To be safe, also add a lifecycle rule: Bucket → **Settings** → **Object lifecycle rules** → _Abort incomplete multipart uploads after 1 day_.
