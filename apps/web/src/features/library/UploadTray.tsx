import * as React from "react";
import { formatBytes } from "@reels/shared";
import { cn } from "@/lib/utils";
import { useUploadQueue } from "./uploadStore";
import type { UploadItem } from "./uploadQueue";
import { Progress } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { ChevronRight, CircleCheck, CircleX, CloudUpload, RotateCcw, X } from "@/components/icons";

const LABEL: Record<UploadItem["status"], string> = {
  queued: "Waiting",
  preparing: "Reading video",
  uploading: "Uploading",
  finalizing: "Finishing",
  done: "Uploaded",
  error: "Failed",
  cancelled: "Cancelled",
};

export function UploadRow({ item, onCancel, onRetry }: { item: UploadItem; onCancel: () => void; onRetry: () => void }) {
  const active = ["queued", "preparing", "uploading", "finalizing"].includes(item.status);
  return (
    <li className="grid gap-1.5 px-4 py-2.5" data-testid="upload-row">
      <div className="flex items-center gap-2">
        {item.status === "done" ? <CircleCheck className="size-4 shrink-0 text-st-published" /> : item.status === "error" ? <CircleX className="size-4 shrink-0 text-danger" /> : <CloudUpload className="size-4 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1 truncate text-sm" title={item.name}>{item.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular">
          {item.status === "uploading" ? `${Math.round(item.progress * 100)}%` : LABEL[item.status]}
        </span>
        {active && (
          <button onClick={onCancel} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Cancel ${item.name}`}>
            <X className="size-3.5" />
          </button>
        )}
        {(item.status === "error" || item.status === "cancelled") && (
          <button onClick={onRetry} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Retry ${item.name}`}>
            <RotateCcw className="size-3.5" />
          </button>
        )}
      </div>
      {active && <Progress value={item.progress * 100} className="h-1" label={`${item.name} upload progress`} />}
      {item.error && <p className="text-xs text-danger">{item.error}</p>}
      {!active && !item.error && <p className="text-xs text-muted-foreground">{formatBytes(item.size)}</p>}
    </li>
  );
}

/** Floating panel that keeps showing upload progress while you move around the app. */
export function UploadTray() {
  const { queue, items, summary } = useUploadQueue();
  const [collapsed, setCollapsed] = React.useState(false);
  if (items.length === 0) return null;
  return (
    <section aria-label="Uploads" className="fixed bottom-4 right-4 z-40 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-xl border bg-surface shadow-xl animate-slide-up">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <button className="flex flex-1 items-center gap-2 text-left text-sm font-medium" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
          <ChevronRight className={cn("size-4 transition-transform", !collapsed && "rotate-90")} />
          {summary.inProgress > 0 ? `Uploading ${summary.done} of ${summary.total}` : `${summary.done} uploaded${summary.failed ? `, ${summary.failed} failed` : ""}`}
        </button>
        {summary.inProgress === 0 && (
          <Button size="sm" variant="ghost" onClick={() => queue.clearFinished()}>
            Clear
          </Button>
        )}
      </header>
      {summary.inProgress > 0 && <Progress value={summary.progress * 100} tone="brand" className="h-1 rounded-none" label="Overall upload progress" />}
      {!collapsed && (
        <ul className="max-h-72 divide-y overflow-y-auto">
          {items.map((i) => (
            <UploadRow key={i.id} item={i} onCancel={() => queue.cancel(i.id)} onRetry={() => queue.retry(i.id)} />
          ))}
        </ul>
      )}
      {summary.inProgress === 0 && summary.done > 0 && !collapsed && (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Uploads are stored in Cloudflare R2.</p>
      )}
    </section>
  );
}
