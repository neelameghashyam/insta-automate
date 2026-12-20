import * as React from "react";
import { toast } from "sonner";
import { isEditable, retryEligibility, todayInTimeZone, utcToLocalParts, type PostDto } from "@reels/shared";
import { errorMessage, ApiError } from "@/lib/api";
import { allTimeZones } from "@/lib/datetime";
import { useConfirm } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Switch, Textarea } from "@/components/ui/form-controls";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/misc";
import { Spinner } from "@/components/common";
import { CalendarClock, CircleCheck, Ellipsis, Pause, Pencil, Play, RotateCcw, Upload, X } from "@/components/icons";
import { useEditPost, usePostAction, type PostAction } from "./usePosts";

export type MenuAction = PostAction | "edit";

/** Which actions make sense for a post in its current state. */
export function availableActions(post: Pick<PostDto, "status" | "failureKind">): MenuAction[] {
  const out: MenuAction[] = [];
  if (isEditable(post.status)) out.push("edit", "reschedule");
  if (post.status === "SCHEDULED") out.push("pause");
  if (post.status === "PAUSED") out.push("resume");
  if (isEditable(post.status)) out.push("publish-now");
  if (post.status === "FAILED" && retryEligibility(post).allowed) out.push("retry");
  if (post.status === "FAILED") out.push("mark-published");
  if (isEditable(post.status)) out.push("unschedule");
  return out;
}

const LABELS: Record<MenuAction, string> = {
  edit: "Edit caption",
  reschedule: "Reschedule",
  pause: "Pause",
  resume: "Resume",
  "publish-now": "Publish now",
  retry: "Retry",
  "mark-published": "Mark as published",
  unschedule: "Unschedule",
};
const ICONS: Record<MenuAction, React.ComponentType<{ className?: string }>> = {
  edit: Pencil,
  reschedule: CalendarClock,
  pause: Pause,
  resume: Play,
  "publish-now": Upload,
  retry: RotateCcw,
  "mark-published": CircleCheck,
  unschedule: X,
};

/**
 * Runs post actions with the right confirmations. Render `dialogs` once in the page.
 * Returns `run(post, action)`.
 */
export function usePostActions() {
  const confirm = useConfirm();
  const action = usePostAction();
  const [rescheduling, setRescheduling] = React.useState<PostDto | null>(null);
  const [marking, setMarking] = React.useState<PostDto | null>(null);
  const [editing, setEditing] = React.useState<PostDto | null>(null);

  async function send(post: PostDto, a: PostAction, body?: unknown, ok?: string) {
    try {
      await action.mutateAsync({ id: post.id, action: a, body });
      if (ok) toast.success(ok);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    }
  }

  async function run(post: PostDto, a: MenuAction) {
    switch (a) {
      case "edit":
        return setEditing(post);
      case "reschedule":
        return setRescheduling(post);
      case "mark-published":
        return setMarking(post);
      case "pause":
        return send(post, "pause", undefined, `“${post.videoTitle}” paused.`);
      case "resume":
        return send(post, "resume", undefined, `“${post.videoTitle}” resumed.`);
      case "unschedule":
        if (await confirm({ title: "Unschedule this Reel?", body: `“${post.videoTitle}” will not be posted. The video stays in your library so you can schedule it again.`, confirmLabel: "Unschedule", destructive: true }))
          return send(post, "unschedule", undefined, "Reel unscheduled.");
        return;
      case "publish-now":
        if (
          await confirm({
            title: "Publish to Instagram now?",
            body: (
              <>
                “{post.videoTitle}” will be posted to your real Instagram account right away. Instagram usually needs a minute or two to process a Reel; this page updates when it is live.
              </>
            ),
            confirmLabel: "Publish now",
            typeToConfirm: "PUBLISH",
          })
        ) {
          return send(post, "publish-now", { confirm: "PUBLISH" }, "Publishing started. Instagram is processing the Reel.");
        }
        return;
      case "retry": {
        const elig = retryEligibility(post);
        if (elig.allowed && elig.requiresConfirmation) {
          const ok = await confirm({
            title: "Instagram may already have this Reel",
            body: (
              <>
                The last attempt was interrupted after the publish request was sent, so we couldn't confirm whether it went live. <strong>Open your Instagram profile and check first.</strong> If it is there, choose “Mark as published” instead. Retrying a Reel that is already live will post it twice.
              </>
            ),
            confirmLabel: "I checked: it's not on Instagram, retry",
            destructive: true,
          });
          if (ok) return send(post, "retry", { confirmPossibleDuplicate: true }, "Retry scheduled.");
          return;
        }
        return send(post, "retry", {}, "Retry scheduled.");
      }
    }
  }

  const dialogs = (
    <>
      <RescheduleDialog post={rescheduling} onClose={() => setRescheduling(null)} onSubmit={(body) => send(rescheduling!, "reschedule", body, "Reel rescheduled.")} />
      <MarkPublishedDialog post={marking} onClose={() => setMarking(null)} onSubmit={(body) => send(marking!, "mark-published", body, "Marked as published.")} />
      <EditPostDialog post={editing} onClose={() => setEditing(null)} />
    </>
  );
  return { run, dialogs, pending: action.isPending };
}

export function PostActionsMenu({ post, run, label = "Actions" }: { post: PostDto; run: (p: PostDto, a: MenuAction) => void; label?: string }) {
  const actions = availableActions(post);
  if (!actions.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={`${label} for ${post.videoTitle}`}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((a, i) => {
          const Icon = ICONS[a];
          return (
            <React.Fragment key={a}>
              {a === "unschedule" && i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem destructive={a === "unschedule"} onSelect={() => run(post, a)}>
                <Icon className="size-4" /> {LABELS[a]}
              </DropdownMenuItem>
            </React.Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Inline buttons (used in the details sheet). */
export function PostActionButtons({ post, run }: { post: PostDto; run: (p: PostDto, a: MenuAction) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {availableActions(post).map((a) => {
        const Icon = ICONS[a];
        return (
          <Button key={a} size="sm" variant={a === "unschedule" ? "ghost" : a === "retry" || a === "publish-now" ? "primary" : "secondary"} onClick={() => run(post, a)}>
            <Icon /> {LABELS[a]}
          </Button>
        );
      })}
    </div>
  );
}

function RescheduleDialog({ post, onClose, onSubmit }: { post: PostDto | null; onClose: () => void; onSubmit: (b: { localDate: string; localTime: string; timezone: string }) => Promise<boolean> }) {
  const [v, setV] = React.useState({ localDate: "", localTime: "", timezone: "" });
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);
  if (post && open !== post.id) {
    // Reset the form when a different post is opened (render-time sync, no effect needed).
    const local = utcToLocalParts(post.scheduledAtUtc, post.timezone);
    setOpen(post.id);
    setV({ ...local, timezone: post.timezone });
  }
  if (!post && open !== null) setOpen(null);
  const min = post ? todayInTimeZone(v.timezone || post.timezone) : undefined;

  return (
    <Dialog open={!!post} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const ok = await onSubmit(v);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Reschedule</DialogTitle>
            <DialogDescription>{post?.videoTitle}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" htmlFor="rs-date">
              <Input id="rs-date" type="date" required min={min} value={v.localDate} onChange={(e) => setV({ ...v, localDate: e.target.value })} />
            </Field>
            <Field label="Time" htmlFor="rs-time">
              <Input id="rs-time" type="time" required value={v.localTime} onChange={(e) => setV({ ...v, localTime: e.target.value })} />
            </Field>
            <Field label="Timezone" htmlFor="rs-tz" className="sm:col-span-2">
              <NativeSelect id="rs-tz" value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })}>
                {allTimeZones(v.timezone).map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </NativeSelect>
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy && <Spinner />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MarkPublishedDialog({ post, onClose, onSubmit }: { post: PostDto | null; onClose: () => void; onSubmit: (b: { permalink?: string }) => Promise<boolean> }) {
  const [link, setLink] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const valid = !link || /^https:\/\/(www\.)?instagram\.com\//.test(link.trim());
  return (
    <Dialog
      open={!!post}
      onOpenChange={(o) => {
        if (!o) {
          setLink("");
          onClose();
        }
      }}
    >
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid) return;
            setBusy(true);
            const ok = await onSubmit(link.trim() ? { permalink: link.trim() } : {});
            setBusy(false);
            if (ok) {
              setLink("");
              onClose();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Mark as published</DialogTitle>
            <DialogDescription>Use this only if you can see “{post?.videoTitle}” on your Instagram profile. It moves to History and won't be posted again.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Link to the Reel (optional)" htmlFor="mp-link" error={valid ? undefined : "Paste an instagram.com link."}>
              <Input id="mp-link" type="url" placeholder="https://www.instagram.com/reel/…" value={link} onChange={(e) => setLink(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !valid}>
              {busy && <Spinner />} Mark as published
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditPostDialog({ post, onClose }: { post: PostDto | null; onClose: () => void }) {
  const edit = useEditPost();
  const [caption, setCaption] = React.useState("");
  const [share, setShare] = React.useState(true);
  const [open, setOpen] = React.useState<string | null>(null);
  if (post && open !== post.id) {
    setOpen(post.id);
    setCaption(post.caption);
    setShare(post.shareToFeed);
  }
  if (!post && open !== null) setOpen(null);
  return (
    <Dialog open={!!post} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            edit.mutate(
              { id: post!.id, caption, shareToFeed: share },
              {
                onSuccess: () => {
                  toast.success("Saved.");
                  onClose();
                },
                onError: (err) => toast.error(err instanceof ApiError ? err.message : errorMessage(err)),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit post</DialogTitle>
            <DialogDescription>{post?.videoTitle}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            <Field label="Caption" htmlFor="ep-caption" hint={`${caption.length} / 2,200 characters`}>
              <Textarea id="ep-caption" rows={6} maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} />
            </Field>
            <label className="flex items-center justify-between gap-3 text-sm">
              Also show in the main feed grid
              <Switch checked={share} onCheckedChange={setShare} aria-label="Share to feed" />
            </label>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={edit.isPending}>
              {edit.isPending && <Spinner />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
