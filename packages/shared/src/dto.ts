import type {
  ConnectionStatus,
  FailureKind,
  NotificationType,
  PostStatus,
  PublishStage,
  UploadStatus,
} from "./status";

/** Shapes returned by the API. Dates are ISO strings. */

export interface VideoDto {
  id: string;
  filename: string;
  title: string;
  caption: string;
  publicVideoUrl: string | null;
  thumbnailUrl: string | null;
  fileSize: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  uploadStatus: UploadStatus;
  specWarnings: string[];
  createdAt: string;
  /** Derived: the video's current active or most recent post, if any. */
  postStatus: PostStatus | null;
  postId: string | null;
  scheduledAtUtc: string | null;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PostDto {
  id: string;
  videoId: string;
  videoTitle: string;
  thumbnailUrl: string | null;
  scheduledAtUtc: string;
  timezone: string;
  caption: string;
  shareToFeed: boolean;
  status: PostStatus;
  publishStage: PublishStage | null;
  failureKind: FailureKind | null;
  attempts: number;
  lastAttemptAt: string | null;
  publishedAt: string | null;
  instagramMediaId: string | null;
  instagramPermalink: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface PostLogDto {
  id: string;
  eventType: string;
  fromStatus: PostStatus | null;
  toStatus: PostStatus | null;
  actor: "user" | "scheduler";
  message: string;
  createdAt: string;
}

export interface PostDetailDto extends PostDto {
  logs: PostLogDto[];
}

export interface ActivityDto {
  id: string;
  postId: string | null;
  videoTitle: string | null;
  eventType: string;
  message: string;
  createdAt: string;
}

export interface DashboardSummaryDto {
  counts: {
    totalVideos: number;
    unscheduled: number;
    draft: number;
    scheduled: number;
    paused: number;
    processing: number;
    published: number;
    failed: number;
  };
  nextPost: PostDto | null;
  recentActivity: ActivityDto[];
  publishingEnabled: boolean;
  instagram: { status: ConnectionStatus | "NOT_CONNECTED"; username: string | null };
  storage: StorageDto;
  scheduler: SchedulerHealthDto;
}

export interface StorageDto {
  usedBytes: number;
  limitBytes: number;
  warnRatio: number;
  level: "ok" | "warning" | "critical";
}

export interface SchedulerHealthDto {
  lastTickAt: string | null;
  lastDbRunAt: string | null;
  lastOutcome: string | null;
  lastError: string | null;
  stalled: boolean;
  nextWakeAt: string | null;
}

export interface SettingsDto {
  publishingEnabled: boolean;
  defaultTimezone: string;
  defaultPostTime: string;
  defaultIntervalDays: number;
  captionMode: "per_video" | "template";
  captionTemplate: string;
  shareToFeedDefault: boolean;
  storageLimitBytes: number;
  storageWarnRatio: number;
  deleteAfterPublish: boolean;
  maxUploadBytes: number;
  integrations: {
    database: boolean;
    r2: boolean;
    r2PublicBaseUrl: string | null;
    instagramApp: boolean;
    encryptionKey: boolean;
  };
}

export interface InstagramStatusDto {
  status: ConnectionStatus | "NOT_CONNECTED";
  username: string | null;
  accountType: string | null;
  profilePictureUrl: string | null;
  tokenExpiresAt: string | null;
  lastError: string | null;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface UploadInitResultDto {
  videoId: string;
  objectKey: string;
  thumbnailUploadUrl: string;
  /** Single PUT upload (smaller files). */
  uploadUrl?: string;
  /** Multipart upload (larger files). */
  multipart?: { uploadId: string; partSize: number; partCount: number; partUrls: Record<number, string> };
}

export interface SchedulePreviewSlotDto {
  videoId: string;
  videoTitle: string;
  thumbnailUrl: string | null;
  localDate: string;
  localTime: string;
  timezone: string;
  scheduledAtUtc: string;
  warnings: string[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}
