import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { CAPTION_MAX, HASHTAG_MAX, countHashtags, formatBytes, formatDuration, type VideoDto } from "@reels/shared";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form-controls";
import { TriangleAlert } from "@/components/icons";
import { errorMessage } from "@/lib/api";
import { useUpdateVideo } from "./useVideos";
import { cn } from "@/lib/utils";

const schema = z.object({
  title: z.string().trim().min(1, "Give the Reel a title.").max(200),
  caption: z
    .string()
    .max(CAPTION_MAX, `Captions can be at most ${CAPTION_MAX} characters.`)
    .refine((c) => countHashtags(c) <= HASHTAG_MAX, `Instagram allows at most ${HASHTAG_MAX} hashtags.`),
});

export function VideoEditDialog({ video, onClose }: { video: VideoDto | null; onClose: () => void }) {
  const update = useUpdateVideo();
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), values: video ? { title: video.title, caption: video.caption } : undefined });
  const caption = useWatch({ control: form.control, name: "caption" }) ?? "";
  const submit = form.handleSubmit(async (values) => {
    if (!video) return;
    try {
      await update.mutateAsync({ id: video.id, ...values });
      toast.success("Saved");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });
  return (
    <Dialog open={!!video} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Edit Reel details</DialogTitle>
            <DialogDescription>The caption is posted with the Reel. Changes also apply to its pending schedule.</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            <Field label="Title" htmlFor="v-title" hint="Only shown inside this app." error={form.formState.errors.title?.message}>
              <Input id="v-title" {...form.register("title")} aria-invalid={!!form.formState.errors.title} />
            </Field>
            <Field
              label="Caption"
              htmlFor="v-caption"
              error={form.formState.errors.caption?.message}
              hint={<span className={cn("tabular", caption.length > CAPTION_MAX && "text-danger")}>{caption.length} / {CAPTION_MAX} · <span className={cn(countHashtags(caption) > HASHTAG_MAX && "text-danger")}>{countHashtags(caption)} / {HASHTAG_MAX} hashtags</span></span>}
            >
              <Textarea id="v-caption" rows={6} placeholder="Write a caption, add #hashtags…" {...form.register("caption")} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={update.isPending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VideoPreviewDialog({ video, onClose }: { video: VideoDto | null; onClose: () => void }) {
  return (
    <Dialog open={!!video} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        {video && (
          <div className="grid gap-0 sm:grid-cols-[minmax(0,300px)_1fr]">
            <div className="bg-black sm:rounded-l-xl">
              {video.publicVideoUrl ? (
                <video src={video.publicVideoUrl} controls playsInline poster={video.thumbnailUrl ?? undefined} className="mx-auto aspect-[9/16] max-h-[70vh] w-full object-contain" />
              ) : (
                <div className="grid aspect-[9/16] place-items-center text-sm text-white/70">Video removed from storage</div>
              )}
            </div>
            <div className="grid content-start gap-4 p-6">
              <div className="pr-6">
                <DialogTitle>{video.title}</DialogTitle>
                <DialogDescription className="mt-1 break-all">{video.filename}</DialogDescription>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <Meta label="Size" value={formatBytes(video.fileSize)} />
                <Meta label="Duration" value={formatDuration(video.durationMs)} />
                <Meta label="Resolution" value={video.width && video.height ? `${video.width}×${video.height}` : "—"} />
                <Meta label="Uploaded" value={new Date(video.createdAt).toLocaleDateString()} />
              </dl>
              <div>
                <p className="text-[13px] font-medium">Caption</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{video.caption || "No caption yet."}</p>
              </div>
              {video.specWarnings.length > 0 && (
                <ul className="grid gap-1.5 rounded-md bg-st-paused/10 p-3 text-[13px]">
                  {video.specWarnings.map((w) => (
                    <li key={w} className="flex gap-2"><TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-st-paused" />{w}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Meta({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 tabular">{value}</dd>
    </div>
  );
}
