import * as React from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CloudUpload } from "@/components/icons";

export function Dropzone({ onFiles, compact }: { onFiles: (files: File[]) => void; compact?: boolean }) {
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const depth = React.useRef(0);
  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(files);
      }}
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-dashed text-center transition-colors",
        compact ? "flex-row gap-3 px-4 py-3" : "px-6 py-10",
        over ? "border-accent bg-accent-soft" : "bg-surface hover:border-muted-foreground/40",
      )}
      data-testid="dropzone"
    >
      <div className={cn("grid place-items-center rounded-full bg-muted text-muted-foreground", compact ? "size-8" : "mb-3 size-11")}>
        <CloudUpload className={compact ? "size-4" : "size-5"} />
      </div>
      <div className={cn(compact && "flex-1 text-left")}>
        <p className="text-sm font-medium">{over ? "Drop to upload" : "Drag Reels here to upload"}</p>
        <p className="text-[13px] text-muted-foreground">MP4 or MOV, uploaded straight to your R2 storage. You can add many at once.</p>
      </div>
      <Button variant={compact ? "secondary" : "primary"} size={compact ? "sm" : "md"} className={cn(!compact && "mt-4")} onClick={() => input.current?.click()}>
        Choose files
      </Button>
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.mov"
        multiple
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
