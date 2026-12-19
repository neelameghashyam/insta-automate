import * as React from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { STATUS_LABELS, isEditable, isValidLocalDate, todayInTimeZone, utcToLocalParts, type Paged, type PostDto, type PostStatus, type SettingsDto } from "@reels/shared";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { formatDate, formatTime, zoneAbbr } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { ErrorState, PageHeader, Spinner } from "@/components/common";
import { STATUS_STYLES } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/misc";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { usePostActions } from "@/features/posts/PostActions";
import { PostDetailsSheet } from "@/features/posts/PostDetailsSheet";
import { useInvalidateAll } from "@/features/library/useVideos";
import { dropTarget, groupByLocalDate, shiftAnchor, utcRange, visibleDays, type CalendarView } from "./calendarGrid";

const WEEKDAY_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LEGEND: PostStatus[] = ["DRAFT", "SCHEDULED", "PAUSED", "PROCESSING", "PUBLISHED", "FAILED"];

export function CalendarPage() {
  const settingsQ = useQuery({ queryKey: qk.settings, queryFn: () => api<SettingsDto>("/settings") });
  if (settingsQ.isError) return <ErrorState message={errorMessage(settingsQ.error)} onRetry={() => settingsQ.refetch()} />;
  if (!settingsQ.data)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  return <Calendar tz={settingsQ.data.defaultTimezone} />;
}

function Calendar({ tz }: { tz: string }) {
  const [params, setParams] = useSearchParams();
  const today = todayInTimeZone(tz);
  const view = (["month", "week", "day"] as const).find((v) => v === params.get("view")) ?? "month";
  const anchorParam = params.get("date");
  const anchor = anchorParam && isValidLocalDate(anchorParam) ? anchorParam : today;
  const go = (patch: { view?: CalendarView; date?: string }) => setParams({ view: patch.view ?? view, date: patch.date ?? anchor }, { replace: true });

  const days = React.useMemo(() => visibleDays(view, anchor), [view, anchor]);
  const range = React.useMemo(() => utcRange(days, tz), [days, tz]);
  const queryParams = React.useMemo(() => ({ status: "ALL", ...range, pageSize: 500, order: "asc" as const }), [range]);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: qk.posts(queryParams),
    queryFn: ({ signal }) => api<Paged<PostDto>>("/posts", { query: queryParams, signal }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
  const posts = React.useMemo(() => (q.data?.items ?? []).filter((p) => p.status !== "CANCELLED"), [q.data]);
  const byDay = React.useMemo(() => groupByLocalDate(posts, tz), [posts, tz]);

  const [open, setOpen] = React.useState<string | null>(null);
  const { run, dialogs } = usePostActions();
  const invalidate = useInvalidateAll();

  const move = useMutation({
    mutationFn: ({ post, target }: { post: PostDto; target: ReturnType<typeof dropTarget> }) =>
      api<PostDto>(`/posts/${post.id}/reschedule`, { method: "POST", body: { localDate: target.localDate, localTime: target.localTime, timezone: target.timezone } }),
    onMutate: async ({ post, target }) => {
      await qc.cancelQueries({ queryKey: qk.posts(queryParams) });
      const prev = qc.getQueryData<Paged<PostDto>>(qk.posts(queryParams));
      qc.setQueryData<Paged<PostDto>>(qk.posts(queryParams), (old) => old && { ...old, items: old.items.map((p) => (p.id === post.id ? { ...p, scheduledAtUtc: target.scheduledAtUtc } : p)) });
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.posts(queryParams), ctx.prev);
      toast.error(errorMessage(e));
    },
    onSuccess: (_r, { post, target }) => toast.success(`“${post.videoTitle}” moved to ${formatDate(target.scheduledAtUtc, tz)}.`),
    onSettled: () => invalidate(),
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  function onDragEnd(e: DragEndEvent) {
    const post = posts.find((p) => p.id === e.active.id);
    const date = e.over?.id as string | undefined;
    if (!post || !date) return;
    const target = dropTarget(post, date, tz);
    if (target.delta === 0) return;
    if (date < today) return void toast.error("Pick a day that hasn't passed.");
    move.mutate({ post, target });
  }

  const title =
    view === "month"
      ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${anchor}T12:00:00Z`))
      : view === "week"
        ? `${formatDate(`${days[0]}T12:00:00Z`, "UTC")} – ${formatDate(`${days[6]}T12:00:00Z`, "UTC")}`
        : formatDate(`${anchor}T12:00:00Z`, "UTC");

  return (
    <div className="space-y-4">
      <PageHeader title="Calendar" description={`Times shown in ${tz} (${zoneAbbr(tz)}). Drag a Reel to another day to move it.`} />

      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon-sm" aria-label="Previous" onClick={() => go({ date: shiftAnchor(view, anchor, -1) })}>
          <ChevronLeft />
        </Button>
        <Button size="sm" onClick={() => go({ date: today })}>
          Today
        </Button>
        <Button size="icon-sm" aria-label="Next" onClick={() => go({ date: shiftAnchor(view, anchor, 1) })}>
          <ChevronRight />
        </Button>
        <h2 className="ml-2 text-lg font-semibold tracking-tight" data-testid="calendar-title">
          {title}
        </h2>
        {(q.isFetching || move.isPending) && <Spinner className="ml-1" />}
        <Tabs value={view} onValueChange={(v) => go({ view: v as CalendarView })} className="ml-auto">
          <TabsList>
            <TabsTrigger value="month">Month</TabsTrigger>
            <TabsTrigger value="week">Week</TabsTrigger>
            <TabsTrigger value="day">Day</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground" aria-label="Legend">
        {LEGEND.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", STATUS_STYLES[s].dot)} />
            {STATUS_LABELS[s]}
          </li>
        ))}
      </ul>

      {q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : view === "day" ? (
        <DayView posts={byDay.get(anchor) ?? []} tz={tz} onOpen={setOpen} />
      ) : (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <div className="overflow-hidden rounded-lg border bg-surface">
            <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-medium text-muted-foreground">
              {WEEKDAY_HEADERS.map((d) => (
                <div key={d} className="py-1.5">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {days.map((d) => (
                <DayCell
                  key={d}
                  date={d}
                  tall={view === "week"}
                  muted={view === "month" && d.slice(0, 7) !== anchor.slice(0, 7)}
                  today={d === today}
                  past={d < today}
                  posts={byDay.get(d) ?? []}
                  tz={tz}
                  onOpen={setOpen}
                  onDay={() => go({ view: "day", date: d })}
                />
              ))}
            </div>
          </div>
        </DndContext>
      )}

      <PostDetailsSheet postId={open} onClose={() => setOpen(null)} run={run} />
      {dialogs}
    </div>
  );
}

function DayCell({ date, tall, muted, today, past, posts, tz, onOpen, onDay }: { date: string; tall: boolean; muted: boolean; today: boolean; past: boolean; posts: PostDto[]; tz: string; onOpen: (id: string) => void; onDay: () => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: date, disabled: past });
  const max = tall ? 50 : 3;
  return (
    <div ref={setNodeRef} className={cn("min-h-28 border-b border-r p-1.5 [&:nth-child(7n)]:border-r-0", tall && "min-h-80", muted && "bg-muted/30", isOver && "bg-accent-soft")} data-testid={`day-${date}`}>
      <button onClick={onDay} className={cn("mb-1 flex size-6 items-center justify-center rounded-full text-xs", today ? "bg-accent font-semibold text-accent-foreground" : muted ? "text-muted-foreground" : "hover:bg-muted")} aria-label={`Open ${date}`}>
        {Number(date.slice(8))}
      </button>
      <ul className="space-y-1">
        {posts.slice(0, max).map((p) => (
          <PostChip key={p.id} post={p} tz={tz} onOpen={() => onOpen(p.id)} />
        ))}
        {posts.length > max && (
          <li>
            <button className="px-1 text-xs text-muted-foreground hover:underline" onClick={onDay}>
              +{posts.length - max} more
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function PostChip({ post, tz, onOpen }: { post: PostDto; tz: string; onOpen: () => void }) {
  const draggable = isEditable(post.status);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: post.id, disabled: !draggable });
  return (
    <li ref={setNodeRef} style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined} className={cn(isDragging && "relative z-20 opacity-80 shadow-lg")}>
      <button
        {...(draggable ? listeners : {})}
        {...(draggable ? attributes : {})}
        onClick={onOpen}
        className={cn("flex w-full items-center gap-1.5 rounded border-l-2 bg-muted/60 px-1.5 py-0.5 text-left text-xs hover:bg-muted", STATUS_STYLES[post.status].bar, draggable && "cursor-grab", post.status === "PUBLISHED" && "opacity-80")}
        title={`${post.videoTitle} · ${STATUS_LABELS[post.status]}`}
        aria-label={`${post.videoTitle}, ${formatTime(post.scheduledAtUtc, tz)}, ${STATUS_LABELS[post.status]}`}
        data-testid="calendar-chip"
      >
        <span className="shrink-0 tabular-nums text-muted-foreground">{utcToLocalParts(post.scheduledAtUtc, tz).localTime}</span>
        <span className="truncate">{post.videoTitle}</span>
      </button>
    </li>
  );
}

function DayView({ posts, tz, onOpen }: { posts: PostDto[]; tz: string; onOpen: (id: string) => void }) {
  const hours = new Map<number, PostDto[]>();
  for (const p of posts) {
    const h = Number(utcToLocalParts(p.scheduledAtUtc, tz).localTime.slice(0, 2));
    hours.set(h, [...(hours.get(h) ?? []), p]);
  }
  return (
    <ol className="divide-y rounded-lg border bg-surface" aria-label="Hours">
      {Array.from({ length: 24 }, (_, h) => (
        <li key={h} className="flex min-h-10 gap-3 px-3 py-1.5">
          <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">{String(h).padStart(2, "0")}:00</span>
          <ul className="flex flex-1 flex-wrap gap-1.5">
            {(hours.get(h) ?? []).map((p) => (
              <li key={p.id}>
                <button onClick={() => onOpen(p.id)} className={cn("flex items-center gap-2 rounded border-l-2 bg-muted/60 px-2 py-1 text-sm hover:bg-muted", STATUS_STYLES[p.status].bar)} data-testid="calendar-chip">
                  <span className="tabular-nums text-muted-foreground">{formatTime(p.scheduledAtUtc, tz)}</span>
                  {p.videoTitle}
                  <span className="text-xs text-muted-foreground">· {STATUS_LABELS[p.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
