import * as React from "react";
import { NavLink, Outlet } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { DashboardSummaryDto } from "@reels/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { useAuth } from "@/features/auth/AuthProvider";
import { NotificationsBell } from "./NotificationsBell";
import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/misc";
import {
  CalendarDays,
  Film,
  HistoryIcon,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Settings,
  CalendarClock,
} from "@/components/icons";
import { UploadTray } from "@/features/library/UploadTray";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/library", label: "Library", icon: Film },
  { to: "/schedule", label: "Schedule", icon: CalendarClock },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/queue", label: "Queue", icon: ListChecks },
  { to: "/history", label: "History", icon: HistoryIcon },
  { to: "/settings", label: "Settings", icon: Settings },
];

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <div className="brand-gradient grid size-7 place-items-center rounded-md text-white">
        <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden="true">
          <path d="M8 5.5v13l10-6.5z" />
        </svg>
      </div>
      <span className="text-[15px] font-semibold tracking-tight">Reels Scheduler</span>
    </div>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="grid gap-0.5" aria-label="Main">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              isActive && "bg-muted font-medium text-foreground",
            )
          }
        >
          <Icon className="size-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

function AutomationPill() {
  const { data } = useQuery({
    queryKey: qk.dashboard,
    queryFn: () => api<DashboardSummaryDto>("/dashboard"),
    refetchInterval: 60_000,
  });
  if (!data) return null;
  const on = data.publishingEnabled;
  const warn = data.instagram.status !== "CONNECTED" || data.scheduler.stalled;
  return (
    <NavLink
      to={warn ? "/settings" : "/"}
      className={cn(
        "hidden items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium sm:inline-flex",
        warn
          ? "border-danger/30 bg-danger-soft text-danger"
          : on
            ? "border-st-published/30 bg-st-published/10 text-st-published"
            : "border-st-paused/40 bg-st-paused/10 text-[oklch(0.5_0.12_70)] dark:text-st-paused",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          warn ? "bg-danger" : on ? "bg-st-published animate-pulse-dot" : "bg-st-paused",
        )}
      />
      {warn
        ? data.instagram.status !== "CONNECTED"
          ? "Instagram not connected"
          : "Scheduler delayed"
        : on
          ? "Automation on"
          : "Automation paused"}
    </NavLink>
  );
}

export function AppShell() {
  const { me, logout } = useAuth();
  const [menuOpen, setMenuOpen] = React.useState(false);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r bg-surface px-3 py-5 lg:flex">
        <Brand />
        <Nav />
        <div className="mt-auto px-2 text-xs text-muted-foreground">
          Publishing runs in the cloud. You can close this tab.
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur sm:px-6">
          <Button
            variant="ghost"
            size="icon-sm"
            className="lg:hidden"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
          >
            <Menu />
          </Button>
          <div className="lg:hidden">
            <Brand />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <AutomationPill />
            <NotificationsBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="grid size-8 place-items-center rounded-full bg-muted text-xs font-semibold uppercase"
                  aria-label="Account menu"
                >
                  {me.email.slice(0, 1)}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <div className="px-2.5 py-1.5 text-xs text-muted-foreground">{me.email}</div>
                <DropdownMenuItem onSelect={() => void logout()}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
          {/* Pages are lazy-loaded; keep the shell visible while one downloads. */}
          <React.Suspense
            fallback={
              <div className="flex justify-center py-16" aria-busy="true">
                <Spinner />
              </div>
            }
          >
            <Outlet />
          </React.Suspense>
        </main>
      </div>

      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogContent side="right" className="max-w-[280px] gap-6 px-3 py-5">
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <Brand />
          <Nav onNavigate={() => setMenuOpen(false)} />
        </DialogContent>
      </Dialog>
      <UploadTray />
    </div>
  );
}
