import { z } from "zod";
import { isValidLocalDate, isValidLocalTime, isValidTimeZone } from "./time";
import { POST_STATUSES } from "./status";

export const CAPTION_MAX = 2200;
export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/quicktime"] as const;

const localDate = z.string().refine(isValidLocalDate, "Enter a valid date (YYYY-MM-DD).");
const localTime = z.string().refine(isValidLocalTime, "Enter a valid time (HH:mm).");
const timezone = z.string().refine(isValidTimeZone, "Unknown timezone.");
const id = z.uuid();
const caption = z.string().max(CAPTION_MAX, `Captions can be at most ${CAPTION_MAX} characters.`);

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(512),
});

export const uploadInitSchema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  contentType: z.enum(ALLOWED_VIDEO_TYPES),
});
export type UploadInitInput = z.infer<typeof uploadInitSchema>;

export const uploadPartsSchema = z.object({
  partNumbers: z.array(z.number().int().min(1).max(10000)).min(1).max(100),
});

export const uploadCompleteSchema = z.object({
  parts: z
    .array(z.object({ partNumber: z.number().int().min(1).max(10000), etag: z.string().min(1).max(200) }))
    .max(10000)
    .optional(),
  durationMs: z.number().int().nonnegative().max(24 * 3600 * 1000).optional(),
  width: z.number().int().positive().max(16384).optional(),
  height: z.number().int().positive().max(16384).optional(),
  hasThumbnail: z.boolean().default(false),
});
export type UploadCompleteInput = z.infer<typeof uploadCompleteSchema>;

export const videoPatchSchema = z
  .object({ title: z.string().trim().min(1).max(200), caption })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");

/** Bulk caption import (from a spreadsheet). Captions are already composed (caption + hashtags). */
export const videoCaptionsBulkSchema = z.object({
  items: z
    .array(z.object({ id, caption, title: z.string().trim().min(1).max(200).optional() }))
    .min(1)
    .max(1000),
});
export type VideoCaptionsBulkInput = z.infer<typeof videoCaptionsBulkSchema>;

export const videoListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  sort: z.enum(["filename", "created_at", "status"]).default("created_at"),
  order: z.enum(["asc", "desc"]).default("desc"),
  filter: z.enum(["all", "unscheduled", "scheduled", "published"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type VideoListQuery = z.infer<typeof videoListQuerySchema>;

export const idListSchema = z.object({ ids: z.array(id).min(1).max(1000) });

const weekdayTimes = z
  .record(z.string().regex(/^[0-6]$/), z.array(localTime).max(6))
  .refine((r) => Object.values(r).some((t) => t.length > 0), "Choose a posting time for at least one weekday.");

export const schedulePreviewSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("daily"),
    videoIds: z.array(id).min(1).max(1000),
    startDate: localDate,
    time: localTime,
    timezone,
    intervalDays: z.number().int().min(1).max(30).default(1),
  }),
  z.object({
    mode: z.literal("weekly"),
    videoIds: z.array(id).min(1).max(1000),
    startDate: localDate,
    weekdayTimes,
    timezone,
  }),
  z.object({
    mode: z.literal("custom"),
    timezone,
    slots: z
      .array(z.object({ videoId: id, localDate, localTime }))
      .min(1)
      .max(1000),
  }),
]);
export type SchedulePreviewInput = z.infer<typeof schedulePreviewSchema>;

export const scheduleCommitSchema = z.object({
  activate: z.boolean().default(false),
  slots: z
    .array(
      z.object({
        videoId: id,
        scheduledAtUtc: z.iso.datetime({ offset: true }),
        timezone,
        caption: caption.optional(),
      }),
    )
    .min(1)
    .max(1000),
});
export type ScheduleCommitInput = z.infer<typeof scheduleCommitSchema>;

export const rescheduleSchema = z.object({ localDate, localTime, timezone });

export const bulkRescheduleSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("shift"), postIds: z.array(id).min(1).max(1000), shiftDays: z.number().int().min(-365).max(365) }),
  z.object({
    mode: z.literal("daily"),
    postIds: z.array(id).min(1).max(1000),
    startDate: localDate,
    time: localTime,
    timezone,
    intervalDays: z.number().int().min(1).max(30).default(1),
  }),
]);

export const swapSchema = z.object({ a: id, b: id }).refine((v) => v.a !== v.b, "Pick two different posts.");

export const postIdsSchema = z.object({ postIds: z.array(id).min(1).max(1000) });

export const postPatchSchema = z.object({ caption: caption.optional(), shareToFeed: z.boolean().optional() });

export const retrySchema = z.object({ confirmPossibleDuplicate: z.boolean().default(false) });

export const markPublishedSchema = z.object({
  permalink: z.url().refine((u) => /^https:\/\/(www\.)?instagram\.com\//.test(u), "Paste an instagram.com link.").optional(),
});

export const postListQuerySchema = z.object({
  status: z.union([z.enum(POST_STATUSES), z.literal("ALL"), z.literal("PENDING")]).default("ALL"),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
  order: z.enum(["asc", "desc"]).default("asc"),
});
export type PostListQuery = z.infer<typeof postListQuerySchema>;

export const settingsPatchSchema = z
  .object({
    defaultTimezone: timezone,
    defaultPostTime: localTime,
    defaultIntervalDays: z.number().int().min(1).max(30),
    captionMode: z.enum(["per_video", "template"]),
    captionTemplate: caption,
    shareToFeedDefault: z.boolean(),
    storageLimitBytes: z.number().int().positive(),
    storageWarnRatio: z.number().min(0.1).max(1),
    deleteAfterPublish: z.boolean(),
  })
  .partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const publishingToggleSchema = z.object({ enabled: z.boolean() });
