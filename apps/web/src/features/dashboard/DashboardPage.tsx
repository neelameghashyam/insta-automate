import * as React from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import type { DashboardSummaryDto } from "@reels/shared";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { browserTimeZone, formatDateTime, humanizeTimes, relativeTime, zoneAbbr } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ConfirmDialog";
import { ErrorState, PageHeader, StatCard, VideoThumb } from "@/components/common";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress, Skeleton } from "@/components/ui/misc";
import { Activity, CalendarClock, CalendarDays, CircleAlert, CircleCheck, Clock, Film, InstagramGlyph, Pause, Play, TriangleAlert, Upload } from "@/components/icons";
import { StorageMeter } from "@/features/library/StorageMeter";
import { PostActionsMenu, usePostActions } from "@/features/posts/PostActions";
import { PostDetailsSheet } from "@/features/posts/PostDetailsSheet";
import { usePublishingToggle } from "@/features/settings/useSettings";

export function DashboardPage() {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: qk.dashboard, queryFn: () => api<DashboardSummaryDto>("/dashboard"), refetchInterval: 60_000 });
  const toggle = usePublishingToggle();
  const confirm = useConfirm();
  const { run, dialogs } = usePostActions();
  const [open, setOpen] = React.useState<string | null>(null);

  async function setPublishing(enabled: boolean) {
    if (!enabled && !(await confirm({ title: "Pause all publishing?", body: "Nothing will be posted until you turn it back on. Reels whose time passes while paused will post as soon as you resume.", confirmLabel: "Pause publishing" }))) return;
    toggle.mutate(enabled, {
      onSuccess: () => toast.success(enabled ? "Automatic publishing is on." : "Publishing paused."),
      onError: (e) => toast.error(errorMessage(e)),
    });
  }

  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Your Reels at a glance."
        actions={
          d &&
          (d.publishingEnabled ? (
            <Button onClick={() => setPublishing(false)} disabled={toggle.isPending}>
              <Pause /> Pause publishing
            </Button>
          ) : (
            <Button variant="primary" onClick={() => setPublishing(true)} disabled={toggle.isPending}>
              <Play /> Turn on publishing
            </Button>
          ))
        }
      />

      {!d ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <>
          <Banners d={d} onEnable={() => setPublishing(true)} />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label="Videos" value={d.counts.totalVideos} icon={Film} hint={`${d.counts.unscheduled} not scheduled`} />
            <StatCard label="Scheduled" value={d.counts.scheduled} icon={CalendarClock} tone="accent" hint={[d.counts.draft && `${d.counts.draft} drafts`, d.counts.paused && `${d.counts.paused} paused`].filter(Boolean).join(" · ") || undefined} />
            <StatCard label="Publishing now" value={d.counts.processing} icon={Clock} />
            <StatCard label="Published" value={d.counts.published} icon={CircleCheck} tone="success" />
            <StatCard label="Failed" value={d.counts.failed} icon={CircleAlert} tone={d.counts.failed ? "danger" : "default"} hint={d.counts.failed ? <Link className="underline" to="/queue?tab=FAILED">Review</Link> : undefined} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Next Reel</CardTitle>
              </CardHeader>
              <CardContent>
                {d.nextPost ? (
                  <div className="flex items-center gap-4" data-testid="next-post">
                    <VideoThumb src={d.nextPost.thumbnailUrl} className="h-24 w-14 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <button className="block max-w-full truncate text-left font-medium hover:underline" onClick={() => setOpen(d.nextPost!.id)}>
                        {d.nextPost.videoTitle}
                      </button>
                      <p className="text-sm text-muted-foreground">
                        {formatDateTime(d.nextPost.scheduledAtUtc, d.nextPost.timezone)} {zoneAbbr(d.nextPost.timezone, new Date(d.nextPost.scheduledAtUtc))}
                      </p>
                      <p className="text-sm font-medium text-accent">{relativeTime(d.nextPost.scheduledAtUtc)}</p>
                    </div>
                    <StatusBadge status={d.nextPost.status} />
                    <PostActionsMenu post={d.nextPost} run={run} />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nothing scheduled.{" "}
                    <Link className="text-accent underline" to="/schedule">
                      Create a schedule
                    </Link>
                    .
                  </p>
                )}
                <div className="mt-5">
                  <div className="mb-1.5 flex justify-between text-sm">
                    <span className="text-muted-foreground">Library progress</span>
                    <span className="tabular-nums">
                      {d.counts.published} of {d.counts.totalVideos} published
                    </span>
                  </div>
                  <Progress value={d.counts.totalVideos ? (d.counts.published / d.counts.totalVideos) * 100 : 0} tone="brand" label="Published share" />
                </div>
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Quick actions</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2">
                  <Button className="justify-start" onClick={() => navigate("/library")}>
                    <Upload /> Upload Reels
                  </Button>
                  <Button className="justify-start" onClick={() => navigate("/schedule")}>
                    <CalendarClock /> Create schedule
                  </Button>
                  <Button className="justify-start" onClick={() => navigate("/calendar")}>
                    <CalendarDays /> Open calendar
                  </Button>
                </CardContent>
              </Card>
              <StorageMeter />
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="size-4" /> Recent activity
              </CardTitle>
            </CardHeader>
            <CardContent>
              {d.recentActivity.length ? (
                <ol className="divide-y" aria-label="Recent activity">
                  {d.recentActivity.map((a) => (
                    <li key={a.id} className="flex items-start justify-between gap-4 py-2 text-sm">
                      <div className="min-w-0">
                        {a.videoTitle && a.postId ? (
                          <button className="font-medium hover:underline" onClick={() => setOpen(a.postId)}>
                            {a.videoTitle}
                          </button>
                        ) : (
                          a.videoTitle && <span className="font-medium">{a.videoTitle}</span>
                        )}
                        <p className={cn("text-muted-foreground", /FAIL|ERROR/.test(a.eventType) && "text-danger")}>{humanizeTimes(a.message, browserTimeZone())}</p>
                      </div>
                      <time className="shrink-0 text-xs text-muted-foreground" dateTime={a.createdAt}>
                        {relativeTime(a.createdAt)}
                      </time>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">No activity yet.</p>
              )}
            </CardContent>
          </Card>
        </>
      )}
      <PostDetailsSheet postId={open} onClose={() => setOpen(null)} run={run} />
      {dialogs}
    </div>
  );
}

function Banners({ d, onEnable }: { d: DashboardSummaryDto; onEnable: () => void }) {
  const items: { tone: "danger" | "warning" | "info"; text: React.ReactNode; action?: React.ReactNode }[] = [];
  if (d.instagram.status !== "CONNECTED")
    items.push({
      tone: d.instagram.status === "INVALID" ? "danger" : "warning",
      text: d.instagram.status === "INVALID" ? "Instagram needs to be reconnected. Scheduled Reels can't post until you do." : "Connect your Instagram account so Reels can be published.",
      action: (
        <Button size="sm" asChild>
          <Link to="/settings#instagram">
            <InstagramGlyph className="size-4" /> {d.instagram.status === "INVALID" ? "Reconnect" : "Connect"}
          </Link>
        </Button>
      ),
    });
  else if (!d.publishingEnabled)
    items.push({
      tone: "warning",
      text: "Automatic publishing is off. Scheduled Reels will wait until you turn it on.",
      action: (
        <Button size="sm" variant="primary" onClick={onEnable}>
          Turn on
        </Button>
      ),
    });
  if (d.scheduler.stalled) items.push({ tone: "danger", text: "The scheduler hasn't run recently. Check the Cloudflare cron trigger in Settings → Scheduler health." });
  if (d.counts.failed > 0)
    items.push({
      tone: "danger",
      text: `${d.counts.failed} Reel${d.counts.failed === 1 ? "" : "s"} failed to publish.`,
      action: (
        <Button size="sm" asChild>
          <Link to="/queue?tab=FAILED">Review</Link>
        </Button>
      ),
    });
  if (!items.length) return null;
  return (
    <div className="space-y-2">
      {items.map((b, i) => (
        <div
          key={i}
          role={b.tone === "danger" ? "alert" : "status"}
          className={cn("flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm", b.tone === "danger" ? "border-danger/40 bg-danger-soft" : "border-st-paused/40 bg-st-paused/10")}
        >
          <span className="flex items-center gap-2">
            <TriangleAlert className={cn("size-4 shrink-0", b.tone === "danger" ? "text-danger" : "text-st-paused")} />
            {b.text}
          </span>
          {b.action}
        </div>
      ))}
    </div>
  );
}
