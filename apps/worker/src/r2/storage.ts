import { AwsClient } from "aws4fetch";
import type { Env } from "../env";
import type { StorageService } from "../ports";

/**
 * Cloudflare R2 storage.
 * - Presigned URLs are signed with the S3 API credentials (kept in Worker secrets) so the browser
 *   uploads straight to R2 without the bytes passing through the Worker.
 * - Multipart create/complete/abort, HEAD and DELETE use the R2 binding (internal subrequests).
 */
export function createR2Storage(env: Env): StorageService {
  const aws = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  const endpoint = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}`;
  const objectUrl = (key: string) => `${endpoint}/${key.split("/").map(encodeURIComponent).join("/")}`;

  async function presign(url: URL, method: string, expiresSeconds: number) {
    url.searchParams.set("X-Amz-Expires", String(expiresSeconds));
    const signed = await aws.sign(new Request(url, { method }), { aws: { signQuery: true } });
    return signed.url;
  }

  const base = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, "");

  return {
    presignPut(key, expiresSeconds = 900) {
      return presign(new URL(objectUrl(key)), "PUT", expiresSeconds);
    },
    async createMultipart(key, contentType) {
      const upload = await env.REELS_BUCKET.createMultipartUpload(key, { httpMetadata: { contentType } });
      return upload.uploadId;
    },
    presignPart(key, uploadId, partNumber, expiresSeconds = 3600) {
      const url = new URL(objectUrl(key));
      url.searchParams.set("partNumber", String(partNumber));
      url.searchParams.set("uploadId", uploadId);
      return presign(url, "PUT", expiresSeconds);
    },
    async completeMultipart(key, uploadId, parts) {
      const upload = env.REELS_BUCKET.resumeMultipartUpload(key, uploadId);
      await upload.complete(
        [...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => ({ partNumber: p.partNumber, etag: p.etag.replace(/"/g, "") })),
      );
    },
    async abortMultipart(key, uploadId) {
      await env.REELS_BUCKET.resumeMultipartUpload(key, uploadId).abort().catch(() => {});
    },
    async head(key) {
      const obj = await env.REELS_BUCKET.head(key);
      return obj ? { size: obj.size, contentType: obj.httpMetadata?.contentType ?? null } : null;
    },
    async delete(keys) {
      if (keys.length) await env.REELS_BUCKET.delete(keys);
    },
    publicUrl(key) {
      return `${base}/${key}`;
    },
  };
}

/** instagram-reels/{yyyy}/{mm}/{uuid}.{ext}: never derived from the user's filename. */
export function objectKeysFor(videoId: string, contentType: string, now: Date) {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const ext = contentType === "video/quicktime" ? "mov" : "mp4";
  const prefix = `instagram-reels/${yyyy}/${mm}/${videoId}`;
  return { videoKey: `${prefix}.${ext}`, thumbnailKey: `${prefix}.jpg` };
}

export const MULTIPART_THRESHOLD = 64 * 1024 * 1024;
export const PART_SIZE = 16 * 1024 * 1024;
