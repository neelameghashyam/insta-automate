export const POST_STATUSES = [
  "DRAFT",
  "SCHEDULED",
  "PAUSED",
  "PROCESSING",
  "PUBLISHED",
  "FAILED",
  "CANCELLED",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** Statuses that occupy a video: at most one such post per video (enforced by a DB unique index). */
export const ACTIVE_POST_STATUSES = ["DRAFT", "SCHEDULED", "PAUSED", "PROCESSING"] as const satisfies readonly PostStatus[];

/** Statuses the owner may edit (time, caption) or move on the calendar. */
export const EDITABLE_POST_STATUSES = ["DRAFT", "SCHEDULED", "PAUSED"] as const satisfies readonly PostStatus[];

export const PUBLISH_STAGES = ["CLAIMED", "CONTAINER_CREATED", "PUBLISH_REQUESTED"] as const;
export type PublishStage = (typeof PUBLISH_STAGES)[number];

export const FAILURE_KINDS = ["TRANSIENT_EXHAUSTED", "PERMANENT", "AMBIGUOUS", "AUTH"] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

export const UPLOAD_STATUSES = ["PENDING", "UPLOADED", "FAILED"] as const;
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];

export const CONNECTION_STATUSES = ["CONNECTED", "INVALID", "DISCONNECTED"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  "PUBLISHED",
  "FAILED",
  "AUTH_EXPIRED",
  "STORAGE_LOW",
  "SCHEDULER_STALLED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const STATUS_LABELS: Record<PostStatus, string> = {
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  PAUSED: "Paused",
  PROCESSING: "Publishing",
  PUBLISHED: "Published",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};
