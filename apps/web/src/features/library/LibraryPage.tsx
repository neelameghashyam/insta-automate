import * as React from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { formatBytes, formatDuration, type VideoDto } from "@reels/shared";
import { PageHeader, EmptyState, ErrorState, VideoThumb } from "@/components/common";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, NativeSelect } from "@/components/ui/form-controls";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Skeleton } from "@/components/ui/misc";
import { useConfirm } from "@/components/ConfirmDialog";
import { CalendarClock, Ellipsis, Eye, FileSpreadsheet, Film, Pencil, Search, Trash, TriangleAlert, X } from "@/components/icons";
import { errorMessage } from "@/lib/api";
import { formatDateTime, browserTimeZone } from "@/lib/datetime";
import { useSelection } from "@/lib/useSelection";
import { useDebounced } from "@/lib/useDebounced";
import { cn } from "@/lib/utils";
import { CaptionImportDialog } from "./CaptionImportDialog";
import { Dropzone } from "./Dropzone";
import { StorageMeter } from "./StorageMeter";
import { VideoEditDialog, VideoPreviewDialog } from "./VideoDialogs";
import { useDeleteVideos, useVideos, type VideoQuery } from "./useVideos";
import { useUploadQueue } from "./uploadStore";

const SORTS: Record<string, { label: string; sort: VideoQuery["sort"]; order: VideoQuery["order"] }> = {
  newest: { label: "Newest first", sort: "created_at", order: "desc" },
  oldest: { label: "Oldest first", sort: "created_at", order: "asc" },
  name: { label: "Filename A–Z", sort: "filename", order: "asc" },
  nameDesc: { label: "Filename Z–A", sort: "filename", order: "desc" },
  status: { label: "Status", sort: "status", order: "asc" },
};

export function LibraryPage() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { queue } = useUploadQueue();
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState<NonNullable<VideoQuery["filter"]>>("all");
  const [sortKey, setSortKey] = React.useState("newest");
  const q = useDebounced(search.trim());
  const { data, isPending, error, refetch, isFetching } = useVideos({ q: q || undefined, filter, sort: SORTS[sortKey]!.sort, order: SORTS[sortKey]!.order });
  const items = React.useMemo(() => data?.items ?? [], [data]);
  const ids = React.useMemo(() => items.map((v) => v.id), [items]);
  const sel = useSelection(ids);
  const del = useDeleteVideos();
  const [editing, setEditing] = React.useState<VideoDto | null>(null);
  const [previewing, setPreviewing] = React.useState<VideoDto | null>(null);
  const [importing, setImporting] = React.useState(false);
  const tz = browserTimeZone();

  const addFiles = (files: File[]) => {
    const n = queue.add(files);
    if (n < files.length) toast.warning(`${files.length - n} file(s) were skipped. See the upload panel for details.`);
  };

  const deleteVideos = async (videos: VideoDto[]) => {
    const deletable = videos.filter((v) => v.postStatus !== "PUBLISHED" && v.postStatus !== "PROCESSING");
    if (deletable.length === 0) {
      toast.error("Published Reels are kept for your history and can't be deleted.");
      return;
    }
    const scheduled = deletable.filter((v) => v.postStatus && ["DRAFT", "SCHEDULED", "PAUSED"].includes(v.postStatus)).length;
    const ok = await confirm({
      title: deletable.length === 1 ? `Delete "${deletable[0]!.title}"?` : `Delete ${deletable.length} videos?`,
      body: (
        <>
          The video files are removed from R2 storage. This can't be undone.
          {scheduled > 0 && <> {scheduled} of them {scheduled === 1 ? "is" : "are"} scheduled and will be unscheduled.</>}
          {deletable.length < videos.length && <> {videos.length - deletable.length} published Reel(s) will be kept.</>}
        </>
      ),
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      const r = await del.mutateAsync(deletable.map((v) => v.id));
      sel.clear();
      toast.success(`Deleted ${r.deleted} video${r.deleted === 1 ? "" : "s"}.`);
      const skipped = r.results.filter((x) => !x.deleted);
      if (skipped.length) toast.warning(`${skipped.length} not deleted: ${skipped[0]!.reason}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const selectedVideos = items.filter((v) => sel.isSelected(v.id));
  const schedulable = selectedVideos.filter((v) => v.uploadStatus === "UPLOADED" && (!v.postStatus || v.postStatus === "CANCELLED" || v.postStatus === "FAILED"));
  const noVideosAtAll = !isPending && !error && items.length === 0 && !q && filter === "all";

  return (
    <>
      <PageHeader
        title="Library"
        description="All your uploaded Reels. Upload in bulk, edit captions, then schedule them."
        actions={
          data && data.total > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setImporting(true)}>
                <FileSpreadsheet /> Import captions
              </Button>
              <Button variant="primary" onClick={() => navigate("/schedule")}>
                <CalendarClock /> Create schedule
              </Button>
            </div>
          ) : null
        }
      />

      <div className="mb-6 grid gap-3 lg:grid-cols-[1fr_300px]">
        <Dropzone onFiles={addFiles} compact={!noVideosAtAll} />
        <StorageMeter />
      </div>

      {noVideosAtAll ? (
        <EmptyState icon={Film} title="No Reels yet" body="Drop your ready-made Reels above. Upload all 100 at once if you like; they go straight to your R2 bucket." />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by filename or title" className="pl-9" aria-label="Search videos" />
            </div>
            <NativeSelect value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="sm:w-44" aria-label="Filter">
              <option value="all">All videos</option>
              <option value="unscheduled">Unscheduled</option>
              <option value="scheduled">Scheduled</option>
              <option value="published">Published</option>
            </NativeSelect>
            <NativeSelect value={sortKey} onChange={(e) => setSortKey(e.target.value)} className="sm:w-44" aria-label="Sort">
              {Object.entries(SORTS).map(([k, s]) => (
                <option key={k} value={k}>{s.label}</option>
              ))}
            </NativeSelect>
          </div>

          <div className="mb-3 flex min-h-9 items-center gap-3 text-sm">
            <label className="flex items-center gap-2 text-muted-foreground">
              <Checkbox checked={sel.allSelected} onCheckedChange={() => sel.toggleAll()} aria-label="Select all videos" disabled={!items.length} />
              {sel.count > 0 ? <span className="font-medium text-foreground" data-testid="selected-count">{sel.count} selected</span> : <span>{data ? `${data.total} video${data.total === 1 ? "" : "s"}` : "Loading…"}</span>}
            </label>
            {isFetching && !isPending && <span className="text-xs text-muted-foreground">Updating…</span>}
            {sel.count > 0 && (
              <div className="ml-auto flex items-center gap-2 animate-fade-in">
                <Button size="sm" variant="primary" disabled={!schedulable.length} onClick={() => navigate("/schedule", { state: { videoIds: schedulable.map((v) => v.id) } })}>
                  <CalendarClock /> Schedule {schedulable.length || ""}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => deleteVideos(selectedVideos)}>
                  <Trash /> Delete
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={sel.clear} aria-label="Clear selection">
                  <X />
                </Button>
              </div>
            )}
          </div>

          {error ? (
            <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
          ) : isPending ? (
            <Grid>{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="aspect-[9/16]" />)}</Grid>
          ) : items.length === 0 ? (
            <EmptyState icon={Search} title="No matching videos" body="Try a different search or filter." />
          ) : (
            <Grid>
              {items.map((v) => (
                <VideoCard
                  key={v.id}
                  video={v}
                  tz={tz}
                  selected={sel.isSelected(v.id)}
                  onToggle={(range) => sel.toggle(v.id, { range })}
                  onPreview={() => setPreviewing(v)}
                  onEdit={() => setEditing(v)}
                  onDelete={() => deleteVideos([v])}
                  onSchedule={() => navigate("/schedule", { state: { videoIds: [v.id] } })}
                />
              ))}
            </Grid>
          )}
        </>
      )}

      <VideoEditDialog video={editing} onClose={() => setEditing(null)} />
      <CaptionImportDialog open={importing} onClose={() => setImporting(false)} />
      <VideoPreviewDialog video={previewing} onClose={() => setPreviewing(null)} />
    </>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">{children}</div>;
}

function VideoCard({
  video: v,
  tz,
  selected,
  onToggle,
  onPreview,
  onEdit,
  onDelete,
  onSchedule,
}: {
  video: VideoDto;
  tz: string;
  selected: boolean;
  onToggle: (range: boolean) => void;
  onPreview: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onSchedule: () => void;
}) {
  const canSchedule = v.uploadStatus === "UPLOADED" && (!v.postStatus || v.postStatus === "CANCELLED" || v.postStatus === "FAILED");
  const locked = v.postStatus === "PUBLISHED" || v.postStatus === "PROCESSING";
  return (
    <article
      className={cn("group relative overflow-hidden rounded-lg border bg-surface transition-shadow hover:shadow-md", selected && "ring-2 ring-accent ring-offset-1 ring-offset-background")}
      data-testid="video-card"
    >
      <button className="block w-full" onClick={onPreview} aria-label={`Preview ${v.title}`}>
        <VideoThumb src={v.thumbnailUrl} durationMs={v.durationMs} className="rounded-none" />
      </button>
      <div
        className={cn("absolute left-2 top-2 rounded-[5px] bg-surface/90 p-1 shadow-sm transition-opacity", !selected && "opacity-0 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100")}
        onClick={(e) => {
          e.preventDefault();
          onToggle(e.shiftKey);
        }}
      >
        <Checkbox checked={selected} aria-label={`Select ${v.title}`} onClick={(e) => e.stopPropagation()} onCheckedChange={() => onToggle(false)} />
      </div>
      {v.specWarnings.length > 0 && (
        <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-surface/90 text-st-paused shadow-sm" title={v.specWarnings.join("\n")}>
          <TriangleAlert className="size-3.5" />
        </span>
      )}
      <div className="grid gap-1.5 p-3">
        <div className="flex items-start gap-1">
          <h3 className="line-clamp-2 flex-1 text-[13px] font-medium leading-snug" title={v.title}>{v.title}</h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="-mr-1 -mt-0.5 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Actions for ${v.title}`}>
                <Ellipsis className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={onPreview}><Eye /> Preview</DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit title & caption</DropdownMenuItem>
              {canSchedule && <DropdownMenuItem onSelect={onSchedule}><CalendarClock /> Schedule</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive disabled={locked} onSelect={onDelete}><Trash /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="truncate text-xs text-muted-foreground" title={v.filename}>
          {formatBytes(v.fileSize)} · {formatDuration(v.durationMs)}
          {v.width && v.height ? ` · ${v.width}×${v.height}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {v.uploadStatus !== "UPLOADED" ? (
            <span className="text-xs text-muted-foreground">{v.uploadStatus === "PENDING" ? "Uploading…" : "Upload failed"}</span>
          ) : v.postStatus && v.postStatus !== "CANCELLED" ? (
            <StatusBadge status={v.postStatus} />
          ) : (
            <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs text-muted-foreground">Unscheduled</span>
          )}
        </div>
        {v.scheduledAtUtc && v.postStatus && ["DRAFT", "SCHEDULED", "PAUSED", "PUBLISHED"].includes(v.postStatus) && (
          <p className="text-xs text-muted-foreground tabular">{formatDateTime(v.scheduledAtUtc, tz)}</p>
        )}
      </div>
    </article>
  );
}
