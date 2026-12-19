import type { UploadInitResultDto, VideoDto } from "@reels/shared";
import { formatBytes } from "@reels/shared";
import type { VideoProbe } from "./media";

export type UploadStatus = "queued" | "preparing" | "uploading" | "finalizing" | "done" | "error" | "cancelled";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: UploadStatus;
  /** 0..1 */
  progress: number;
  error?: string;
  videoId?: string;
}

export interface PutResult {
  etag: string | null;
}

/** Network and browser dependencies, injected so the queue can be unit-tested. */
export interface UploadTransport {
  init(input: { filename: string; size: number; contentType: string }): Promise<UploadInitResultDto>;
  complete(videoId: string, body: object): Promise<VideoDto>;
  abort(videoId: string): Promise<unknown>;
  resignParts(videoId: string, partNumbers: number[]): Promise<{ partUrls: Record<number, string> }>;
  put(url: string, body: Blob, onProgress: (loaded: number) => void, signal: AbortSignal, contentType?: string): Promise<PutResult>;
  probe(file: File): Promise<VideoProbe>;
}

export const ACCEPTED_TYPES = ["video/mp4", "video/quicktime"];
const PART_RETRIES = 3;

export class UploadQueue {
  items: UploadItem[] = [];
  private files = new Map<string, { file: File; type: string }>();
  private controllers = new Map<string, AbortController>();
  private listeners = new Set<() => void>();
  private active = 0;
  private seq = 0;

  constructor(
    private readonly transport: UploadTransport,
    private readonly opts: { concurrency?: number; maxBytes?: () => number; onUploaded?: (v: VideoDto) => void } = {},
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.items;

  private emit() {
    this.items = [...this.items];
    this.listeners.forEach((l) => l());
  }

  private patch(id: string, p: Partial<UploadItem>) {
    this.items = this.items.map((i) => (i.id === id ? { ...i, ...p } : i));
    this.listeners.forEach((l) => l());
  }

  /** Add files; invalid ones are listed with an error right away. Returns the number accepted. */
  add(files: File[]): number {
    let accepted = 0;
    const max = this.opts.maxBytes?.() ?? Infinity;
    for (const file of files) {
      const id = `u${++this.seq}`;
      const type = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : file.name.toLowerCase().endsWith(".mp4") ? "video/mp4" : "");
      let error: string | undefined;
      if (!ACCEPTED_TYPES.includes(type)) error = "Only MP4 or MOV videos can be uploaded.";
      else if (file.size > max) error = `Too large (${formatBytes(file.size)}). The limit is ${formatBytes(max)}.`;
      else if (file.size === 0) error = "This file is empty.";
      this.items.push({ id, name: file.name, size: file.size, status: error ? "error" : "queued", progress: 0, error });
      if (!error) {
        this.files.set(id, { file, type });
        accepted++;
      }
    }
    this.emit();
    this.pump();
    return accepted;
  }

  cancel(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (!item || ["done", "error", "cancelled"].includes(item.status)) return;
    this.controllers.get(id)?.abort();
    this.patch(id, { status: "cancelled" });
    if (item.videoId) void this.transport.abort(item.videoId).catch(() => {});
  }

  retry(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (!item || !this.files.has(id) || !["error", "cancelled"].includes(item.status)) return;
    this.patch(id, { status: "queued", progress: 0, error: undefined, videoId: undefined });
    this.pump();
  }

  clearFinished() {
    this.items = this.items.filter((i) => !["done", "cancelled", "error"].includes(i.status));
    this.emit();
  }

  get summary() {
    const relevant = this.items.filter((i) => i.status !== "cancelled" && !(i.status === "error" && !this.files.has(i.id)));
    const total = relevant.reduce((s, i) => s + i.size, 0);
    const loaded = relevant.reduce((s, i) => s + i.size * (i.status === "done" ? 1 : i.progress), 0);
    return {
      total: this.items.length,
      done: this.items.filter((i) => i.status === "done").length,
      failed: this.items.filter((i) => i.status === "error").length,
      inProgress: this.items.filter((i) => ["queued", "preparing", "uploading", "finalizing"].includes(i.status)).length,
      progress: total ? loaded / total : 0,
    };
  }

  private pump() {
    const limit = this.opts.concurrency ?? 3;
    while (this.active < limit) {
      const next = this.items.find((i) => i.status === "queued");
      if (!next) return;
      this.active++;
      this.patch(next.id, { status: "preparing" });
      void this.run(next.id).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private isCancelled(id: string) {
    return this.items.find((i) => i.id === id)?.status === "cancelled";
  }

  private async run(id: string) {
    const { file, type } = this.files.get(id)!;
    const ctrl = new AbortController();
    this.controllers.set(id, ctrl);
    try {
      const meta = await this.transport.probe(file);
      if (this.isCancelled(id)) return;
      const init = await this.transport.init({ filename: file.name, size: file.size, contentType: type });
      this.patch(id, { status: "uploading", videoId: init.videoId });
      if (this.isCancelled(id)) return;

      let parts: { partNumber: number; etag: string }[] | undefined;
      if (init.multipart) {
        parts = await this.uploadParts(id, file, init, ctrl.signal);
      } else {
        await this.transport.put(init.uploadUrl!, file, (loaded) => this.patch(id, { progress: Math.min(0.99, loaded / file.size) }), ctrl.signal);
      }
      let hasThumbnail = false;
      if (meta.thumbnail) {
        hasThumbnail = await this.transport
          .put(init.thumbnailUploadUrl, meta.thumbnail, () => {}, ctrl.signal, "image/jpeg")
          .then(() => true)
          .catch(() => false);
      }
      this.patch(id, { status: "finalizing", progress: 0.99 });
      const video = await this.transport.complete(init.videoId, {
        parts,
        hasThumbnail,
        ...(meta.durationMs != null ? { durationMs: meta.durationMs } : {}),
        ...(meta.width ? { width: meta.width } : {}),
        ...(meta.height ? { height: meta.height } : {}),
      });
      this.patch(id, { status: "done", progress: 1 });
      this.opts.onUploaded?.(video);
    } catch (err) {
      if (this.isCancelled(id)) return;
      const item = this.items.find((i) => i.id === id);
      if (item?.videoId) void this.transport.abort(item.videoId).catch(() => {});
      this.patch(id, { status: "error", error: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      this.controllers.delete(id);
    }
  }

  private async uploadParts(id: string, file: File, init: UploadInitResultDto, signal: AbortSignal) {
    const mp = init.multipart!;
    const urls: Record<number, string> = { ...mp.partUrls };
    const loadedByPart = new Map<number, number>();
    const report = () => {
      const loaded = [...loadedByPart.values()].reduce((a, b) => a + b, 0);
      this.patch(id, { progress: Math.min(0.99, loaded / file.size) });
    };
    const parts: { partNumber: number; etag: string }[] = [];
    for (let n = 1; n <= mp.partCount; n++) {
      const blob = file.slice((n - 1) * mp.partSize, Math.min(file.size, n * mp.partSize));
      let lastErr: unknown;
      for (let attempt = 0; attempt < PART_RETRIES; attempt++) {
        if (signal.aborted) throw new Error("Cancelled");
        try {
          if (attempt > 0) {
            // URLs may have expired during a long upload: get fresh ones.
            Object.assign(urls, (await this.transport.resignParts(init.videoId, [n])).partUrls);
          }
          const res = await this.transport.put(urls[n]!, blob, (loaded) => {
            loadedByPart.set(n, loaded);
            report();
          }, signal);
          if (!res.etag) throw new Error("Storage did not return an ETag. Check the R2 CORS rule exposes the ETag header.");
          parts.push({ partNumber: n, etag: res.etag });
          loadedByPart.set(n, blob.size);
          report();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          loadedByPart.set(n, 0);
        }
      }
      if (lastErr) throw lastErr instanceof Error ? lastErr : new Error("Upload failed.");
    }
    return parts;
  }
}
