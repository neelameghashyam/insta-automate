import { STATUS_LABELS, type PostStatus } from "@reels/shared";
import { cn } from "@/lib/utils";

export const STATUS_STYLES: Record<PostStatus, { dot: string; badge: string; bar: string }> = {
  DRAFT: { dot: "bg-st-draft", badge: "text-st-draft bg-st-draft/10 border-st-draft/20", bar: "border-l-st-draft" },
  SCHEDULED: { dot: "bg-st-scheduled", badge: "text-st-scheduled bg-st-scheduled/10 border-st-scheduled/20", bar: "border-l-st-scheduled" },
  PAUSED: { dot: "bg-st-paused", badge: "text-[oklch(0.5_0.12_70)] bg-st-paused/15 border-st-paused/30 dark:text-st-paused", bar: "border-l-st-paused" },
  PROCESSING: { dot: "bg-st-processing animate-pulse-dot", badge: "text-st-processing bg-st-processing/10 border-st-processing/20", bar: "border-l-st-processing" },
  PUBLISHED: { dot: "bg-st-published", badge: "text-st-published bg-st-published/10 border-st-published/20", bar: "border-l-st-published" },
  FAILED: { dot: "bg-st-failed", badge: "text-st-failed bg-st-failed/10 border-st-failed/20", bar: "border-l-st-failed" },
  CANCELLED: { dot: "bg-st-cancelled", badge: "text-muted-foreground bg-muted border-border line-through", bar: "border-l-st-cancelled" },
};

export function StatusBadge({ status, className }: { status: PostStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium", STATUS_STYLES[status].badge, className)}>
      <span className={cn("size-1.5 rounded-full", STATUS_STYLES[status].dot)} aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function StatusDot({ status, className }: { status: PostStatus; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", STATUS_STYLES[status].dot, className)} aria-label={STATUS_LABELS[status]} />;
}
