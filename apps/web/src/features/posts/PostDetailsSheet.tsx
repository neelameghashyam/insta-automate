import type { PostDto } from "@reels/shared";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorState, Spinner, VideoThumb } from "@/components/common";
import { ExternalLink, TriangleAlert } from "@/components/icons";
import { errorMessage } from "@/lib/api";
import { formatDateTime, humanizeTimes, relativeTime, zoneAbbr } from "@/lib/datetime";
import { PostActionButtons, type MenuAction } from "./PostActions";
import { usePost } from "./usePosts";

const FAILURE_TEXT: Record<string, string> = {
  AMBIGUOUS: "We couldn't confirm whether Instagram published this Reel. Check your profile before retrying.",
  AUTH: "Instagram rejected the login. Reconnect your account in Settings, then retry.",
  PERMANENT: "Instagram rejected this Reel. Check the error below; retrying without changes will usually fail again.",
  TRANSIENT_EXHAUSTED: "Instagram kept failing temporarily. Retrying later usually works.",
};

export function PostDetailsSheet({ postId, onClose, run }: { postId: string | null; onClose: () => void; run: (p: PostDto, a: MenuAction) => void }) {
  const q = usePost(postId);
  const p = q.data;
  return (
    <Dialog open={!!postId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" aria-describedby={undefined}>
        {q.isLoading || !p ? (
          <div className="flex flex-1 items-center justify-center">
            <DialogTitle className="sr-only">Post details</DialogTitle>
            {q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : <Spinner />}</div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{p.videoTitle}</DialogTitle>
              <DialogDescription asChild>
                <div className="flex items-center gap-2">
                  <StatusBadge status={p.status} />
                  {p.publishStage && p.status === "PROCESSING" && <span className="text-xs">Stage: {p.publishStage.toLowerCase().replace("_", " ")}</span>}
                </div>
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-5">
              <div className="flex gap-4">
                <VideoThumb src={p.thumbnailUrl} className="h-32 w-[4.5rem] shrink-0" />
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{p.status === "PUBLISHED" ? "Planned" : "Posts"}</dt>
                  <dd>
                    {formatDateTime(p.scheduledAtUtc, p.timezone)} {zoneAbbr(p.timezone, new Date(p.scheduledAtUtc))}
                    {["SCHEDULED", "PAUSED", "DRAFT"].includes(p.status) && <span className="block text-xs text-muted-foreground">{relativeTime(p.scheduledAtUtc)}</span>}
                  </dd>
                  {p.publishedAt && (
                    <>
                      <dt className="text-muted-foreground">Published</dt>
                      <dd>{formatDateTime(p.publishedAt, p.timezone)}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Attempts</dt>
                  <dd>{p.attempts}</dd>
                  <dt className="text-muted-foreground">In feed</dt>
                  <dd>{p.shareToFeed ? "Yes" : "Reels tab only"}</dd>
                </dl>
              </div>

              {p.instagramPermalink && (
                <a className="inline-flex items-center gap-1 text-sm text-accent hover:underline" href={p.instagramPermalink} target="_blank" rel="noreferrer noopener">
                  View on Instagram <ExternalLink className="size-3.5" />
                </a>
              )}

              {p.status === "FAILED" && (
                <div className="rounded-md border border-danger/40 bg-danger-soft p-3 text-sm" role="alert">
                  <p className="flex items-center gap-2 font-medium text-danger">
                    <TriangleAlert className="size-4" /> Not published
                  </p>
                  {p.failureKind && <p className="mt-1">{FAILURE_TEXT[p.failureKind]}</p>}
                  {p.errorMessage && <p className="mt-1 break-words text-muted-foreground">{p.errorMessage}</p>}
                </div>
              )}

              <PostActionButtons post={p} run={run} />

              <section>
                <h3 className="mb-1 text-sm font-medium">Caption</h3>
                <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{p.caption || <span className="text-muted-foreground">No caption</span>}</p>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-medium">Activity</h3>
                <ol className="space-y-2 border-l pl-4" aria-label="Activity log">
                  {p.logs.map((l) => (
                    <li key={l.id} className="text-sm">
                      <p>{humanizeTimes(l.message, p.timezone)}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(l.createdAt, p.timezone)} · {l.actor === "scheduler" ? "Automatic" : "You"}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            </DialogBody>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
