import * as React from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { CAPTION_MAX, isValidTimeZone, type InstagramStatusDto, type SettingsDto } from "@reels/shared";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { allTimeZones, formatDateTime, relativeTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ConfirmDialog";
import { ErrorState, PageHeader, Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, NativeSelect, Switch, Textarea } from "@/components/ui/form-controls";
import { Badge, Skeleton } from "@/components/ui/misc";
import { Activity, CircleCheck, CircleX, Database, HardDrive, InstagramGlyph, Play, RotateCcw } from "@/components/icons";
import { StorageMeter } from "@/features/library/StorageMeter";
import { useVideos } from "@/features/library/useVideos";
import { useInstagramStatus, usePublishingToggle, useSchedulerHealth, useSettings, useUpdateSettings } from "./useSettings";

type TestResult = { ok: boolean; message: string };

export function SettingsPage() {
  const settingsQ = useSettings();
  useOAuthResultToast();
  const { hash } = useLocation();
  React.useEffect(() => {
    if (hash && settingsQ.data) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [hash, settingsQ.data]);

  if (settingsQ.isError) return <ErrorState message={errorMessage(settingsQ.error)} onRetry={() => settingsQ.refetch()} />;
  const s = settingsQ.data;
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Connections, publishing defaults and system health." />
      {!s ? (
        <div className="space-y-4">
          <Skeleton className="h-40" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="space-y-6">
            <InstagramCard />
            <PublishingCard settings={s} />
            <SchedulerCard />
          </div>
          <div className="space-y-6">
            <DefaultsCard settings={s} />
            <IntegrationsCard settings={s} />
            <StorageMeter />
          </div>
        </div>
      )}
    </div>
  );
}

/** The OAuth callback redirects to /settings?instagram=connected or ?instagram_error=…; show it once, then clean the URL. */
function useOAuthResultToast() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const ok = params.get("instagram");
  const err = params.get("instagram_error");
  React.useEffect(() => {
    if (!ok && !err) return;
    if (ok === "connected") toast.success("Instagram connected.");
    if (err) {
      const friendly: Record<string, string> = {
        invalid_state: "The connection attempt didn't match this session. Please try again.",
        expired_state: "The connection attempt took too long. Please try again.",
        missing_code: "Instagram didn't return an authorization code. Please try again.",
      };
      toast.error(`Instagram connection failed: ${friendly[err] ?? err}`);
    }
    void qc.invalidateQueries({ queryKey: qk.instagram });
    void qc.invalidateQueries({ queryKey: qk.dashboard });
    const next = new URLSearchParams(params);
    next.delete("instagram");
    next.delete("instagram_error");
    setParams(next, { replace: true });
  }, [ok, err, params, setParams, qc]);
}

function InstagramCard() {
  const q = useInstagramStatus();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [result, setResult] = React.useState<TestResult | null>(null);
  const call = useMutation({
    mutationFn: (what: "test" | "refresh" | "disconnect") => api<{ ok?: boolean; message?: string; result?: string; status: InstagramStatusDto }>(`/instagram/${what}`, { method: "POST", body: {} }),
    onSuccess: (r, what) => {
      qc.setQueryData(qk.instagram, r.status);
      void qc.invalidateQueries({ queryKey: qk.dashboard });
      void qc.invalidateQueries({ queryKey: qk.settings });
      if (what === "disconnect") return void toast.success("Instagram disconnected. Automatic publishing is off.");
      setResult({ ok: r.ok ?? r.result !== "failed", message: r.message ?? "" });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const st = q.data;
  const connected = st?.status === "CONNECTED";

  return (
    <Card id="instagram">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <InstagramGlyph className="size-4" /> Instagram
        </CardTitle>
        <CardDescription>Uses the official Instagram API through Meta's login (Unified Login). Your password is never seen by this app.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!st ? (
          q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : <Skeleton className="h-16" />
        ) : (
          <>
            <div className="flex items-center gap-3">
              {st.profilePictureUrl ? <img src={st.profilePictureUrl} alt="" className="size-10 rounded-full border object-cover" referrerPolicy="no-referrer" /> : <div className="size-10 rounded-full bg-muted" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{st.username ? `@${st.username}` : "No account connected"}</p>
                <p className="text-xs text-muted-foreground">
                  {st.accountType && <>{st.accountType.toLowerCase().replace("_", " ")} account · </>}
                  {connected && (st.tokenExpiresAt ? <>Access renews automatically; current token expires {relativeTime(st.tokenExpiresAt)}</> : <>Access token does not expire</>)}
                </p>
              </div>
              <ConnectionBadge status={st.status} />
            </div>
            {st.lastError && st.status !== "CONNECTED" && <p className="rounded-md bg-danger-soft p-2 text-sm text-danger">{st.lastError}</p>}
            {result && <TestMessage r={result} />}
            <div className="flex flex-wrap gap-2">
              <Button variant={connected ? "secondary" : "primary"} onClick={() => window.location.assign("/api/instagram/connect")}>
                <InstagramGlyph className="size-4" /> {st.status === "NOT_CONNECTED" || st.status === "DISCONNECTED" ? "Connect Instagram" : "Reconnect"}
              </Button>
              {st.status !== "NOT_CONNECTED" && st.status !== "DISCONNECTED" && (
                <>
                  <Button disabled={call.isPending} onClick={() => call.mutate("test")}>
                    {call.isPending && call.variables === "test" ? <Spinner /> : <Activity />} Test connection
                  </Button>
                  <Button disabled={call.isPending} onClick={() => call.mutate("refresh")}>
                    {call.isPending && call.variables === "refresh" ? <Spinner /> : <RotateCcw />} Refresh token
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={call.isPending}
                    onClick={async () => {
                      if (await confirm({ title: "Disconnect Instagram?", body: "The stored access token is deleted and automatic publishing is turned off. Scheduled Reels stay in the queue.", confirmLabel: "Disconnect", destructive: true }))
                        call.mutate("disconnect");
                    }}
                  >
                    Disconnect
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ConnectionBadge({ status }: { status: InstagramStatusDto["status"] }) {
  const map = {
    CONNECTED: ["Connected", "bg-st-published/10 text-st-published"],
    INVALID: ["Needs reconnecting", "bg-danger-soft text-danger"],
    DISCONNECTED: ["Disconnected", "bg-muted text-muted-foreground"],
    NOT_CONNECTED: ["Not connected", "bg-muted text-muted-foreground"],
  } as const;
  const [label, cls] = map[status];
  return <Badge className={cls}>{label}</Badge>;
}

function TestMessage({ r }: { r: TestResult }) {
  return (
    <p className={cn("flex items-start gap-2 text-sm", r.ok ? "text-st-published" : "text-danger")} role="status">
      {r.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" /> : <CircleX className="mt-0.5 size-4 shrink-0" />}
      {r.message}
    </p>
  );
}

function PublishingCard({ settings }: { settings: SettingsDto }) {
  const toggle = usePublishingToggle();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic publishing</CardTitle>
        <CardDescription>When on, Cloudflare posts each scheduled Reel at its time, even with this browser closed. Turn off to pause everything.</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {settings.publishingEnabled ? "On: Reels will be published on schedule" : "Off: nothing will be published"}
          <Switch
            aria-label="Automatic publishing"
            checked={settings.publishingEnabled}
            disabled={toggle.isPending}
            onCheckedChange={(v) =>
              toggle.mutate(v, {
                onSuccess: () => toast.success(v ? "Automatic publishing is on." : "Publishing paused."),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          />
        </label>
      </CardContent>
    </Card>
  );
}

function SchedulerCard() {
  const q = useSchedulerHealth();
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => api<{ outcome: string; reason?: string; claimed: number; advanced: number; published: number; failed: number; errors: string[] }>("/settings/scheduler/run", { method: "POST", body: {} }),
    onSuccess: (r) => {
      toast[r.outcome === "ERROR" ? "error" : "success"](
        r.outcome === "OK" ? `Scheduler ran: ${r.claimed} started, ${r.advanced} advanced, ${r.published} published, ${r.failed} failed.` : `Scheduler: ${r.reason ?? r.outcome.toLowerCase().replace("_", " ")}`,
      );
      for (const k of [qk.health, qk.dashboard, ["posts"]]) void qc.invalidateQueries({ queryKey: k });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const h = q.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scheduler health</CardTitle>
        <CardDescription>A Cloudflare Cron Trigger checks every minute; the database is only woken when a Reel is due.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!h ? (
          <Skeleton className="h-20" />
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm" data-testid="scheduler-health">
            <dt className="text-muted-foreground">Status</dt>
            <dd className={cn(h.stalled ? "text-danger" : "text-st-published")}>{h.stalled ? "Not running: check the cron trigger" : "Healthy"}</dd>
            <dt className="text-muted-foreground">Last database run</dt>
            <dd>{h.lastDbRunAt ? `${relativeTime(h.lastDbRunAt)} (${h.lastOutcome?.toLowerCase() ?? "unknown"})` : "Never"}</dd>
            <dt className="text-muted-foreground">Next wake-up</dt>
            <dd>{h.nextWakeAt ? formatDateTime(h.nextWakeAt, Intl.DateTimeFormat().resolvedOptions().timeZone) : "Nothing due"}</dd>
            {h.lastError && (
              <>
                <dt className="text-muted-foreground">Last error (24h)</dt>
                <dd className="break-words text-danger">{h.lastError}</dd>
              </>
            )}
          </dl>
        )}
        <Button onClick={() => run.mutate()} disabled={run.isPending}>
          {run.isPending ? <Spinner /> : <Play />} Run now
        </Button>
      </CardContent>
    </Card>
  );
}

const GB = 1024 ** 3;
const defaultsSchema = z
  .object({
    defaultTimezone: z.string().refine(isValidTimeZone, "Pick a valid timezone."),
    defaultPostTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM."),
    defaultIntervalDays: z.number({ error: "Enter a number." }).int().min(1, "At least 1 day.").max(30, "At most 30 days."),
    captionMode: z.enum(["per_video", "template"]),
    captionTemplate: z.string().max(CAPTION_MAX, `At most ${CAPTION_MAX} characters.`),
    shareToFeedDefault: z.boolean(),
    storageLimitGb: z.number({ error: "Enter a number." }).min(0.1, "Too small.").max(1000),
    storageWarnPct: z.number({ error: "Enter a number." }).int().min(10).max(100),
    deleteAfterPublish: z.boolean(),
  })
  .refine((v) => v.captionMode !== "template" || v.captionTemplate.trim().length > 0, { path: ["captionTemplate"], message: "Write a template, or use each video's own caption." });
type Defaults = z.infer<typeof defaultsSchema>;

function DefaultsCard({ settings: s }: { settings: SettingsDto }) {
  const update = useUpdateSettings();
  const values = React.useMemo<Defaults>(
    () => ({
      defaultTimezone: s.defaultTimezone,
      defaultPostTime: s.defaultPostTime,
      defaultIntervalDays: s.defaultIntervalDays,
      captionMode: s.captionMode,
      captionTemplate: s.captionTemplate,
      shareToFeedDefault: s.shareToFeedDefault,
      storageLimitGb: Math.round((s.storageLimitBytes / GB) * 10) / 10,
      storageWarnPct: Math.round(s.storageWarnRatio * 100),
      deleteAfterPublish: s.deleteAfterPublish,
    }),
    [s],
  );
  const form = useForm<Defaults>({ resolver: zodResolver(defaultsSchema), values });
  const mode = useWatch({ control: form.control, name: "captionMode" });
  const err = form.formState.errors;

  const submit = form.handleSubmit(async ({ storageLimitGb, storageWarnPct, ...rest }) => {
    try {
      await update.mutateAsync({ ...rest, storageLimitBytes: Math.round(storageLimitGb * GB), storageWarnRatio: storageWarnPct / 100 });
      toast.success("Settings saved.");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Defaults</CardTitle>
        <CardDescription>Used when you create a new schedule.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <Field label="Timezone" htmlFor="s-tz" error={err.defaultTimezone?.message} className="sm:col-span-2">
            <NativeSelect id="s-tz" {...form.register("defaultTimezone")}>
              {allTimeZones(s.defaultTimezone).map((z) => (
                <option key={z}>{z}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Posting time" htmlFor="s-time" error={err.defaultPostTime?.message}>
            <Input id="s-time" type="time" {...form.register("defaultPostTime")} />
          </Field>
          <Field label="Days between posts" htmlFor="s-int" error={err.defaultIntervalDays?.message}>
            <Input id="s-int" type="number" min={1} max={30} {...form.register("defaultIntervalDays", { valueAsNumber: true })} />
          </Field>
          <Field label="Caption" htmlFor="s-cm" className="sm:col-span-2">
            <NativeSelect id="s-cm" {...form.register("captionMode")}>
              <option value="per_video">Use each video's own caption</option>
              <option value="template">Use a template for every Reel</option>
            </NativeSelect>
          </Field>
          {mode === "template" && (
            <Field label="Caption template" htmlFor="s-tpl" error={err.captionTemplate?.message} hint="{title} and {filename} are replaced for each Reel." className="sm:col-span-2">
              <Textarea id="s-tpl" rows={4} {...form.register("captionTemplate")} />
            </Field>
          )}
          <Controller
            control={form.control}
            name="shareToFeedDefault"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
                Also show new Reels in the main feed grid
                <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Share to feed by default" />
              </label>
            )}
          />
          <Field label="Storage allowance (GB)" htmlFor="s-gb" error={err.storageLimitGb?.message} hint="R2 free tier: 10 GB.">
            <Input id="s-gb" type="number" step="0.1" {...form.register("storageLimitGb", { valueAsNumber: true })} />
          </Field>
          <Field label="Warn at (%)" htmlFor="s-warn" error={err.storageWarnPct?.message}>
            <Input id="s-warn" type="number" min={10} max={100} {...form.register("storageWarnPct", { valueAsNumber: true })} />
          </Field>
          <Controller
            control={form.control}
            name="deleteAfterPublish"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
                <span>
                  Delete the video file from R2 after it's published
                  <span className="block text-xs text-muted-foreground">Frees storage. The history entry and Instagram post stay.</span>
                </span>
                <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Delete after publish" />
              </label>
            )}
          />
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="ghost" disabled={!form.formState.isDirty} onClick={() => form.reset(values)}>
              Discard
            </Button>
            <Button type="submit" variant="primary" disabled={update.isPending || !form.formState.isDirty}>
              {update.isPending && <Spinner />} Save
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function IntegrationsCard({ settings: s }: { settings: SettingsDto }) {
  const [results, setResults] = React.useState<Record<string, TestResult>>({});
  const [videoId, setVideoId] = React.useState("");
  const navigate = useNavigate();
  const videos = useVideos({ filter: "all", sort: "created_at", order: "desc", pageSize: 50 });
  const uploaded = (videos.data?.items ?? []).filter((v) => v.uploadStatus === "UPLOADED");
  const test = useMutation({
    mutationFn: ({ path, body }: { key: string; path: string; body?: unknown }) => api<TestResult>(path, { method: "POST", body: body ?? {} }),
    onSuccess: (r, v) => setResults((x) => ({ ...x, [v.key]: r })),
    onError: (e, v) => setResults((x) => ({ ...x, [v.key]: { ok: false, message: errorMessage(e) } })),
  });
  const busy = (key: string) => test.isPending && test.variables?.key === key;

  const rows: { key: string; label: string; icon: React.ComponentType<{ className?: string }>; configured: boolean; detail?: string; path?: string }[] = [
    { key: "db", label: "Database (Neon PostgreSQL)", icon: Database, configured: s.integrations.database, path: "/settings/test/database" },
    { key: "r2", label: "Cloudflare R2 storage", icon: HardDrive, configured: s.integrations.r2, detail: s.integrations.r2PublicBaseUrl ?? "Public URL not set", path: "/settings/test/r2" },
    { key: "ig", label: "Instagram app credentials", icon: InstagramGlyph, configured: s.integrations.instagramApp },
    { key: "key", label: "Token encryption key", icon: Activity, configured: s.integrations.encryptionKey },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>Secrets live in Cloudflare and are never sent to the browser; this only shows whether each one is set.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y rounded-md border">
          {rows.map((r) => (
            <li key={r.key} className="space-y-1.5 px-3 py-2.5" data-testid={`integration-${r.key}`}>
              <div className="flex items-center gap-3">
                <r.icon className="size-4 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{r.label}</p>
                  {r.detail && <p className="truncate text-xs text-muted-foreground">{r.detail}</p>}
                </div>
                <Badge className={r.configured ? "bg-st-published/10 text-st-published" : "bg-danger-soft text-danger"}>{r.configured ? "Configured" : "Missing"}</Badge>
                {r.path && (
                  <Button size="sm" disabled={busy(r.key)} onClick={() => test.mutate({ key: r.key, path: r.path! })}>
                    {busy(r.key) && <Spinner />} Test
                  </Button>
                )}
              </div>
              {results[r.key] && <TestMessage r={results[r.key]!} />}
            </li>
          ))}
        </ul>

        <div className="space-y-2 rounded-md border px-3 py-2.5">
          <p className="text-sm font-medium">Can Instagram download a video?</p>
          <p className="text-xs text-muted-foreground">Instagram fetches each Reel from its public R2 link. Check one before your first scheduled post.</p>
          {uploaded.length ? (
            <div className="flex gap-2">
              <NativeSelect aria-label="Video to check" value={videoId} onChange={(e) => setVideoId(e.target.value)} className="flex-1">
                <option value="">Choose a video…</option>
                {uploaded.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </NativeSelect>
              <Button disabled={!videoId || busy("url")} onClick={() => test.mutate({ key: "url", path: "/settings/test/video-url", body: { videoId } })}>
                {busy("url") && <Spinner />} Check
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="link" onClick={() => navigate("/library")}>
              Upload a video first
            </Button>
          )}
          {results.url && <TestMessage r={results.url} />}
        </div>
      </CardContent>
    </Card>
  );
}
