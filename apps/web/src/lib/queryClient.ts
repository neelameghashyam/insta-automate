import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  });
}

/** Query keys in one place so invalidation stays consistent. */
export const qk = {
  me: ["me"] as const,
  dashboard: ["dashboard"] as const,
  videos: (params?: object) => (params ? (["videos", params] as const) : (["videos"] as const)),
  storage: ["storage"] as const,
  posts: (params?: object) => (params ? (["posts", params] as const) : (["posts"] as const)),
  post: (id: string) => ["post", id] as const,
  settings: ["settings"] as const,
  health: ["health"] as const,
  instagram: ["instagram"] as const,
  notifications: ["notifications"] as const,
};

/** Everything that depends on schedule state. */
export const scheduleDependentKeys = [["dashboard"], ["videos"], ["posts"], ["post"], ["notifications"], ["storage"], ["health"]];
