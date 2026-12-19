import { Hono } from "hono";
import {
  formatBytes,
  sanitizeDisplayFilename,
  titleFromFilename,
  uploadCompleteSchema,
  uploadInitSchema,
  uploadPartsSchema,
  videoSpecWarnings,
  type UploadInitResultDto,
} from "@reels/shared";
import type { AppEnv } from "../http";
import { deps, readJson, requireSession } from "../http";
import { ApiError, badRequest, notFound, parse } from "../lib/errors";
import { maxUploadBytes } from "../env";
import { MULTIPART_THRESHOLD, objectKeysFor, PART_SIZE } from "../r2/storage";
import { getSettings } from "../repos/settings";
import { getVideoDto, storageUsedBytes, type VideoRow } from "../repos/videos";
import { rateLimit } from "../auth/sessions";

async function pendingVideo(c: Parameters<typeof deps>[0], id: string): Promise<VideoRow> {
  const rows = await deps(c).db.query<VideoRow>(`SELECT * FROM videos WHERE id = $1 AND deleted_at IS NULL`, [id]);
  const v = rows[0];
  if (!v) throw notFound("Upload");
  if (v.upload_status !== "PENDING") throw new ApiError(409, "UPLOAD_NOT_PENDING", "This upload has already finished.");
  return v;
}

export const uploadRoutes = new Hono<AppEnv>()
  /** Step 1: reserve a video row and hand out presigned URL(s). */
  .post("/init", async (c) => {
    const { db, env, storage, now } = deps(c);
    const session = requireSession(c);
    if (!(await rateLimit(db, `upload-init:${session.userId}`, 300, 3600, now()))) {
      throw new ApiError(429, "RATE_LIMITED", "Too many uploads started in the last hour. Try again later.");
    }
    const input = parse(uploadInitSchema, await readJson(c));
    const max = maxUploadBytes(env);
    if (input.size > max) {
      throw new ApiError(413, "TOO_LARGE", `${input.filename} is ${formatBytes(input.size)}; the limit is ${formatBytes(max)}.`);
    }
    const [settings, used] = await Promise.all([getSettings(db), storageUsedBytes(db)]);
    if (used + input.size > settings.storageLimitBytes) {
      throw new ApiError(
        413,
        "STORAGE_FULL",
        `Not enough storage: ${formatBytes(used)} of ${formatBytes(settings.storageLimitBytes)} used. Delete published videos or raise the limit in Settings.`,
      );
    }

    const videoId = crypto.randomUUID();
    const { videoKey, thumbnailKey } = objectKeysFor(videoId, input.contentType, now());
    const filename = sanitizeDisplayFilename(input.filename);
    let multipart: UploadInitResultDto["multipart"];
    let uploadUrl: string | undefined;
    let uploadId: string | null = null;

    if (input.size > MULTIPART_THRESHOLD) {
      uploadId = await storage.createMultipart(videoKey, input.contentType);
      const partCount = Math.ceil(input.size / PART_SIZE);
      const partUrls: Record<number, string> = {};
      for (let n = 1; n <= partCount; n++) partUrls[n] = await storage.presignPart(videoKey, uploadId, n);
      multipart = { uploadId, partSize: PART_SIZE, partCount, partUrls };
    } else {
      uploadUrl = await storage.presignPut(videoKey);
    }

    await db.query(
      `INSERT INTO videos (id, user_id, filename, title, caption, r2_object_key, thumbnail_object_key, file_size, content_type, upload_status, multipart_upload_id)
       VALUES ($1, $2, $3, $4, '', $5, $6, $7, $8, 'PENDING', $9)`,
      [videoId, session.userId, filename, titleFromFilename(filename), videoKey, thumbnailKey, input.size, input.contentType, uploadId],
    );

    const result: UploadInitResultDto = {
      videoId,
      objectKey: videoKey,
      thumbnailUploadUrl: await storage.presignPut(thumbnailKey),
      uploadUrl,
      multipart,
    };
    return c.json(result, 201);
  })

  /** Re-sign part URLs (e.g. after expiry while resuming a long upload). */
  .post("/:id/parts", async (c) => {
    const v = await pendingVideo(c, c.req.param("id"));
    if (!v.multipart_upload_id) throw badRequest("This upload does not use multipart.");
    const { partNumbers } = parse(uploadPartsSchema, await readJson(c));
    const partUrls: Record<number, string> = {};
    for (const n of partNumbers) partUrls[n] = await deps(c).storage.presignPart(v.r2_object_key, v.multipart_upload_id, n);
    return c.json({ partUrls });
  })

  /** Step 2: the browser finished uploading; verify the object really exists and is within limits. */
  .post("/:id/complete", async (c) => {
    const { db, env, storage } = deps(c);
    const v = await pendingVideo(c, c.req.param("id"));
    const input = parse(uploadCompleteSchema, await readJson(c));

    if (v.multipart_upload_id) {
      if (!input.parts?.length) throw badRequest("Missing uploaded parts.");
      try {
        await storage.completeMultipart(v.r2_object_key, v.multipart_upload_id, input.parts);
      } catch (err) {
        throw new ApiError(400, "UPLOAD_INCOMPLETE", `Could not finish the upload: ${(err as Error).message}. Try uploading again.`);
      }
    }

    const head = await storage.head(v.r2_object_key);
    if (!head) throw new ApiError(400, "UPLOAD_MISSING", "The file did not arrive in storage. Try uploading it again.");
    const max = maxUploadBytes(env);
    if (head.size > max || head.size <= 0) {
      await storage.delete([v.r2_object_key, v.thumbnail_object_key ?? ""].filter(Boolean));
      await db.query(`UPDATE videos SET upload_status = 'FAILED', updated_at = now() WHERE id = $1`, [v.id]);
      throw new ApiError(413, "TOO_LARGE", `The uploaded file is ${formatBytes(head.size)}; the limit is ${formatBytes(max)}.`);
    }

    let thumbnailUrl: string | null = null;
    if (input.hasThumbnail && v.thumbnail_object_key && (await storage.head(v.thumbnail_object_key))) {
      thumbnailUrl = storage.publicUrl(v.thumbnail_object_key);
    }
    const warnings = videoSpecWarnings({ size: head.size, durationMs: input.durationMs, width: input.width, height: input.height });
    await db.query(
      `UPDATE videos SET upload_status = 'UPLOADED', file_size = $2, duration_ms = $3, width = $4, height = $5,
              public_video_url = $6, thumbnail_url = $7, spec_warnings = $8::jsonb, multipart_upload_id = NULL, updated_at = now()
        WHERE id = $1`,
      [
        v.id,
        head.size,
        input.durationMs ?? null,
        input.width ?? null,
        input.height ?? null,
        storage.publicUrl(v.r2_object_key),
        thumbnailUrl,
        JSON.stringify(warnings),
      ],
    );
    return c.json(await getVideoDto(db, v.id));
  })

  /** Cancel an in-progress upload and remove any partial data. */
  .post("/:id/abort", async (c) => {
    const { db, storage } = deps(c);
    const v = await pendingVideo(c, c.req.param("id"));
    if (v.multipart_upload_id) await storage.abortMultipart(v.r2_object_key, v.multipart_upload_id);
    await storage.delete([v.r2_object_key, v.thumbnail_object_key ?? ""].filter(Boolean));
    await db.query(`DELETE FROM videos WHERE id = $1 AND upload_status = 'PENDING'`, [v.id]);
    return c.json({ ok: true });
  });
