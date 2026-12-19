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
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { LibraryPage } from "@/features/library/LibraryPage";
import { SchedulePage } from "@/features/schedule/SchedulePage";
import { CalendarPage } from "@/features/calendar/CalendarPage";
import { QueuePage } from "@/features/queue/QueuePage";
import { HistoryPage } from "@/features/history/HistoryPage";
import { SettingsPage } from "@/features/settings/SettingsPage";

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
          <Toaster position="bottom-right" richColors closeButton toastOptions={{ className: "font-sans" }} />
        </ConfirmProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
