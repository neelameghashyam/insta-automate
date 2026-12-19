import { captionProblems, composeCaption, filenameKey, type VideoDto } from "@reels/shared";

export type Cell = string | number | boolean | Date | null | undefined;

export interface ImportRow {
  /** 1-based spreadsheet row number (header is row 1). */
  row: number;
  filename: string;
  caption: string;
  title?: string;
  video?: Pick<VideoDto, "id" | "filename" | "title">;
  problems: string[];
}

const HEADER_ALIASES: Record<"filename" | "caption" | "hashtags" | "title", string[]> = {
  filename: ["filename", "file name", "file", "video", "video name", "name", "reel"],
  caption: ["caption", "captions", "description", "text"],
  hashtags: ["hashtags", "hashtag", "tags", "hash tags"],
  title: ["title"],
};

const norm = (v: Cell) => (v == null ? "" : v instanceof Date ? v.toISOString() : String(v)).trim();

/** Find the header row (within the first 5 rows) and the column index of each known field. */
export function findColumns(rows: Cell[][]) {
  for (let r = 0; r < Math.min(rows.length, 5); r++) {
    const heads = (rows[r] ?? []).map((c) => norm(c).toLowerCase());
    const col = (k: keyof typeof HEADER_ALIASES) => heads.findIndex((h) => HEADER_ALIASES[k].includes(h));
    const cols = { filename: col("filename"), caption: col("caption"), hashtags: col("hashtags"), title: col("title") };
    if (cols.filename >= 0 && (cols.caption >= 0 || cols.hashtags >= 0)) return { headerRow: r, ...cols };
  }
  return null;
}

/**
 * Turn spreadsheet rows into caption updates matched to uploaded videos by file name
 * (case-insensitive, extension optional).
 */
export function buildImport(rows: Cell[][], videos: Pick<VideoDto, "id" | "filename" | "title">[]): { rows: ImportRow[]; error?: string } {
  const cols = findColumns(rows);
  if (!cols) return { rows: [], error: "Couldn't find the header row. The first row needs a \"filename\" column and a \"caption\" (or \"hashtags\") column." };

  const byKey = new Map<string, Pick<VideoDto, "id" | "filename" | "title">[]>();
  for (const v of videos) {
    const k = filenameKey(v.filename);
    byKey.set(k, [...(byKey.get(k) ?? []), v]);
  }

  const out: ImportRow[] = [];
  const used = new Map<string, number>();
  for (let r = cols.headerRow + 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    const filename = norm(cells[cols.filename]);
    const rawCaption = cols.caption >= 0 ? norm(cells[cols.caption]) : "";
    const hashtags = cols.hashtags >= 0 ? norm(cells[cols.hashtags]) : "";
    const title = cols.title >= 0 ? norm(cells[cols.title]) : "";
    if (!filename && !rawCaption && !hashtags) continue; // blank line

    const caption = composeCaption(rawCaption, hashtags);
    const row: ImportRow = { row: r + 1, filename, caption, ...(title ? { title: title.slice(0, 200) } : {}), problems: [] };
    const matches = filename ? (byKey.get(filenameKey(filename)) ?? []) : [];

    if (!filename) row.problems.push("No file name.");
    else if (!matches.length) row.problems.push("No uploaded video with this file name.");
    else if (matches.length > 1) row.problems.push(`${matches.length} uploaded videos have this file name; rename one.`);
    else {
      row.video = matches[0];
      const earlier = used.get(matches[0]!.id);
      if (earlier) row.problems.push(`Same video as row ${earlier}.`);
      else used.set(matches[0]!.id, row.row);
    }
    if (!caption) row.problems.push("Caption and hashtags are both empty.");
    row.problems.push(...captionProblems(caption));
    out.push(row);
  }
  return { rows: out };
}

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, newlines inside quotes, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Template pre-filled with the library's file names. Excel opens it directly (UTF-8 BOM keeps emoji and Indic text intact). */
export function templateCsv(videos: Pick<VideoDto, "filename" | "title" | "caption">[]): string {
  const lines = [["filename", "title", "caption", "hashtags"], ...videos.map((v) => [v.filename, v.title, v.caption, ""])];
  return "\uFEFF" + lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Read an uploaded .xlsx or .csv into rows of cells. The Excel reader is loaded only when needed. */
export async function readSpreadsheet(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) return parseCsv(await file.text());
  if (name.endsWith(".xlsx")) {
    const { readSheet } = await import("read-excel-file/universal-single-thread");
    return (await readSheet(file)) as Cell[][];
  }
  throw new Error("Use an Excel (.xlsx) or CSV file. Older .xls files: open in Excel and Save As .xlsx.");
}
