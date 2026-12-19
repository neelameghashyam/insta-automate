import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Paged, VideoDto } from "@reels/shared";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/common";
import { CircleCheck, Download, FileSpreadsheet, TriangleAlert } from "@/components/icons";
import { buildImport, readSpreadsheet, templateCsv, type ImportRow } from "./captionImport";
import { useInvalidateAll } from "./useVideos";

/** Every uploaded video (the list endpoint pages at 200). */
async function fetchAllVideos(): Promise<VideoDto[]> {
  const out: VideoDto[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await api<Paged<VideoDto>>("/videos", { query: { page, pageSize: 200, sort: "filename", order: "asc" } });
    out.push(...r.items);
    if (out.length >= r.total || !r.items.length) break;
  }
  return out.filter((v) => v.uploadStatus === "UPLOADED");
}

export function CaptionImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rows, setRows] = React.useState<ImportRow[] | null>(null);
  const [fileName, setFileName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const invalidate = useInvalidateAll();

  const reset = () => {
    setRows(null);
    setFileName("");
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  async function onFile(file: File | undefined) {
    if (!file) return;
    reset();
    setFileName(file.name);
    setReading(true);
    try {
      const [cells, videos] = await Promise.all([readSpreadsheet(file), fetchAllVideos()]);
      const r = buildImport(cells, videos);
      if (r.error) setError(r.error);
      else if (!r.rows.length) setError("The file has a header row but no captions under it.");
      else setRows(r.rows);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function downloadTemplate() {
    try {
      const videos = await fetchAllVideos();
      const blob = new Blob([templateCsv(videos)], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "reel-captions.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const ready = (rows ?? []).filter((r) => r.video && !r.problems.length);
  const problems = (rows ?? []).filter((r) => r.problems.length);

  const apply = useMutation({
    mutationFn: () =>
      api<{ updated: number; schedulesUpdated: number; missing: string[] }>("/videos/bulk-captions", {
        method: "POST",
        body: { items: ready.map((r) => ({ id: r.video!.id, caption: r.caption, ...(r.title ? { title: r.title } : {}) })) },
      }),
    onSuccess: async (r) => {
      await invalidate();
      toast.success(`Captions saved for ${r.updated} Reel${r.updated === 1 ? "" : "s"}${r.schedulesUpdated ? ` (${r.schedulesUpdated} scheduled post${r.schedulesUpdated === 1 ? "" : "s"} updated too)` : ""}.`);
      close();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import captions from Excel</DialogTitle>
          <DialogDescription>
            One row per Reel with columns <b>filename</b>, <b>caption</b>, <b>hashtags</b> and optionally <b>title</b>. Rows are matched to uploaded videos by file name; hashtags are added after the caption.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => inputRef.current?.click()} disabled={reading}>
              {reading ? <Spinner /> : <FileSpreadsheet />} Choose Excel or CSV file
            </Button>
            <Button onClick={downloadTemplate}>
              <Download /> Download template with my file names
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="hidden"
              aria-label="Spreadsheet file"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </div>

          {error && (
            <p className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger" role="alert">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          )}

          {rows && (
            <>
              <p className="text-sm" data-testid="import-summary">
                <b>{fileName}</b>: {ready.length} ready{problems.length ? `, ${problems.length} with problems (skipped)` : ""}.
              </p>
              <div className="max-h-[50vh] overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 border-b bg-surface text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Row</th>
                      <th className="px-2 py-1.5 font-medium">File</th>
                      <th className="px-2 py-1.5 font-medium">Caption</th>
                      <th className="px-2 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {rows.map((r) => (
                      <tr key={r.row} data-testid="import-row" className={cn(r.problems.length && "bg-danger-soft/50")}>
                        <td className="px-2 py-1.5 align-top tabular-nums text-muted-foreground">{r.row}</td>
                        <td className="max-w-40 truncate px-2 py-1.5 align-top" title={r.filename}>
                          {r.filename || "—"}
                          {r.title && <span className="block truncate text-xs text-muted-foreground">Title: {r.title}</span>}
                        </td>
                        <td className="px-2 py-1.5 align-top">
                          <p className="line-clamp-3 whitespace-pre-wrap break-words">{r.caption || <span className="text-muted-foreground">(empty)</span>}</p>
                        </td>
                        <td className="w-48 px-2 py-1.5 align-top">
                          {r.problems.length ? (
                            <ul className="space-y-0.5 text-xs text-danger">
                              {r.problems.map((p) => (
                                <li key={p}>{p}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-st-published">
                              <CircleCheck className="size-3.5" /> Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready.length || apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending && <Spinner />} Apply {ready.length || ""} caption{ready.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
