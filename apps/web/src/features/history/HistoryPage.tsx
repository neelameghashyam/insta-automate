import * as React from "react";
import { useSearchParams } from "react-router";
import type { PostDto } from "@reels/shared";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/datetime";
import { EmptyState, ErrorState, PageHeader, VideoThumb } from "@/components/common";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/form-controls";
import { Skeleton } from "@/components/ui/misc";
import { ChevronLeft, ChevronRight, ExternalLink, HistoryIcon } from "@/components/icons";
import { PostActionsMenu, usePostActions } from "@/features/posts/PostActions";
import { PostDetailsSheet } from "@/features/posts/PostDetailsSheet";
import { usePosts } from "@/features/posts/usePosts";

const PAGE_SIZE = 50;
const STATUSES = [
  { value: "PUBLISHED", label: "Published" },
  { value: "FAILED", label: "Failed" },
  { value: "CANCELLED", label: "Unscheduled" },
  { value: "ALL", label: "Everything" },
];

/** "YYYY-MM-DD" in the browser's zone → ISO instant at local midnight. */
function startOfLocalDay(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y!, m! - 1, day!).toISOString();
}

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "PUBLISHED";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [open, setOpen] = React.useState<string | null>(null);
  const { run, dialogs } = usePostActions();

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  };

  const toExclusive = to ? (() => {
    const [y, m, d] = to.split("-").map(Number);
    return new Date(y!, m! - 1, d! + 1).toISOString();
  })() : undefined;
  const q = usePosts({ status, from: from ? startOfLocalDay(from) : undefined, to: toExclusive, order: "desc", page, pageSize: PAGE_SIZE });
  const posts = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <PageHeader title="History" description="Reels that were published, failed or were unscheduled." />

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Show" htmlFor="h-status">
          <NativeSelect id="h-status" value={status} onChange={(e) => update({ status: e.target.value === "PUBLISHED" ? "" : e.target.value })}>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="From" htmlFor="h-from">
          <Input id="h-from" type="date" value={from} max={to || undefined} onChange={(e) => update({ from: e.target.value })} />
        </Field>
        <Field label="To" htmlFor="h-to">
          <Input id="h-to" type="date" value={to} min={from || undefined} onChange={(e) => update({ to: e.target.value })} />
        </Field>
        {(from || to || status !== "PUBLISHED") && (
          <Button variant="ghost" onClick={() => setParams({}, { replace: true })}>
            Reset
          </Button>
        )}
      </div>

      {q.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !posts.length ? (
        <EmptyState icon={HistoryIcon} title="No Reels match" body={status === "PUBLISHED" && !from && !to ? "Published Reels appear here with a link to Instagram." : "Try a different filter or date range."} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-surface">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Reel</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Instagram</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {posts.map((p) => (
                  <HistoryRow key={p.id} post={p} onOpen={() => setOpen(p.id)} actions={<PostActionsMenu post={p} run={run} />} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {total} Reel{total === 1 ? "" : "s"}
            </span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button size="icon-sm" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                  <ChevronLeft />
                </Button>
                Page {page} of {pages}
                <Button size="icon-sm" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
                  <ChevronRight />
                </Button>
              </span>
            )}
          </div>
        </>
      )}
      <PostDetailsSheet postId={open} onClose={() => setOpen(null)} run={run} />
      {dialogs}
    </div>
  );
}

function HistoryRow({ post: p, onOpen, actions }: { post: PostDto; onOpen: () => void; actions: React.ReactNode }) {
  return (
    <tr data-testid="history-row">
      <td className="px-3 py-2">
        <button className="flex items-center gap-3 text-left" onClick={onOpen}>
          <VideoThumb src={p.thumbnailUrl} className="h-10 w-6 shrink-0" />
          <span className="max-w-64 truncate font-medium hover:underline">{p.videoTitle}</span>
        </button>
      </td>
      <td className="px-3 py-2">
        <StatusBadge status={p.status} />
        {p.status === "FAILED" && p.errorMessage && <p className="mt-1 max-w-72 truncate text-xs text-danger" title={p.errorMessage}>{p.errorMessage}</p>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTime(p.publishedAt ?? p.scheduledAtUtc, p.timezone)}</td>
      <td className="px-3 py-2">
        {p.instagramPermalink ? (
          <a href={p.instagramPermalink} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent hover:underline">
            Open <ExternalLink className="size-3.5" />
          </a>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className="px-3 py-2 text-right">{actions}</td>
    </tr>
  );
}
