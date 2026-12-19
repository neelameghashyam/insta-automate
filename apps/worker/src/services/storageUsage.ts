import type { StorageDto } from "@reels/shared";
import type { Queryable } from "../db/types";
import { getSettings } from "../repos/settings";
import { storageUsedBytes } from "../repos/videos";

export async function storageSummary(q: Queryable): Promise<StorageDto> {
  const [usedBytes, settings] = await Promise.all([storageUsedBytes(q), getSettings(q)]);
  const ratio = settings.storageLimitBytes > 0 ? usedBytes / settings.storageLimitBytes : 0;
  return {
    usedBytes,
    limitBytes: settings.storageLimitBytes,
    warnRatio: settings.storageWarnRatio,
    level: ratio >= 0.95 ? "critical" : ratio >= settings.storageWarnRatio ? "warning" : "ok",
  };
}
