import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import type { Paged, PostDetailDto, PostDto } from "@reels/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { useInvalidateAll } from "@/features/library/useVideos";

export interface PostQuery {
  status?: string;
  from?: string;
  to?: string;
  order?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}

export function usePosts(params: PostQuery, opts: { refetchInterval?: number | false } = {}) {
  return useQuery({
    queryKey: qk.posts(params),
    queryFn: ({ signal }) => api<Paged<PostDto>>("/posts", { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: opts.refetchInterval,
  });
}

export function usePost(id: string | null) {
  return useQuery({
    queryKey: qk.post(id ?? "none"),
    queryFn: ({ signal }) => api<PostDetailDto>(`/posts/${id}`, { signal }),
    enabled: !!id,
  });
}

export type PostAction = "pause" | "resume" | "unschedule" | "retry" | "publish-now" | "mark-published" | "reschedule";

/** Single mutation for per-post actions; every success refreshes all schedule-dependent views. */
export function usePostAction() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: PostAction; body?: unknown }) => api<unknown>(`/posts/${id}/${action}`, { method: "POST", body: body ?? {} }),
    onSettled: () => invalidate(),
  });
}

export function useBulkPostAction() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ action, postIds }: { action: "pause" | "resume" | "unschedule"; postIds: string[] }) =>
      api<{ results: { id: string; ok: boolean; reason?: string }[]; succeeded: number }>("/posts/bulk", { method: "POST", body: { action, postIds } }),
    onSettled: () => invalidate(),
  });
}

export function useShiftPosts() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ postIds, shiftDays }: { postIds: string[]; shiftDays: number }) => api<{ moved: number }>("/posts/bulk-reschedule", { method: "POST", body: { mode: "shift", postIds, shiftDays } }),
    onSettled: () => invalidate(),
  });
}

export function useActivateDrafts() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (postIds?: string[]) => api<{ activated: number; skipped: { id: string; reason: string }[] }>("/schedule/activate", { method: "POST", body: postIds ? { postIds } : {} }),
    onSettled: () => invalidate(),
  });
}

export function useEditPost() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; caption?: string; shareToFeed?: boolean }) => api<PostDto>(`/posts/${id}`, { method: "PATCH", body }),
    onSettled: () => invalidate(),
  });
}
