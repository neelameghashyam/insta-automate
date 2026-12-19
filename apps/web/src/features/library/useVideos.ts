import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Paged, StorageDto, VideoDto } from "@reels/shared";
import { api } from "@/lib/api";
import { qk, scheduleDependentKeys } from "@/lib/queryClient";

export interface VideoQuery {
  q?: string;
  sort?: "filename" | "created_at" | "status";
  order?: "asc" | "desc";
  filter?: "all" | "unscheduled" | "scheduled" | "published";
  pageSize?: number;
}

export function useVideos(params: VideoQuery) {
  return useQuery({
    queryKey: qk.videos(params),
    queryFn: ({ signal }) => api<Paged<VideoDto>>("/videos", { query: { ...params, pageSize: params.pageSize ?? 200 }, signal }),
    placeholderData: (prev) => prev,
  });
}

export function useStorage() {
  return useQuery({ queryKey: qk.storage, queryFn: () => api<StorageDto>("/videos/storage") });
}

export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => Promise.all(scheduleDependentKeys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export function useUpdateVideo() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; caption?: string }) => api<VideoDto>(`/videos/${id}`, { method: "PATCH", body }),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteVideos() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (ids: string[]) =>
      api<{ deleted: number; results: { id: string; deleted: boolean; reason?: string }[] }>("/videos/bulk-delete", { method: "POST", body: { ids } }),
    onSuccess: () => invalidate(),
  });
}
