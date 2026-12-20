import * as React from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import type { PostDto } from "@reels/shared";
import { errorMessage } from "@/lib/api";
import { formatDate, formatTime, relativeTime, zoneAbbr } from "@/lib/datetime";
import { useSelection } from "@/lib/useSelection";
import { useConfirm } from "@/components/ConfirmDialog";
import { EmptyState, ErrorState, PageHeader, Spinner, VideoThumb } from "@/components/common";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form-controls";
import { Skeleton, Tabs, TabsList, TabsTrigger } from "@/components/ui/misc";
import { CalendarClock, ListChecks, Pause, Play, Plus, TriangleAlert, X } from "@/components/icons";
import { PostActionsMenu, usePostActions } from "@/features/posts/PostActions";
import { PostDetailsSheet } from "@/features/posts/PostDetailsSheet";
import { useActivateDrafts, useBulkPostAction, usePosts, useShiftPosts } from "@/features/posts/usePosts";

const TABS = [
  { value: "PENDING", label: "Upcoming" },
  { value: "DRAFT", label: "Drafts" },
  { value: "SCHEDULED", label: "Scheduled" },
  { value: "PAUSED", label: "Paused" },
  { value: "FAILED", label: "Needs attention" },
] as const;

export function QueuePage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab")! : "PENDING";
  const [open, setOpen] = React.useState<string | null>(null);

  const q = usePosts({ status: tab, order: tab === "FAILED" ? "desc" : "asc", pageSize: 500 }, { refetchInterval: 30_000 });
  const posts = React.useMemo(() => q.data?.items ?? [], [q.data]);
  const ids = React.useMemo(() => posts.map((p) => p.id), [posts]);
  const sel = useSelection(ids);
  const { run, dialogs } = usePostActions();
  const confirm = useConfirm();
  const bulk = useBulkPostAction();
  const shift = useShiftPosts();
  const activate = useActivateDrafts();

  const chosen = posts.filter((p) => sel.selected.has(p.id));
  const canPause = chosen.filter((p) => p.status === "SCHEDULED");
  const canResume = chosen.filter((p) => p.status === "PAUSED");
  const canMove = chosen.filter((p) => ["DRAFT", "SCHEDULED", "PAUSED"].includes(p.status));
  const draftsHere = posts.filter((p) => p.status === "DRAFT");

  async function doBulk(action: "pause" | "resume" | "unschedule", list: PostDto[]) {
    if (action === "unschedule" && !(await confirm({ title: `Unschedule ${list.length} Reel${list.length === 1 ? "" : "s"}?`, body: "They won't be posted. The videos stay in your library.", confirmLabel: "Unschedule", destructive: true }))) return;
    try {
      const r = await bulk.mutateAsync({ action, postIds: list.map((p) => p.id) });
      const failed = r.results.filter((x) => !x.ok);
      toast[failed.length ? "warning" : "success"](`${r.succeeded} updated${failed.length ? `, ${failed.length} skipped: ${failed[0]!.reason}` : "."}`);
      sel.clear();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function doShift(days: number) {
    try {
      const r = await shift.mutateAsync({ postIds: canMove.map((p) => p.id), shiftDays: days });
      toast.success(`${r.moved} Reel${r.moved === 1 ? "" : "s"} moved ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ${days > 0 ? "later" : "earlier"}.`);
      sel.clear();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function doActivate(list?: PostDto[]) {
    try {
      const r = await activate.mutateAsync(list?.map((p) => p.id));
      toast[r.skipped.length ? "warning" : "success"](`${r.activated} activated${r.skipped.length ? `, ${r.skipped.length} skipped because their time has passed` : "."}`);
      sel.clear();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  // Group by local day of each post.
  const groups = React.useMemo(() => {
    const m = new Map<string, PostDto[]>();
    for (const p of posts) {
      const k = formatDate(p.scheduledAtUtc, p.timezone);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()];
  }, [posts]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Queue"
        description="Everything waiting to be posted. Pause, reschedule or publish individual Reels."
        actions={
          <Button variant="primary" onClick={() => navigate("/schedule")}>
            <Plus /> New schedule
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setParams(v === "PENDING" ? {} : { tab: v }, { replace: true })}>
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === "DRAFT" && draftsHere.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-accent-soft px-4 py-3 text-sm">
          Drafts are saved but won't post until you activate them.
          <Button size="sm" variant="primary" disabled={activate.isPending} onClick={() => doActivate()}>
            {activate.isPending && <Spinner />} Activate all drafts
          </Button>
        </div>
      )}

      {sel.count > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-surface px-3 py-2 shadow-sm" role="toolbar" aria-label="Bulk actions">
          <span className="text-sm font-medium" data-testid="selected-count">
            {sel.count} selected
          </span>
          <span className="mx-1 h-5 w-px bg-border" />
          {chosen.some((p) => p.status === "DRAFT") && (
            <Button size="sm" variant="primary" onClick={() => doActivate(chosen.filter((p) => p.status === "DRAFT"))}>
              <Play /> Activate
            </Button>
          )}
          <Button size="sm" disabled={!canPause.length || bulk.isPending} onClick={() => doBulk("pause", canPause)}>
            <Pause /> Pause
          </Button>
          <Button size="sm" disabled={!canResume.length || bulk.isPending} onClick={() => doBulk("resume", canResume)}>
            <Play /> Resume
          </Button>
          <ShiftControl disabled={!canMove.length || shift.isPending} onShift={doShift} />
          <Button size="sm" variant="ghost" disabled={!canMove.length || bulk.isPending} onClick={() => doBulk("unschedule", canMove)}>
            <X /> Unschedule
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={sel.clear}>
            Clear selection
          </Button>
        </div>
      )}

      {q.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !posts.length ? (
        <EmptyState
          icon={tab === "FAILED" ? ListChecks : CalendarClock}
          title={tab === "FAILED" ? "Nothing needs attention" : "Nothing here yet"}
          body={tab === "FAILED" ? "Reels that fail to publish show up here with what went wrong." : "Create a schedule to fill the queue."}
          action={tab !== "FAILED" ? <Button onClick={() => navigate("/schedule")}>Create schedule</Button> : undefined}
        />
      ) : (
        <div className="space-y-5">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Checkbox aria-label="Select all posts" checked={sel.allSelected} onCheckedChange={sel.toggleAll} />
            Select all ({posts.length})
          </label>
          {groups.map(([day, list]) => (
            <section key={day} aria-label={day}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{day}</h2>
              <ul className="divide-y rounded-lg border bg-surface">
                {list.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2.5" data-testid="queue-row">
                    <Checkbox aria-label={`Select ${p.videoTitle}`} checked={sel.isSelected(p.id)} onCheckedChange={() => sel.toggle(p.id)} />
                    <div className="w-16 shrink-0 text-sm tabular-nums sm:w-20">
                      {formatTime(p.scheduledAtUtc, p.timezone)}
                      <span className="block text-[11px] text-muted-foreground">{zoneAbbr(p.timezone, new Date(p.scheduledAtUtc))}</span>
                    </div>
                    <VideoThumb src={p.thumbnailUrl} className="hidden h-11 w-6 shrink-0 sm:block" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                      <button className="min-w-0 text-left sm:flex-1" onClick={() => setOpen(p.id)}>
                      <span className="block truncate text-sm font-medium hover:underline">{p.videoTitle}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {p.status === "FAILED" ? (
                          <span className="inline-flex items-center gap-1 text-danger">
                            <TriangleAlert className="size-3" /> {p.failureKind === "AMBIGUOUS" ? "Check Instagram before retrying" : (p.errorMessage ?? "Failed")}
                          </span>
                        ) : p.status === "PROCESSING" ? (
                          "Publishing…"
                        ) : (
                          relativeTime(p.scheduledAtUtc)
                        )}
                      </span>
                      </button>
                      <StatusBadge status={p.status} className="self-start sm:self-auto" />
                    </div>
                    <PostActionsMenu post={p} run={run} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <PostDetailsSheet postId={open} onClose={() => setOpen(null)} run={run} />
      {dialogs}
    </div>
  );
}

function ShiftControl({ disabled, onShift }: { disabled: boolean; onShift: (days: number) => void }) {
  const [days, setDays] = React.useState(1);
  return (
    <span className="flex items-center gap-1">
      <Input type="number" aria-label="Days to shift" className="h-8 w-16" min={-365} max={365} value={days} onChange={(e) => setDays(Math.max(-365, Math.min(365, Math.trunc(Number(e.target.value)) || 0)))} />
      <Button size="sm" disabled={disabled || days === 0} onClick={() => onShift(days)}>
        <CalendarClock /> Shift days
      </Button>
    </span>
  );
}
