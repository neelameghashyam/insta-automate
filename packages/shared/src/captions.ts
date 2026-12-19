import { CAPTION_MAX } from "./schemas";

/** Instagram allows at most 30 hashtags per post. */
export const HASHTAG_MAX = 30;

const HASHTAG_RE = /#[\p{L}\p{M}\p{N}_]+/gu;

/** All hashtags in a text, in order, as written (e.g. "#Travel"). */
export function extractHashtags(text: string): string[] {
  return text.match(HASHTAG_RE) ?? [];
}

export function countHashtags(text: string): number {
  return extractHashtags(text).length;
}

/**
 * Turn a free-form hashtag cell ("travel, #india  reels;#Travel") into "#travel #india #reels".
 * Adds missing "#", drops empty bits and duplicates (case-insensitive), strips invalid characters.
 */
export function normalizeHashtags(input: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[\s,;]+/)) {
    const tag = raw.replace(/^#+/, "").replace(/[^\p{L}\p{M}\p{N}_]/gu, "");
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${tag}`);
  }
  return out.join(" ");
}

/** Caption followed by a blank line and any hashtags not already in the caption. */
export function composeCaption(caption: string, hashtags = ""): string {
  const body = caption.replace(/\r\n/g, "\n").trim();
  const present = new Set(extractHashtags(body).map((t) => t.toLowerCase()));
  const extra = extractHashtags(normalizeHashtags(hashtags)).filter((t) => !present.has(t.toLowerCase()));
  if (!extra.length) return body;
  return body ? `${body}\n\n${extra.join(" ")}` : extra.join(" ");
}

/** Problems that would make Instagram reject the caption. Empty = fine. */
export function captionProblems(text: string): string[] {
  const p: string[] = [];
  if (text.length > CAPTION_MAX) p.push(`Caption is ${text.length.toLocaleString("en")} characters; Instagram allows ${CAPTION_MAX.toLocaleString("en")}.`);
  const n = countHashtags(text);
  if (n > HASHTAG_MAX) p.push(`${n} hashtags; Instagram allows ${HASHTAG_MAX}.`);
  return p;
}

/** Key used to match a spreadsheet row to an uploaded file: lower-case name without folders or extension. */
export function filenameKey(name: string): string {
  return name
    .trim()
    .replace(/^.*[\\/]/, "")
    .replace(/\.(mp4|mov|m4v)$/i, "")
    .trim()
    .toLowerCase();
}
