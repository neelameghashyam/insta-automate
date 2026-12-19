import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InstagramStatusDto, SchedulerHealthDto, SettingsDto, SettingsPatch } from "@reels/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { useInvalidateAll } from "@/features/library/useVideos";

export function useSettings() {
  return useQuery({ queryKey: qk.settings, queryFn: () => api<SettingsDto>("/settings") });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsPatch) => api<SettingsDto>("/settings", { method: "PATCH", body: patch }),
    onSuccess: (s) => {
      qc.setQueryData(qk.settings, s);
      void qc.invalidateQueries({ queryKey: qk.storage });
      void qc.invalidateQueries({ queryKey: qk.dashboard });
    },
  });
}

/** Master switch for automatic publishing. */
export function usePublishingToggle() {
  const qc = useQueryClient();
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (enabled: boolean) => api<SettingsDto>("/settings/publishing", { method: "POST", body: { enabled } }),
    onSuccess: (s) => qc.setQueryData(qk.settings, s),
    onSettled: () => invalidate(),
  });
}

export function useSchedulerHealth() {
  return useQuery({ queryKey: qk.health, queryFn: () => api<SchedulerHealthDto>("/settings/health"), refetchInterval: 60_000 });
}

export function useInstagramStatus() {
  return useQuery({ queryKey: qk.instagram, queryFn: () => api<InstagramStatusDto>("/instagram/status") });
}
