import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import * as React from "react";
import { createQueryClient } from "@/lib/queryClient";
import { AuthProvider } from "@/features/auth/AuthProvider";
import { AppShell } from "@/features/shell/AppShell";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import { TooltipProvider } from "@/components/ui/misc";
import { UploadProvider } from "@/features/library/uploadStore";

// Route-level code splitting: each page loads on first visit.
const lazyPage = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  React.lazy(() => load().then((m) => ({ default: m[name] })));
const DashboardPage = lazyPage(() => import("@/features/dashboard/DashboardPage"), "DashboardPage");
const LibraryPage = lazyPage(() => import("@/features/library/LibraryPage"), "LibraryPage");
const SchedulePage = lazyPage(() => import("@/features/schedule/SchedulePage"), "SchedulePage");
const CalendarPage = lazyPage(() => import("@/features/calendar/CalendarPage"), "CalendarPage");
const QueuePage = lazyPage(() => import("@/features/queue/QueuePage"), "QueuePage");
const HistoryPage = lazyPage(() => import("@/features/history/HistoryPage"), "HistoryPage");
const SettingsPage = lazyPage(() => import("@/features/settings/SettingsPage"), "SettingsPage");

function useSystemDarkMode() {
  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
}

export function App() {
  const [queryClient] = React.useState(createQueryClient);
  useSystemDarkMode();
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ConfirmProvider>
          <BrowserRouter>
            <AuthProvider>
              <UploadProvider>
                <Routes>
                  <Route element={<AppShell />}>
                    <Route index element={<DashboardPage />} />
                    <Route path="library" element={<LibraryPage />} />
                    <Route path="schedule" element={<SchedulePage />} />
                    <Route path="calendar" element={<CalendarPage />} />
                    <Route path="queue" element={<QueuePage />} />
                    <Route path="history" element={<HistoryPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                </Routes>
              </UploadProvider>
            </AuthProvider>
          </BrowserRouter>
          <Toaster
            position="bottom-right"
            richColors
            closeButton
            toastOptions={{ className: "font-sans" }}
          />
        </ConfirmProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
