import type { Deps } from "../deps";
import type { InstagramApi, UrlChecker } from "../ports";
import { transitionPost, type PostRow } from "../repos/posts";
import { logEvent } from "../repos/logs";
import { notify } from "../repos/notifications";
import { getSettings } from "../repos/settings";
import type { AccountRow } from "../instagram/accounts";
import { markAccountInvalid } from "../instagram/accounts";
import { classifyError, describeError, GraphError } from "../instagram/errors";

/**
 * The resumable publishing state machine for one post.
 *
 *   SCHEDULED ──claim──► PROCESSING/CLAIMED ──create container──► PROCESSING/CONTAINER_CREATED
 *     ──status FINISHED──► (persist) PROCESSING/PUBLISH_REQUESTED ──media_publish──► PUBLISHED
 *
 * Rules that make this safe:
 *  1. Intent is persisted BEFORE each external call that matters (PUBLISH_REQUESTED before media_publish),
 *     so a crash can always be resumed from the database alone.
 *  2. Every write is conditional on (status = PROCESSING AND attempt_id = this attempt), so a stale
 *     worker can never overwrite a newer attempt.
 *  3. media_publish is never re-sent blindly. After an uncertain outcome we ask Instagram for the
 *     container's status_code: PUBLISHED ⇒ done; FINISHED ⇒ provably not published, safe to publish;
 *     unknown for too long ⇒ FAILED/AMBIGUOUS, left for the owner to verify.
 */

export const LOCK_MS = 3 * 60_000;
export const MAX_TRANSIENT_FAILURES = 5;
export const PROCESSING_TIMEOUT_MS = 60 * 60_000;
export const MAX_RECONCILE_ATTEMPTS = 6;
const RATE_LIMIT_DELAY_MS = 15 * 60_000;
const QUOTA_DELAY_MS = 30 * 60_000;

export interface PipelineContext {
  d: Deps;
  ig: InstagramApi;
  checkUrl: UrlChecker;
  account: AccountRow;
  token: string;
  /** Set when the token turns out to be invalid: the tick stops processing further jobs. */
  authFailed: boolean;
  published: number;
  failed: number;
}

export interface JobRow extends PostRow {
  public_video_url: string | null;
  r2_deleted_at: Date | string | null;
  r2_object_key: string;
  thumbnail_object_key: string | null;
  video_title: string;
}

const at = (d: Deps, offsetMs = 0) => new Date(d.now().getTime() + offsetMs);

/** Backoff for transient failures: 2, 4, 8, 16, 32 minutes. */
export function backoffMs(failures: number): number {
  return Math.min(2 ** Math.max(1, failures), 32) * 60_000;
}

/** Poll interval while Instagram processes the video, growing with the container's age. */
export function pollDelayMs(containerAgeMs: number): number {
  if (containerAgeMs < 5 * 60_000) return 60_000;
  if (containerAgeMs < 15 * 60_000) return 2 * 60_000;
  return 5 * 60_000;
}

async function update(ctx: PipelineContext, job: JobRow, patch: Record<string, unknown>, eventType: string, message: string, metadata?: Record<string, unknown>) {
  const row = await transitionPost(ctx.d.db, {
    postId: job.id,
    from: "PROCESSING",
    to: "PROCESSING",
    attemptId: job.attempt_id!,
    patch,
    actor: "scheduler",
    eventType,
    message,
    metadata,
  });
  if (!row) throw new LostOwnershipError();
  Object.assign(job, row);
  return row;
}

class LostOwnershipError extends Error {
  constructor() {
    super("Job no longer owned by this attempt");
    this.name = "LostOwnershipError";
  }
}

async function fail(ctx: PipelineContext, job: JobRow, kind: "PERMANENT" | "TRANSIENT_EXHAUSTED" | "AMBIGUOUS", message: string, code?: string | null) {
  const row = await transitionPost(ctx.d.db, {
    postId: job.id,
    from: "PROCESSING",
    to: "FAILED",
    attemptId: job.attempt_id!,
    patch: { failure_kind: kind, error_message: message.slice(0, 1000), error_code: code ?? null, lock_expires_at: null, next_check_at: null },
    actor: "scheduler",
    message: `Failed (${kind.toLowerCase().replace("_", " ")}): ${message}`,
  });
  if (!row) return;
  ctx.failed++;
  await notify(ctx.d.db, {
    type: "FAILED",
    title: `Couldn't publish "${job.video_title}"`,
    body:
      kind === "AMBIGUOUS"
        ? "Instagram did not confirm whether this Reel was published. Check your profile, then mark it as published or retry."
        : message,
    link: `/queue?post=${job.id}`,
  });
}

/** Put the job back in the queue without consuming it (auth problems, rate limits, early transient errors). */
async function requeue(ctx: PipelineContext, job: JobRow, delayMs: number, message: string, countFailure: boolean) {
  const transient = countFailure ? job.transient_failures + 1 : job.transient_failures;
  await transitionPost(ctx.d.db, {
    postId: job.id,
    from: "PROCESSING",
    to: "SCHEDULED",
    attemptId: job.attempt_id!,
    patch: {
      publish_stage: null,
      ig_container_id: null,
      container_created_at: null,
      lock_expires_at: null,
      next_check_at: at(ctx.d, delayMs),
      transient_failures: transient,
      error_message: message.slice(0, 1000),
    },
    actor: "scheduler",
    message: `Will retry: ${message}`,
  });
}

async function finalize(ctx: PipelineContext, job: JobRow, mediaId: string | null, note: string) {
  let permalink: string | null = null;
  if (mediaId) {
    try {
      permalink = (await ctx.ig.getMedia(ctx.token, mediaId)).permalink;
    } catch {
      permalink = null; // best effort; the post is published regardless
    }
  }
  const row = await transitionPost(ctx.d.db, {
    postId: job.id,
    from: "PROCESSING",
    to: "PUBLISHED",
    attemptId: job.attempt_id!,
    patch: {
      published_at: ctx.d.now(),
      instagram_media_id: mediaId,
      instagram_permalink: permalink,
      publish_stage: null,
      lock_expires_at: null,
      next_check_at: null,
      error_message: null,
      failure_kind: null,
      instagram_account_id: ctx.account.id,
    },
    actor: "scheduler",
    eventType: "PUBLISHED",
    message: note,
    metadata: { mediaId, permalink },
  });
  if (!row) return;
  ctx.published++;
  await notify(ctx.d.db, {
    type: "PUBLISHED",
    title: `Published "${job.video_title}"`,
    body: permalink ? `Live on Instagram: ${permalink}` : "Live on Instagram.",
    link: permalink ?? `/history`,
  });
  const settings = await getSettings(ctx.d.db);
  if (settings.deleteAfterPublish) {
    await ctx.d.storage.delete([job.r2_object_key]).catch(() => {});
    await ctx.d.db.query(`UPDATE videos SET r2_deleted_at = now(), updated_at = now() WHERE id = $1`, [job.video_id]);
  }
}

/** Classify an error from a step that did NOT send media_publish, and react. */
async function handleError(ctx: PipelineContext, job: JobRow, err: unknown) {
  if (err instanceof LostOwnershipError) return;
  const msg = describeError(err);
  const code = err instanceof GraphError && err.code !== null ? String(err.code) : null;
  switch (classifyError(err)) {
    case "AUTH":
      ctx.authFailed = true;
      await markAccountInvalid(ctx.d.db, ctx.account, msg);
      await requeue(ctx, job, 0, `Instagram authorization problem: ${msg}`, false);
      return;
    case "RATE_LIMIT":
      if (job.publish_stage === "CLAIMED") await requeue(ctx, job, RATE_LIMIT_DELAY_MS, `Rate limited: ${msg}`, false);
      else await update(ctx, job, { next_check_at: at(ctx.d, RATE_LIMIT_DELAY_MS), lock_expires_at: ctx.d.now() }, "RATE_LIMITED", `Rate limited, waiting: ${msg}`);
      return;
    case "PERMANENT":
      await fail(ctx, job, "PERMANENT", msg, code);
      return;
    case "TRANSIENT": {
      const failures = job.transient_failures + 1;
      if (failures >= MAX_TRANSIENT_FAILURES) {
        await fail(ctx, job, "TRANSIENT_EXHAUSTED", `Gave up after ${failures} temporary errors. Last: ${msg}`, code);
      } else if (job.publish_stage === "CLAIMED") {
        await requeue(ctx, job, backoffMs(failures), msg, true);
      } else {
        await update(
          ctx,
          job,
          { transient_failures: failures, next_check_at: at(ctx.d, backoffMs(failures)), lock_expires_at: ctx.d.now(), error_message: msg.slice(0, 1000) },
          "TRANSIENT_ERROR",
          `Temporary error, retrying later: ${msg}`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------- stages

async function stageCreateContainer(ctx: PipelineContext, job: JobRow): Promise<boolean> {
  if (!job.public_video_url || job.r2_deleted_at) {
    await fail(ctx, job, "PERMANENT", "The video file is no longer in storage.");
    return false;
  }
  let check;
  try {
    check = await ctx.checkUrl(job.public_video_url);
  } catch (err) {
    await handleError(ctx, job, err);
    return false;
  }
  if (!check.ok) {
    if (check.status >= 500 || check.status === 429) {
      await handleError(ctx, job, new GraphError(`Video URL returned HTTP ${check.status}`, null, null, null, true, check.status));
    } else {
      await fail(ctx, job, "PERMANENT", `Instagram cannot download the video: ${job.public_video_url} returned HTTP ${check.status}. Check the R2 public domain.`);
    }
    return false;
  }
  if (check.contentType && !/^(video\/|application\/octet-stream)/.test(check.contentType)) {
    await fail(ctx, job, "PERMANENT", `The video URL serves "${check.contentType}", not a video.`);
    return false;
  }

  const containerId = await ctx.ig.createReelContainer(ctx.token, ctx.account.instagram_user_id, {
    videoUrl: job.public_video_url,
    caption: job.caption,
    shareToFeed: job.share_to_feed,
    // cover_url is optional; Instagram picks a frame from the video by default.
  });
  await update(
    ctx,
    job,
    {
      publish_stage: "CONTAINER_CREATED",
      ig_container_id: containerId,
      container_created_at: ctx.d.now(),
      next_check_at: at(ctx.d, 30_000),
      lock_expires_at: ctx.d.now(),
      instagram_account_id: ctx.account.id,
    },
    "CONTAINER_CREATED",
    "Instagram is processing the video.",
    { containerId },
  );
  return false; // processing takes time: continue on a later tick
}

async function stagePollAndPublish(ctx: PipelineContext, job: JobRow): Promise<boolean> {
  const containerId = job.ig_container_id!;
  const { statusCode, status } = await ctx.ig.getContainerStatus(ctx.token, containerId);
  const age = ctx.d.now().getTime() - new Date(job.container_created_at ?? job.last_attempt_at ?? ctx.d.now()).getTime();

  if (statusCode === "IN_PROGRESS") {
    if (age > PROCESSING_TIMEOUT_MS) {
      await fail(ctx, job, "PERMANENT", "Instagram was still processing the video after 60 minutes.");
    } else {
      await update(ctx, job, { next_check_at: at(ctx.d, pollDelayMs(age)), lock_expires_at: ctx.d.now() }, "STATUS_POLLED", "Still processing on Instagram.");
    }
    return false;
  }
  if (statusCode === "ERROR") {
    await fail(ctx, job, "PERMANENT", `Instagram could not process the video${status ? `: ${status}` : "."} Check the video format (MP4, H.264, 9:16, 3s–15min).`);
    return false;
  }
  if (statusCode === "EXPIRED") {
    await fail(ctx, job, "PERMANENT", "The Instagram upload expired before it could be published. Retry to upload it again.");
    return false;
  }
  if (statusCode === "PUBLISHED") {
    // Already live (e.g. a previous publish response was lost). Do not publish again.
    await update(ctx, job, { publish_stage: "PUBLISH_REQUESTED" }, "RECONCILE", "Container already published; recording result.");
    return stageReconcile(ctx, job);
  }

  // FINISHED → check the rolling 24h quota, persist intent, then publish exactly once.
  const quota = await ctx.ig.getPublishingLimit(ctx.token, ctx.account.instagram_user_id);
  if (quota.quotaTotal !== null && quota.quotaUsage >= quota.quotaTotal) {
    await update(ctx, job, { next_check_at: at(ctx.d, QUOTA_DELAY_MS), lock_expires_at: ctx.d.now() }, "QUOTA_WAIT", `Instagram daily publishing limit reached (${quota.quotaUsage}/${quota.quotaTotal}); waiting.`);
    return false;
  }
  await update(ctx, job, { publish_stage: "PUBLISH_REQUESTED", transient_failures: 0 }, "PUBLISH_REQUESTED", "Publishing to Instagram.");

  let mediaId: string;
  try {
    mediaId = await ctx.ig.publishContainer(ctx.token, ctx.account.instagram_user_id, containerId);
  } catch (err) {
    // Outcome unknown (or rejected). Ask Instagram what actually happened before doing anything else.
    await logEvent(ctx.d.db, { postId: job.id, attemptId: job.attempt_id, eventType: "PUBLISH_ERROR", message: describeError(err) });
    if (classifyError(err) === "AUTH") {
      ctx.authFailed = true;
      await markAccountInvalid(ctx.d.db, ctx.account, describeError(err));
    }
    return stageReconcile(ctx, job, err);
  }
  await finalize(ctx, job, mediaId, "Published to Instagram.");
  return false;
}

/** PUBLISH_REQUESTED with unknown outcome: find out from Instagram, never re-publish blindly. */
async function stageReconcile(ctx: PipelineContext, job: JobRow, publishError?: unknown): Promise<boolean> {
  const containerId = job.ig_container_id!;
  let statusCode: string;
  try {
    statusCode = (await ctx.ig.getContainerStatus(ctx.token, containerId)).statusCode;
  } catch (err) {
    const tries = job.transient_failures + 1;
    if (tries >= MAX_RECONCILE_ATTEMPTS || classifyError(err) === "AUTH") {
      await fail(ctx, job, "AMBIGUOUS", `Could not confirm the result with Instagram: ${describeError(publishError ?? err)}`);
    } else {
      await update(ctx, job, { transient_failures: tries, next_check_at: at(ctx.d, backoffMs(tries)), lock_expires_at: ctx.d.now() }, "RECONCILE", `Result unknown; will check with Instagram again. (${describeError(err)})`);
    }
    return false;
  }

  if (statusCode === "PUBLISHED") {
    const since = new Date(job.container_created_at ?? job.last_attempt_at ?? 0).getTime() - 60_000;
    const mediaId = await ctx.ig
      .listRecentMedia(ctx.token, ctx.account.instagram_user_id, 25)
      .then((recent) => recent.find((m) => (m.caption ?? "") === job.caption && (!m.timestamp || Date.parse(m.timestamp) >= since))?.id ?? null)
      .catch(() => null); // best effort: the Reel is published either way
    await finalize(ctx, job, mediaId, mediaId ? "Confirmed published on Instagram." : "Instagram reports the Reel as published (media id not found).");
    return false;
  }
  if (statusCode === "FINISHED") {
    // Provably not published yet (status would be PUBLISHED). Safe to publish with the same container.
    if (publishError && classifyError(publishError) === "PERMANENT") {
      await fail(ctx, job, "PERMANENT", describeError(publishError), publishError instanceof GraphError ? String(publishError.code) : null);
      return false;
    }
    if (publishError && classifyError(publishError) === "AUTH") {
      await requeue(ctx, job, 0, "Instagram authorization problem; reconnect to continue.", false);
      return false;
    }
    const tries = job.transient_failures + 1;
    if (tries >= MAX_TRANSIENT_FAILURES) {
      await fail(ctx, job, "TRANSIENT_EXHAUSTED", `Publishing kept failing: ${describeError(publishError)}`);
      return false;
    }
    await update(
      ctx,
      job,
      { publish_stage: "CONTAINER_CREATED", transient_failures: tries, next_check_at: at(ctx.d, publishError ? backoffMs(tries) : 0), lock_expires_at: ctx.d.now() },
      "RECONCILE",
      "Confirmed not published yet; will publish again with the same upload.",
    );
    return false;
  }
  if (statusCode === "IN_PROGRESS") {
    await update(ctx, job, { next_check_at: at(ctx.d, 60_000), lock_expires_at: ctx.d.now() }, "RECONCILE", "Instagram still processing; checking again.");
    return false;
  }
  // ERROR / EXPIRED: the container was never published.
  await fail(ctx, job, "PERMANENT", `Instagram reported the upload as ${statusCode.toLowerCase()}; it was not published.`);
  return false;
}

/** Advance one owned job by one stage. Errors are classified and persisted; never thrown (except DB loss). */
export async function advanceJob(ctx: PipelineContext, job: JobRow): Promise<void> {
  try {
    switch (job.publish_stage) {
      case "CLAIMED":
        await stageCreateContainer(ctx, job);
        return;
      case "CONTAINER_CREATED":
        await stagePollAndPublish(ctx, job);
        return;
      case "PUBLISH_REQUESTED":
        await stageReconcile(ctx, job);
        return;
      default:
        await fail(ctx, job, "PERMANENT", `Unknown publishing stage: ${String(job.publish_stage)}`);
    }
  } catch (err) {
    // Errors here come from steps that did not send media_publish (that path handles its own errors).
    await handleError(ctx, job, err);
  }
}

