export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Sanitize a user-supplied filename for display only. Never used to build storage keys. */
export function sanitizeDisplayFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim();
  return (cleaned || "video").slice(0, 200);
}

/** Default title from a filename: strip extension, turn separators into spaces. */
export function titleFromFilename(name: string): string {
  const s = sanitizeDisplayFilename(name)
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (s || "Untitled Reel").slice(0, 200);
}

/** Spec checks against Instagram's documented Reel limits (docs disagree; these are warnings only). */
export function videoSpecWarnings(v: {
  size: number;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
}): string[] {
  const w: string[] = [];
  if (v.size > 100 * 1024 * 1024) w.push("Larger than 100 MB; Instagram may reject it.");
  if (v.durationMs != null) {
    if (v.durationMs < 3000) w.push("Shorter than 3 seconds; Instagram requires at least 3 s.");
    if (v.durationMs > 15 * 60 * 1000) w.push("Longer than 15 minutes; Instagram will reject it.");
    else if (v.durationMs > 90 * 1000) w.push("Longer than 90 seconds; check that Instagram accepts this length.");
  }
  if (v.width && v.height) {
    const ratio = v.width / v.height;
    if (Math.abs(ratio - 9 / 16) > 0.02) w.push("Not 9:16 portrait; it may be cropped or letterboxed.");
    if (v.width < 540) w.push("Lower than 540 px wide; it may look blurry.");
  }
  return w;
}
