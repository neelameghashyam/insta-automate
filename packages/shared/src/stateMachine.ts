import type { FailureKind, PostStatus } from "./status";

/**
 * Allowed scheduled_post status transitions. Both the API and the scheduler go through
 * assertTransition(), and every DB update is additionally guarded with `WHERE status = $from`.
 */
export const TRANSITIONS: Record<PostStatus, readonly PostStatus[]> = {
  DRAFT: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["DRAFT", "PAUSED", "PROCESSING", "CANCELLED"],
  PAUSED: ["SCHEDULED", "CANCELLED"],
  // PROCESSING -> SCHEDULED: transient/auth failure before anything was published.
  PROCESSING: ["PUBLISHED", "FAILED", "SCHEDULED"],
  // FAILED -> PUBLISHED: owner confirms an ambiguous attempt actually went live.
  FAILED: ["SCHEDULED", "CANCELLED", "PUBLISHED"],
  PUBLISHED: [],
  CANCELLED: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: PostStatus,
    public readonly to: PostStatus,
  ) {
    super(`A post that is ${from.toLowerCase()} cannot become ${to.toLowerCase()}.`);
    this.name = "InvalidTransitionError";
  }
}

export function canTransition(from: PostStatus, to: PostStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: PostStatus, to: PostStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export function isTerminal(status: PostStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

export function isEditable(status: PostStatus): boolean {
  return status === "DRAFT" || status === "SCHEDULED" || status === "PAUSED";
}

export type RetryEligibility =
  | { allowed: true; requiresConfirmation: boolean; reason?: string }
  | { allowed: false; reason: string };

/**
 * Manual retry rules. A retry must never be able to create a duplicate Instagram post silently:
 * ambiguous attempts (publish request sent, outcome unknown) need explicit confirmation.
 */
export function retryEligibility(post: {
  status: PostStatus;
  failureKind: FailureKind | null;
}): RetryEligibility {
  if (post.status !== "FAILED") {
    return { allowed: false, reason: "Only failed posts can be retried." };
  }
  if (post.failureKind === "AMBIGUOUS") {
    return {
      allowed: true,
      requiresConfirmation: true,
      reason:
        "Instagram may already have published this Reel. Check your profile before retrying, or mark it as published.",
    };
  }
  return { allowed: true, requiresConfirmation: false };
}
