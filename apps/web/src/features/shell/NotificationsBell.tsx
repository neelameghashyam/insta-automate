import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import type { NotificationDto } from "@reels/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { relativeTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { Popover } from "radix-ui";
import { Bell, CircleCheck, CircleX, TriangleAlert, HardDrive, InstagramGlyph } from "@/components/icons";

const ICONS: Record<NotificationDto["type"], { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  PUBLISHED: { icon: CircleCheck, tone: "text-st-published" },
  FAILED: { icon: CircleX, tone: "text-danger" },
  AUTH_EXPIRED: { icon: InstagramGlyph, tone: "text-danger" },
  STORAGE_LOW: { icon: HardDrive, tone: "text-st-paused" },
  SCHEDULER_STALLED: { icon: TriangleAlert, tone: "text-st-paused" },
};

export function NotificationsBell() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.notifications,
    queryFn: () => api<{ items: NotificationDto[]; unread: number }>("/notifications"),
    refetchInterval: 60_000,
  });
  const readAll = useMutation({
    mutationFn: () => api("/notifications/read-all", { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.notifications }),
  });
  const unread = data?.unread ?? 0;

  return (
    <Popover.Root onOpenChange={(open) => !open && unread > 0 && readAll.mutate()}>
      <Popover.Trigger asChild>
        <button className="relative grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
          <Bell className="size-4" />
          {unread > 0 && <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-4 text-accent-foreground">{unread > 9 ? "9+" : unread}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(360px,calc(100vw-1.5rem))] rounded-xl border bg-surface shadow-lg animate-fade-in">
          <div className="border-b px-4 py-3 text-sm font-semibold">Notifications</div>
          <ul className="max-h-96 overflow-y-auto py-1">
            {!data?.items.length && <li className="px-4 py-8 text-center text-sm text-muted-foreground">You're all caught up.</li>}
            {data?.items.map((n) => {
              const { icon: Icon, tone } = ICONS[n.type];
              const inner = (
                <div className={cn("flex gap-3 px-4 py-2.5 transition-colors hover:bg-muted/60", !n.readAt && "bg-accent-soft/40")}>
                  <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-snug">{n.title}</p>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">{n.body}</p>}
                    <p className="mt-1 text-xs text-muted-foreground">{relativeTime(n.createdAt)}</p>
                  </div>
                </div>
              );
              return (
                <li key={n.id}>
                  {n.link?.startsWith("/") ? (
                    <Popover.Close asChild>
                      <Link to={n.link}>{inner}</Link>
                    </Popover.Close>
                  ) : n.link ? (
                    <a href={n.link} target="_blank" rel="noreferrer">{inner}</a>
                  ) : (
                    inner
                  )}
                </li>
              );
            })}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
