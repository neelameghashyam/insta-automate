import { formatBytes } from "@reels/shared";
import { Progress } from "@/components/ui/misc";
import { HardDrive, TriangleAlert } from "@/components/icons";
import { useStorage } from "./useVideos";
import { cn } from "@/lib/utils";

export function StorageMeter({ className }: { className?: string }) {
  const { data } = useStorage();
  if (!data) return <div className={cn("h-[74px] animate-pulse rounded-lg border bg-surface", className)} />;
  const pct = data.limitBytes ? (data.usedBytes / data.limitBytes) * 100 : 0;
  return (
    <div className={cn("rounded-lg border bg-surface px-4 py-3", className)}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 font-medium">
          <HardDrive className="size-4 text-muted-foreground" /> R2 storage
        </span>
        <span className="text-muted-foreground tabular">
          {formatBytes(data.usedBytes)} / {formatBytes(data.limitBytes, 0)}
        </span>
      </div>
      <Progress value={pct} className="mt-2.5" tone={data.level === "critical" ? "danger" : data.level === "warning" ? "warning" : "accent"} label="Storage used" />
      {data.level !== "ok" && (
        <p className={cn("mt-2 flex items-center gap-1.5 text-xs", data.level === "critical" ? "text-danger" : "text-[oklch(0.5_0.12_70)] dark:text-st-paused")}>
          <TriangleAlert className="size-3.5" />
          {data.level === "critical" ? "Almost at your storage allowance. New uploads may be refused." : "Approaching your free-tier allowance."}
        </p>
      )}
    </div>
  );
}
