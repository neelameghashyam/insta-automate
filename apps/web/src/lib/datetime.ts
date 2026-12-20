import { DEFAULT_TIMEZONE } from "@reels/shared";

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/** Old IANA names that Chromium's ICU still lists in place of the current ones. */
const LEGACY_ZONES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "America/Godthab": "America/Nuuk",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Enderbury": "Pacific/Kanton",
};

let zones: string[] | null = null;
/**
 * Time zones for pickers, using current names (Asia/Kolkata, not Asia/Calcutta). Pass the selected
 * value so it is always present: a select whose value has no matching option shows up blank.
 */
export function allTimeZones(selected?: string): string[] {
  if (!zones) {
    const sup = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
    const raw = sup ? sup("timeZone") : ["Europe/London", "America/New_York"];
    zones = [...new Set(["UTC", DEFAULT_TIMEZONE, browserTimeZone(), ...raw].map((z) => LEGACY_ZONES[z] ?? z))].sort((a, b) =>
      a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b),
    );
  }
  return selected && !zones.includes(selected) ? [selected, ...zones] : zones;
}

const ISO_INSTANT = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)(?: \(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)\))?/g;
/** Turn raw timestamps in log messages ("2027-03-28T21:30:00.000Z (Asia/Kolkata)") into readable local times. */
export function humanizeTimes(text: string, fallbackTz: string): string {
  return text.replace(ISO_INSTANT, (_m, iso: string, tz: string | undefined) => {
    const zone = tz ?? fallbackTz;
    try {
      return `${formatDateTime(iso, zone)} ${zoneAbbr(zone, new Date(iso))}`;
    } catch {
      return iso;
    }
  });
}

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, opts: Intl.DateTimeFormatOptions) {
  const key = tz + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts });
    cache.set(key, f);
  }
  return f;
}

/** "Sun, 20 Dec 2026" */
export function formatDate(iso: string | Date, tz: string) {
  return fmt(tz, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
}
/** "8:00 PM" */
export function formatTime(iso: string | Date, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
/** "Sun, 20 Dec 2026 · 8:00 PM" */
export function formatDateTime(iso: string | Date, tz: string) {
  return `${formatDate(iso, tz)} · ${formatTime(iso, tz)}`;
}
/** Short zone name such as "IST" or "GMT+5:30". */
export function zoneAbbr(tz: string, at: Date = new Date()) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? tz;
}

/** "in 3 hours", "2 minutes ago" */
export function relativeTime(iso: string | Date, now: Date = new Date()) {
  const diff = new Date(iso).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  for (const [unit, ms] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  return diff >= 0 ? "in less than a minute" : "just now";
}

/** "HH:mm" → "8:00 PM" */
export function formatHm(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  const d = new Date(Date.UTC(2000, 0, 1, h, m));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(d);
}
