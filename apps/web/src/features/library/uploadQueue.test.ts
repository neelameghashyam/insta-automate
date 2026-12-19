import { describe, expect, it, vi } from "vitest";
import { UploadQueue, type UploadTransport } from "./uploadQueue";

const MB = 1024 * 1024;

function file(name: string, size: number, type = "video/mp4") {
  const f = new File([new Uint8Array(1)], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function transport(overrides: Partial<UploadTransport> = {}) {
  let n = 0;
  const t: UploadTransport & { puts: { url: string; size: number }[]; completes: { id: string; body: any }[] } = {
    puts: [],
    completes: [],
    init: vi.fn(async ({ size }) => {
      const id = `vid-${++n}`;
      return size > 64 * MB
        ? { videoId: id, objectKey: `k/${id}.mp4`, thumbnailUploadUrl: `thumb/${id}`, multipart: { uploadId: "up", partSize: 16 * MB, partCount: Math.ceil(size / (16 * MB)), partUrls: Object.fromEntries(Array.from({ length: Math.ceil(size / (16 * MB)) }, (_, i) => [i + 1, `part/${id}/${i + 1}`])) } }
        : { videoId: id, objectKey: `k/${id}.mp4`, thumbnailUploadUrl: `thumb/${id}`, uploadUrl: `put/${id}` };
    }),
    complete: vi.fn(async (id, body) => {
      t.completes.push({ id, body });
      return { id } as any;
    }),
    abort: vi.fn(async () => ({})),
    resignParts: vi.fn(async (_id, nums) => ({ partUrls: Object.fromEntries(nums.map((x: number) => [x, `fresh/${x}`])) })),
    put: vi.fn(async (url, body, onProgress) => {
      t.puts.push({ url, size: body.size });
      onProgress(body.size / 2);
      onProgress(body.size);
      return { etag: `"etag-${url}"` };
    }),
    probe: vi.fn(async () => ({ durationMs: 15000, width: 1080, height: 1920, thumbnail: new Blob(["x"], { type: "image/jpeg" }) })),
    ...overrides,
  };
  return t;
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function drain(q: UploadQueue) {
  for (let i = 0; i < 50 && q.summary.inProgress > 0; i++) await settle();
}

describe("UploadQueue", () => {
  it("uploads many files with bounded concurrency and reports metadata", async () => {
    const t = transport();
    let concurrent = 0;
    let peak = 0;
    t.put = vi.fn(async (url: string, body: Blob, onProgress: (n: number) => void) => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      await settle();
      onProgress(body.size);
      concurrent--;
      return { etag: "e" };
    });
    const uploaded = vi.fn();
    const q = new UploadQueue(t, { concurrency: 3, onUploaded: uploaded });
    expect(q.add(Array.from({ length: 10 }, (_, i) => file(`reel_${i}.mp4`, 5 * MB)))).toBe(10);
    await drain(q);
    expect(q.summary).toMatchObject({ done: 10, failed: 0, inProgress: 0 });
    expect(uploaded).toHaveBeenCalledTimes(10);
    expect(peak).toBeLessThanOrEqual(3);
    expect(t.completes[0]!.body).toMatchObject({ durationMs: 15000, width: 1080, height: 1920, hasThumbnail: true });
  });

  it("rejects non-video and oversized files up front", () => {
    const q = new UploadQueue(transport(), { maxBytes: () => 100 * MB });
    expect(q.add([file("notes.txt", 10, "text/plain"), file("huge.mp4", 200 * MB), file("ok.mov", MB, "")])).toBe(1);
    expect(q.items[0]).toMatchObject({ status: "error", error: expect.stringMatching(/MP4 or MOV/) });
    expect(q.items[1]!.error).toMatch(/Too large/);
  });

  it("reports progress while uploading", async () => {
    let release!: () => void;
    const t = transport({
      put: vi.fn(async (url: string, body: Blob, onProgress: (n: number) => void) => {
        if (url.startsWith("thumb/")) return { etag: "t" };
        onProgress(body.size / 4);
        await new Promise<void>((r) => (release = r));
        return { etag: "e" };
      }),
    });
    const q = new UploadQueue(t);
    q.add([file("a.mp4", 8 * MB)]);
    for (let i = 0; i < 10 && q.items[0]!.status !== "uploading"; i++) await settle();
    await settle();
    expect(q.items[0]!.status).toBe("uploading");
    expect(q.items[0]!.progress).toBeCloseTo(0.25);
    expect(q.summary.progress).toBeCloseTo(0.25);
    release();
    await drain(q);
    expect(q.items[0]!.progress).toBe(1);
  });

  it("uses multipart for large files and sends part ETags", async () => {
    const t = transport();
    const q = new UploadQueue(t);
    q.add([file("big.mp4", 70 * MB)]);
    await drain(q);
    expect(t.puts.filter((p) => p.url.startsWith("part/"))).toHaveLength(5);
    expect(t.completes[0]!.body.parts).toHaveLength(5);
    expect(t.completes[0]!.body.parts[0]).toEqual({ partNumber: 1, etag: '"etag-part/vid-1/1"' });
  });

  it("retries a failed part with a fresh URL", async () => {
    let failed = false;
    const t = transport();
    const basePut = t.put;
    t.put = vi.fn(async (url: string, body: Blob, p: (n: number) => void, s: AbortSignal) => {
      if (url === "part/vid-1/2" && !failed) {
        failed = true;
        throw new Error("network");
      }
      return basePut(url, body, p, s);
    });
    const q = new UploadQueue(t);
    q.add([file("big.mp4", 70 * MB)]);
    await drain(q);
    expect(q.items[0]!.status).toBe("done");
    expect(t.resignParts).toHaveBeenCalledWith("vid-1", [2]);
  });

  it("marks failures with a readable error and cleans up the server record", async () => {
    const t = transport({ put: vi.fn(async () => Promise.reject(new Error("Storage rejected the upload (HTTP 403)."))) });
    const q = new UploadQueue(t);
    q.add([file("a.mp4", MB)]);
    await drain(q);
    expect(q.items[0]).toMatchObject({ status: "error", error: "Storage rejected the upload (HTTP 403)." });
    expect(t.abort).toHaveBeenCalledWith("vid-1");
    q.retry(q.items[0]!.id);
    expect(q.items[0]!.status).not.toBe("error");
  });

  it("can cancel an upload", async () => {
    const t = transport({ put: vi.fn((_u: string, _b: Blob, _p: unknown, signal: AbortSignal) => new Promise<never>((_, rej) => signal.addEventListener("abort", () => rej(new Error("Cancelled"))))) });
    const q = new UploadQueue(t);
    q.add([file("a.mp4", MB)]);
    for (let i = 0; i < 10 && q.items[0]!.status !== "uploading"; i++) await settle();
    q.cancel(q.items[0]!.id);
    await drain(q);
    expect(q.items[0]!.status).toBe("cancelled");
    expect(t.abort).toHaveBeenCalled();
  });
});
