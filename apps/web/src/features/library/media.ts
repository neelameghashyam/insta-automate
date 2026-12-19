/** Read duration/size from a local video file and capture a JPEG thumbnail, entirely in the browser. */
export interface VideoProbe {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  thumbnail: Blob | null;
}

export async function probeVideo(file: File, timeoutMs = 15_000): Promise<VideoProbe> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  const empty: VideoProbe = { durationMs: null, width: null, height: null, thumbnail: null };
  try {
    await withTimeout(once(video, "loadedmetadata"), timeoutMs);
    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null;
    const width = video.videoWidth || null;
    const height = video.videoHeight || null;
    let thumbnail: Blob | null = null;
    try {
      video.currentTime = Math.min(1, (video.duration || 2) / 3);
      await withTimeout(once(video, "seeked"), 5_000);
      thumbnail = await capture(video);
    } catch {
      thumbnail = null; // thumbnails are optional
    }
    return { durationMs, width, height, thumbnail };
  } catch {
    return empty;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function capture(video: HTMLVideoElement): Promise<Blob | null> {
  const w = 360;
  const h = Math.round((w * (video.videoHeight || 640)) / (video.videoWidth || 360));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, w, h);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82));
}

function once(el: HTMLElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    el.addEventListener(event, () => resolve(), { once: true });
    el.addEventListener("error", () => reject(new Error("Could not read video")), { once: true });
  });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
}
