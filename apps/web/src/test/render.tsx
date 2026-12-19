import * as React from "react";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import { TooltipProvider } from "@/components/ui/misc";
import { UploadProvider } from "@/features/library/uploadStore";
import type { UploadTransport } from "@/features/library/uploadQueue";

type Handler = (req: { method: string; path: string; query: URLSearchParams; body: any }) => unknown;

/** Minimal fake API: route table keyed by "METHOD /path" (path without /api). */
export function mockApi(routes: Record<string, unknown | Handler>) {
  const calls: { method: string; path: string; body: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      const path = url.pathname.replace(/^\/api/, "");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const key = Object.keys(routes).find((k) => {
        const [m, p] = k.split(" ");
        return m === method && new RegExp(`^${p!.replace(/:[^/]+/g, "[^/]+")}$`).test(path);
      });
      if (!key) return new Response(JSON.stringify({ error: { message: `No mock for ${method} ${path}` } }), { status: 404 });
      const r = routes[key];
      const out = typeof r === "function" ? await (r as Handler)({ method, path, query: url.searchParams, body }) : r;
      if (out instanceof Response) return out;
      return new Response(JSON.stringify(out ?? {}), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

export const nullTransport: UploadTransport = {
  init: async () => ({ videoId: "x", objectKey: "k", thumbnailUploadUrl: "t", uploadUrl: "u" }),
  complete: async () => ({}) as any,
  abort: async () => ({}),
  resignParts: async () => ({ partUrls: {} }),
  put: async () => ({ etag: "e" }),
  probe: async () => ({ durationMs: null, width: null, height: null, thumbnail: null }),
};

export function renderWithProviders(ui: React.ReactElement, { path = "/", route = "/", state }: { path?: string; route?: string; state?: unknown } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <ConfirmProvider>
          <MemoryRouter initialEntries={[{ pathname: route.split("?")[0], search: route.includes("?") ? "?" + route.split("?")[1] : "", state }]}>
            <UploadProvider transport={nullTransport}>
              <Routes>
                <Route path={path} element={ui} />
                <Route path="*" element={<div data-testid="navigated" />} />
              </Routes>
            </UploadProvider>
          </MemoryRouter>
        </ConfirmProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

export function video(i: number, extra: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    filename: `reel_${String(i).padStart(3, "0")}.mp4`,
    title: `Reel ${String(i).padStart(3, "0")}`,
    caption: "",
    publicVideoUrl: `https://media.example.com/${i}.mp4`,
    thumbnailUrl: null,
    fileSize: 5_000_000,
    durationMs: 15_000,
    width: 1080,
    height: 1920,
    uploadStatus: "UPLOADED",
    specWarnings: [],
    createdAt: "2026-12-18T10:00:00Z",
    postStatus: null,
    postId: null,
    scheduledAtUtc: null,
    ...extra,
  };
}

export const defaultSettings = {
  publishingEnabled: false,
  defaultTimezone: "Asia/Kolkata",
  defaultPostTime: "20:00",
  defaultIntervalDays: 1,
  captionMode: "per_video",
  captionTemplate: "",
  shareToFeedDefault: true,
  storageLimitBytes: 10 * 1024 ** 3,
  storageWarnRatio: 0.8,
  deleteAfterPublish: false,
  maxUploadBytes: 300 * 1024 * 1024,
  integrations: { database: true, r2: true, r2PublicBaseUrl: "https://media.example.com", instagramApp: true, encryptionKey: true },
};

export function post(i: number, extra: Record<string, unknown> = {}) {
  const v = video(i);
  return {
    id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    videoId: v.id,
    videoTitle: v.title,
    thumbnailUrl: null,
    scheduledAtUtc: `2026-12-2${i}T14:30:00.000Z`,
    timezone: "Asia/Kolkata",
    caption: "hello",
    shareToFeed: true,
    status: "SCHEDULED",
    publishStage: null,
    failureKind: null,
    attempts: 0,
    lastAttemptAt: null,
    publishedAt: null,
    instagramMediaId: null,
    instagramPermalink: null,
    errorMessage: null,
    createdAt: "2026-12-18T10:00:00Z",
    ...extra,
  };
}
