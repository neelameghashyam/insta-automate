import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SettingsDto, UploadInitResultDto, VideoDto } from "@reels/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { probeVideo } from "./media";
import { UploadQueue, type PutResult, type UploadTransport } from "./uploadQueue";

/** PUT a blob straight to R2 with progress events (fetch has no upload progress). */
export function xhrPut(url: string, body: Blob, onProgress: (loaded: number) => void, signal: AbortSignal, contentType?: string): Promise<PutResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve({ etag: xhr.getResponseHeader("ETag") })
        : reject(new Error(`Storage rejected the upload (HTTP ${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Network error while uploading. Check your connection and the R2 CORS settings."));
    xhr.onabort = () => reject(new Error("Cancelled"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

export const browserTransport: UploadTransport = {
  init: (input) => api<UploadInitResultDto>("/uploads/init", { method: "POST", body: input }),
  complete: (videoId, body) => api<VideoDto>(`/uploads/${videoId}/complete`, { method: "POST", body }),
  abort: (videoId) => api(`/uploads/${videoId}/abort`, { method: "POST" }),
  resignParts: (videoId, partNumbers) => api(`/uploads/${videoId}/parts`, { method: "POST", body: { partNumbers } }),
  put: xhrPut,
  probe: probeVideo,
};

const UploadContext = React.createContext<UploadQueue | null>(null);

export function UploadProvider({ children, transport = browserTransport }: { children: React.ReactNode; transport?: UploadTransport }) {
  const qc = useQueryClient();
  const [queue] = React.useState(
    () =>
      new UploadQueue(transport, {
        concurrency: 3,
        maxBytes: () => qc.getQueryData<SettingsDto>(qk.settings)?.maxUploadBytes ?? 300 * 1024 * 1024,
        onUploaded: () => {
          void qc.invalidateQueries({ queryKey: qk.videos() });
          void qc.invalidateQueries({ queryKey: qk.dashboard });
          void qc.invalidateQueries({ queryKey: qk.storage });
        },
      }),
  );
  // Make sure the max upload size is known.
  React.useEffect(() => {
    void qc.prefetchQuery({ queryKey: qk.settings, queryFn: () => api<SettingsDto>("/settings") });
  }, [qc]);
  // Warn before closing the tab mid-upload.
  React.useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (queue.summary.inProgress > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [queue]);
  return <UploadContext.Provider value={queue}>{children}</UploadContext.Provider>;
}

export function useUploadQueue() {
  const q = React.useContext(UploadContext);
  if (!q) throw new Error("useUploadQueue outside UploadProvider");
  const items = React.useSyncExternalStore(q.subscribe, q.getSnapshot);
  return { queue: q, items, summary: q.summary };
}
