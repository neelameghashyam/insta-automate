import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { buildImport, findColumns, parseCsv, readSpreadsheet, templateCsv } from "./captionImport";

const videos = [
  { id: "a", filename: "reel_001.mp4", title: "Reel 001" },
  { id: "b", filename: "Reel_002.MOV", title: "Reel 002" },
  { id: "c", filename: "dup.mp4", title: "d1" },
  { id: "d", filename: "dup.mp4", title: "d2" },
];

describe("caption import", () => {
  it("finds the header row with aliases and in any order", () => {
    expect(findColumns([["Notes"], ["Caption", "Hashtags", "File Name"]])).toEqual({ headerRow: 1, filename: 2, caption: 0, hashtags: 1, title: -1 });
    expect(findColumns([["a", "b"]])).toBeNull();
  });

  it("matches rows to videos by file name and composes captions", () => {
    const r = buildImport(
      [
        ["filename", "title", "caption", "hashtags"],
        ["reel_001", "Sunset", "Golden hour 🌅", "travel, #india"],
        ["REEL_002.mov", "", "Line 1\nLine 2 #food", "food street"],
        ["", "", "", ""],
        ["missing.mp4", "", "x", ""],
        ["dup.mp4", "", "y", ""],
        ["reel_001.mp4", "", "again", ""],
        ["reel_002", "", "", ""],
      ],
      videos,
    );
    expect(r.error).toBeUndefined();
    expect(r.rows.map((x) => [x.row, x.video?.id ?? null, x.problems])).toEqual([
      [2, "a", []],
      [3, "b", []],
      [5, null, ["No uploaded video with this file name."]],
      [6, null, ["2 uploaded videos have this file name; rename one."]],
      [7, "a", ["Same video as row 2."]],
      [8, "b", ["Same video as row 3.", "Caption and hashtags are both empty."]],
    ]);
    expect(r.rows[0]).toMatchObject({ caption: "Golden hour 🌅\n\n#travel #india", title: "Sunset" });
    expect(r.rows[1]!.caption).toBe("Line 1\nLine 2 #food\n\n#street");
  });

  it("flags Instagram limits per row", () => {
    const tags = Array.from({ length: 31 }, (_, i) => `t${i}`).join(" ");
    const r = buildImport([["filename", "hashtags"], ["reel_001", tags]], videos);
    expect(r.rows[0]!.problems).toEqual(["31 hashtags; Instagram allows 30."]);
  });

  it("explains a missing header", () => {
    expect(buildImport([["foo", "bar"]], videos).error).toMatch(/header row/);
  });

  it("parses CSV with quotes, commas, newlines and BOM", () => {
    expect(parseCsv('\uFEFFfilename,caption\r\nreel_001,"Hello, ""world""\nline 2"\r\nreel_002,plain\n')).toEqual([
      ["filename", "caption"],
      ["reel_001", 'Hello, "world"\nline 2'],
      ["reel_002", "plain"],
    ]);
  });

  it("builds an Excel-friendly template that round-trips", () => {
    const csv = templateCsv([{ filename: "a,b.mp4", title: "T", caption: 'say "hi"' }]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(parseCsv(csv)).toEqual([
      ["filename", "title", "caption", "hashtags"],
      ["a,b.mp4", "T", 'say "hi"', ""],
    ]);
  });

  it("reads a real .xlsx file", async () => {
    const strings = ["filename", "caption", "hashtags", "reel_001.mp4", "ನಮಸ್ಕಾರ 🙏\nsecond line", "kannada reels"];
    const si = strings.map((t) => `<si><t xml:space="preserve">${t}</t></si>`).join("");
    const cell = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
    const xlsx = zipSync({
      "[Content_Types].xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
      ),
      "xl/sharedStrings.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${si}</sst>`),
      "xl/worksheets/sheet1.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cell("A1", 0)}${cell("B1", 1)}${cell("C1", 2)}</row><row r="2">${cell("A2", 3)}${cell("B2", 4)}${cell("C2", 5)}</row></sheetData></worksheet>`,
      ),
    });
    const file = new File([xlsx], "captions.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const rows = await readSpreadsheet(file);
    const r = buildImport(rows, videos);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ problems: [], caption: "ನಮಸ್ಕಾರ 🙏\nsecond line\n\n#kannada #reels" });
    expect(r.rows[0]!.video?.id).toBe("a");
  });

  it("rejects other file types with a clear message", async () => {
    await expect(readSpreadsheet(new File(["x"], "captions.pdf"))).rejects.toThrow(/Excel \(\.xlsx\) or CSV/);
  });
});
