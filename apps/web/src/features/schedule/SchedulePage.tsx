import * as React from "react";
import { useLocation, useNavigate } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { addDaysToLocalDate, todayInTimeZone, type SchedulePreviewInput, type SettingsDto } from "@reels/shared";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { allTimeZones, formatDate, formatHm, zoneAbbr } from "@/lib/datetime";
import { useVideos, useInvalidateAll } from "@/features/library/useVideos";
import { EmptyState, ErrorState, PageHeader, Spinner, VideoThumb } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Field, Input, NativeSelect } from "@/components/ui/form-controls";
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { CalendarClock, ChevronLeft, ChevronRight, GripVertical, Plus, TriangleAlert, X } from "@/components/icons";
import { cn } from "@/lib/utils";
import { WARNING_TEXT, WEEKDAYS, blockingProblems, reorderKeepingTimes, swapVideos, type PreviewSlot } from "./scheduleState";

type Step = "pick" | "rule" | "review";
type Mode = "daily" | "weekly" | "custom";

interface RuleState {
  mode: Mode;
  timezone: string;
  startDate: string;
  time: string;
  intervalDays: number;
  weekdayTimes: Record<number, string[]>;
  custom: Record<string, { localDate: string; localTime: string }>;
}

export function SchedulePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const initialIds = React.useMemo(() => ((location.state as { videoIds?: string[] } | null)?.videoIds ?? []).slice(), [location.state]);
  const [step, setStep] = React.useState<Step>(initialIds.length ? "rule" : "pick");
  const [selected, setSelected] = React.useState<string[]>(initialIds);
  const [slots, setSlots] = React.useState<PreviewSlot[]>([]);
  const [stale, setStale] = React.useState(false);

  const settingsQ = useQuery({ queryKey: qk.settings, queryFn: () => api<SettingsDto>("/settings") });
  const videosQ = useVideos({ filter: "unscheduled", sort: "filename", order: "asc" });
  const candidates = React.useMemo(() => (videosQ.data?.items ?? []).filter((v) => v.uploadStatus === "UPLOADED"), [videosQ.data]);
  const titles = React.useMemo(() => new Map((videosQ.data?.items ?? []).map((v) => [v.id, v.title])), [videosQ.data]);

  const [rule, setRule] = React.useState<RuleState | null>(null);
  const settings = settingsQ.data;
  React.useEffect(() => {
    if (settings && !rule) {
      const tz = settings.defaultTimezone;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time initialisation from server defaults
      setRule({
        mode: "daily",
        timezone: tz,
        startDate: addDaysToLocalDate(todayInTimeZone(tz), 1),
        time: settings.defaultPostTime,
        intervalDays: settings.defaultIntervalDays,
        weekdayTimes: { 1: [settings.defaultPostTime], 3: [settings.defaultPostTime], 5: [settings.defaultPostTime] },
        custom: {},
      });
    }
  }, [settings, rule]);

  const preview = useMutation({
    mutationFn: (input: SchedulePreviewInput) => api<{ slots: PreviewSlot[] }>("/schedule/preview", { method: "POST", body: input }),
    onSuccess: (r) => {
      setSlots(r.slots);
      setStale(false);
      setStep("review");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const invalidate = useInvalidateAll();
  const commit = useMutation({
    mutationFn: (activate: boolean) =>
      api<{ created: number; status: string }>("/schedule/commit", {
        method: "POST",
        body: { activate, slots: slots.map((s) => ({ videoId: s.videoId, scheduledAtUtc: s.scheduledAtUtc, timezone: s.timezone })) },
      }),
    onSuccess: async (r) => {
      await invalidate();
      toast.success(r.status === "SCHEDULED" ? `${r.created} Reel${r.created === 1 ? "" : "s"} scheduled.` : `${r.created} draft${r.created === 1 ? "" : "s"} saved. Activate them from the Queue.`);
      navigate("/queue");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function buildPreview(r: RuleState): SchedulePreviewInput {
    if (r.mode === "daily") return { mode: "daily", videoIds: selected, startDate: r.startDate, time: r.time, timezone: r.timezone, intervalDays: r.intervalDays };
    if (r.mode === "weekly")
      return {
        mode: "weekly",
        videoIds: selected,
        startDate: r.startDate,
        timezone: r.timezone,
        weekdayTimes: Object.fromEntries(Object.entries(r.weekdayTimes).filter(([, t]) => t.length).map(([d, t]) => [d, [...new Set(t)].sort()])),
      };
    return {
      mode: "custom",
      timezone: r.timezone,
      slots: selected.map((id, i) => ({ videoId: id, ...(r.custom[id] ?? { localDate: addDaysToLocalDate(r.startDate, i), localTime: r.time }) })),
    };
  }

  function recheck() {
    if (!rule) return;
    preview.mutate({ mode: "custom", timezone: rule.timezone, slots: slots.map((s) => ({ videoId: s.videoId, localDate: s.localDate, localTime: s.localTime })) });
  }

  if (settingsQ.isError) return <ErrorState message={errorMessage(settingsQ.error)} onRetry={() => settingsQ.refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader title="Schedule" description="Pick Reels, choose when they post, check the plan, then save it." />
      <Stepper step={step} />

      {step === "pick" && (
        <PickStep
          loading={videosQ.isLoading}
          error={videosQ.isError ? errorMessage(videosQ.error) : null}
          candidates={candidates}
          selected={selected}
          onChange={setSelected}
          onNext={() => setStep("rule")}
          onLibrary={() => navigate("/library")}
        />
      )}

      {step === "rule" && (
        <>
          {!rule ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : (
            <RuleStep
              rule={rule}
              onChange={setRule}
              selected={selected}
              titles={titles}
              busy={preview.isPending}
              onBack={() => setStep("pick")}
              onPreview={() => preview.mutate(buildPreview(rule))}
            />
          )}
        </>
      )}

      {step === "review" && (
        <ReviewStep
          slots={slots}
          stale={stale}
          busy={preview.isPending}
          saving={commit.isPending ? (commit.variables ? "activate" : "draft") : null}
          onSlots={(next, timesChanged) => {
            setSlots(next);
            if (timesChanged) setStale(true);
          }}
          onRecheck={recheck}
          onBack={() => setStep("rule")}
          onSave={(activate) => commit.mutate(activate)}
        />
      )}
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const steps: [Step, string][] = [
    ["pick", "Choose Reels"],
    ["rule", "Set times"],
    ["review", "Review & save"],
  ];
  const idx = steps.findIndex(([s]) => s === step);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Progress">
      {steps.map(([s, label], i) => (
        <li key={s} className="flex items-center gap-2" aria-current={s === step ? "step" : undefined}>
          <span className={cn("flex size-6 items-center justify-center rounded-full border text-xs font-medium", i <= idx ? "border-accent bg-accent text-accent-foreground" : "text-muted-foreground")}>{i + 1}</span>
          <span className={cn(i === idx ? "font-medium" : "text-muted-foreground")}>{label}</span>
          {i < steps.length - 1 && <ChevronRight className="size-4 text-muted-foreground" />}
        </li>
      ))}
    </ol>
  );
}

/* ---------------------------------------------------------------- step 1 */

function PickStep({
  loading,
  error,
  candidates,
  selected,
  onChange,
  onNext,
  onLibrary,
}: {
  loading: boolean;
  error: string | null;
  candidates: { id: string; title: string; filename: string; thumbnailUrl: string | null; durationMs: number | null }[];
  selected: string[];
  onChange: (ids: string[]) => void;
  onNext: () => void;
  onLibrary: () => void;
}) {
  const sel = new Set(selected);
  const allOn = candidates.length > 0 && candidates.every((v) => sel.has(v.id));
  const toggle = (id: string, on: boolean) => onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  // Keep posting order = library order (filename) for the chosen set.
  const ordered = () => candidates.filter((v) => sel.has(v.id)).map((v) => v.id);

  if (loading)
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );
  if (error) return <ErrorState message={error} />;
  if (!candidates.length)
    return <EmptyState title="Nothing to schedule" body="Every uploaded Reel is already scheduled or published. Upload more in the Video Library." action={<Button onClick={onLibrary}>Go to library</Button>} />;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Which Reels should be scheduled?</CardTitle>
        <CardDescription>They post in the order shown (by file name). You can reorder them on the review step.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox aria-label="Select all Reels" checked={allOn} onCheckedChange={(c) => onChange(c ? candidates.map((v) => v.id) : [])} />
          Select all ({candidates.length})
        </label>
        <ul className="max-h-[28rem] divide-y overflow-y-auto rounded-md border">
          {candidates.map((v) => (
            <li key={v.id} className="flex items-center gap-3 px-3 py-2">
              <Checkbox aria-label={`Select ${v.title}`} checked={sel.has(v.id)} onCheckedChange={(c) => toggle(v.id, c === true)} />
              <VideoThumb src={v.thumbnailUrl} durationMs={v.durationMs} className="h-12 w-7 shrink-0" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{v.title}</p>
                <p className="truncate text-xs text-muted-foreground">{v.filename}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground" data-testid="pick-count">
            {selected.length} selected
          </span>
          <Button
            variant="primary"
            disabled={!selected.length}
            onClick={() => {
              const o = ordered();
              // Videos pre-selected from the library but not in this list keep their position at the end.
              onChange([...o, ...selected.filter((id) => !o.includes(id))]);
              onNext();
            }}
          >
            Next <ChevronRight />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------------------- step 2 */

function RuleStep({
  rule,
  onChange,
  selected,
  titles,
  busy,
  onBack,
  onPreview,
}: {
  rule: RuleState;
  onChange: (r: RuleState) => void;
  selected: string[];
  titles: Map<string, string>;
  busy: boolean;
  onBack: () => void;
  onPreview: () => void;
}) {
  const set = <K extends keyof RuleState>(k: K, v: RuleState[K]) => onChange({ ...rule, [k]: v });
  const weeklyEmpty = rule.mode === "weekly" && !Object.values(rule.weekdayTimes).some((t) => t.length);

  return (
    <Card>
      <CardHeader>
        <CardTitle>When should they post?</CardTitle>
        <CardDescription>
          {selected.length} Reel{selected.length === 1 ? "" : "s"} selected. Times are in the timezone below ({zoneAbbr(rule.timezone)}).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Timezone" htmlFor="tz">
            <NativeSelect id="tz" value={rule.timezone} onChange={(e) => set("timezone", e.target.value)}>
              {allTimeZones(rule.timezone).map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {rule.mode !== "custom" && (
            <Field label="Start date" htmlFor="start">
              <Input id="start" type="date" value={rule.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </Field>
          )}
        </div>

        <Tabs value={rule.mode} onValueChange={(m) => set("mode", m as Mode)}>
          <TabsList>
            <TabsTrigger value="daily">Daily</TabsTrigger>
            <TabsTrigger value="weekly">Weekly</TabsTrigger>
            <TabsTrigger value="custom">Custom</TabsTrigger>
          </TabsList>

          <TabsContent value="daily" className="pt-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Posting time" htmlFor="time">
                <Input id="time" type="time" value={rule.time} onChange={(e) => set("time", e.target.value)} />
              </Field>
              <Field label="Post every" htmlFor="interval" hint="1 = every day, 2 = every other day.">
                <div className="flex items-center gap-2">
                  <Input id="interval" type="number" min={1} max={30} value={rule.intervalDays} onChange={(e) => set("intervalDays", Math.min(30, Math.max(1, Number(e.target.value) || 1)))} className="w-24" />
                  <span className="text-sm text-muted-foreground">day(s)</span>
                </div>
              </Field>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              One Reel at {formatHm(rule.time || "00:00")}, starting {rule.startDate ? formatDate(`${rule.startDate}T12:00:00Z`, "UTC") : "—"}. The last one posts on day {(selected.length - 1) * rule.intervalDays + 1}.
            </p>
          </TabsContent>

          <TabsContent value="weekly" className="pt-4">
            <ul className="space-y-2">
              {WEEKDAYS.map(({ day, label }) => {
                const times = rule.weekdayTimes[day] ?? [];
                const on = times.length > 0;
                const setTimes = (t: string[]) => set("weekdayTimes", { ...rule.weekdayTimes, [day]: t });
                return (
                  <li key={day} className="flex flex-wrap items-center gap-3">
                    <label className="flex w-32 items-center gap-2 text-sm">
                      <Checkbox aria-label={label} checked={on} onCheckedChange={(c) => setTimes(c ? [rule.time] : [])} />
                      {label}
                    </label>
                    {times.map((t, i) => (
                      <span key={i} className="flex items-center gap-1">
                        <Input type="time" aria-label={`${label} time ${i + 1}`} value={t} className="w-32" onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} />
                        <Button size="icon" variant="ghost" aria-label={`Remove ${label} time ${i + 1}`} onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                          <X />
                        </Button>
                      </span>
                    ))}
                    {on && times.length < 6 && (
                      <Button size="sm" variant="ghost" onClick={() => setTimes([...times, times[times.length - 1] ?? rule.time])}>
                        <Plus /> Time
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {weeklyEmpty && <p className="mt-2 text-sm text-danger">Choose at least one weekday.</p>}
          </TabsContent>

          <TabsContent value="custom" className="pt-4">
            <p className="mb-3 text-sm text-muted-foreground">Set an exact date and time for each Reel.</p>
            <ul className="max-h-[28rem] space-y-2 overflow-y-auto">
              {selected.map((id, i) => {
                const v = rule.custom[id] ?? { localDate: addDaysToLocalDate(rule.startDate, i), localTime: rule.time };
                const name = titles.get(id) ?? `Reel ${i + 1}`;
                const upd = (patch: Partial<typeof v>) => set("custom", { ...rule.custom, [id]: { ...v, ...patch } });
                return (
                  <li key={id} className="flex flex-wrap items-center gap-2">
                    <span className="w-6 text-right text-xs text-muted-foreground">{i + 1}</span>
                    <span className="min-w-40 flex-1 truncate text-sm">{name}</span>
                    <Input type="date" aria-label={`Date for ${name}`} value={v.localDate} className="w-40" onChange={(e) => upd({ localDate: e.target.value })} />
                    <Input type="time" aria-label={`Time for ${name}`} value={v.localTime} className="w-32" onChange={(e) => upd({ localTime: e.target.value })} />
                  </li>
                );
              })}
            </ul>
          </TabsContent>
        </Tabs>

        <div className="flex justify-between">
          <Button variant="ghost" onClick={onBack}>
            <ChevronLeft /> Back
          </Button>
          <Button variant="primary" disabled={busy || weeklyEmpty || !selected.length} onClick={onPreview}>
            {busy ? <Spinner /> : <CalendarClock />} Preview schedule
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------------------- step 3 */

function ReviewStep({
  slots,
  stale,
  busy,
  saving,
  onSlots,
  onRecheck,
  onBack,
  onSave,
}: {
  slots: PreviewSlot[];
  stale: boolean;
  busy: boolean;
  saving: "draft" | "activate" | null;
  onSlots: (s: PreviewSlot[], timesChanged: boolean) => void;
  onRecheck: () => void;
  onBack: () => void;
  onSave: (activate: boolean) => void;
}) {
  const [swapFrom, setSwapFrom] = React.useState<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const problems = blockingProblems(slots);
  const tz = slots[0]?.timezone ?? "UTC";
  const notices = slots.filter((s) => s.warnings.some((w) => w.startsWith("DST_"))).length;

  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = slots.findIndex((s) => s.videoId === e.active.id);
    const to = slots.findIndex((s) => s.videoId === e.over!.id);
    onSlots(reorderKeepingTimes(slots, from, to), false);
  }

  function clickSwap(i: number) {
    if (swapFrom === null) return setSwapFrom(i);
    if (swapFrom !== i) onSlots(swapVideos(slots, swapFrom, i), false);
    setSwapFrom(null);
  }

  const edit = (i: number, patch: Partial<PreviewSlot>) => onSlots(slots.map((s, j) => (j === i ? { ...s, ...patch, warnings: s.warnings.filter((w) => w === "UNAVAILABLE") } : s)), true);
  const disabled = !!saving || busy || stale || problems.length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Review the plan</CardTitle>
        <CardDescription>
          {slots.length} Reel{slots.length === 1 ? "" : "s"} · {slots[0] ? formatDate(slots[0].scheduledAtUtc, tz) : ""}
          {slots.length > 1 ? ` → ${formatDate(slots[slots.length - 1]!.scheduledAtUtc, tz)}` : ""} · {tz}. Drag rows (or use Swap) to change which Reel posts when; edit a date or time directly.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {swapFrom !== null && (
          <p className="rounded-md bg-accent-soft px-3 py-2 text-sm" role="status">
            Pick another row to swap with “{slots[swapFrom]?.videoTitle}”.{" "}
            <button className="underline" onClick={() => setSwapFrom(null)}>
              Cancel
            </button>
          </p>
        )}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={slots.map((s) => s.videoId)} strategy={verticalListSortingStrategy}>
            <ol className="divide-y rounded-md border" aria-label="Schedule preview">
              {slots.map((s, i) => (
                <SlotRow key={s.videoId} slot={s} index={i} swapping={swapFrom === i} onSwap={() => clickSwap(i)} onEdit={(p) => edit(i, p)} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>

        {notices > 0 && <p className="text-sm text-muted-foreground">{notices} time{notices === 1 ? " was" : "s were"} adjusted for a clock change. Hover the note on the row for details.</p>}
        {stale && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-st-paused/40 bg-st-paused/10 px-3 py-2 text-sm" role="status">
            You changed some times. Check them before saving.
            <Button size="sm" onClick={onRecheck} disabled={busy}>
              {busy && <Spinner />} Check times
            </Button>
          </div>
        )}
        {!stale && problems.length > 0 && (
          <div className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm" role="alert">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert className="size-4" /> Fix these before saving:
            </p>
            <ul className="ml-6 list-disc">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={onBack}>
            <ChevronLeft /> Change rule
          </Button>
          <div className="flex gap-2">
            <Button disabled={disabled} onClick={() => onSave(false)}>
              {saving === "draft" && <Spinner />} Save as draft
            </Button>
            <Button variant="primary" disabled={disabled} onClick={() => onSave(true)}>
              {saving === "activate" && <Spinner />} Save &amp; activate
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function SlotRow({ slot, index, swapping, onSwap, onEdit }: { slot: PreviewSlot; index: number; swapping: boolean; onSwap: () => void; onEdit: (p: Partial<PreviewSlot>) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: slot.videoId });
  const bad = slot.warnings.some((w) => w === "IN_PAST" || w === "CONFLICT" || w === "UNAVAILABLE");
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex flex-wrap items-center gap-3 bg-surface px-3 py-2", isDragging && "relative z-10 shadow-lg", swapping && "ring-2 ring-accent", bad && "bg-danger/5")}
      data-testid="slot-row"
    >
      <button className="cursor-grab touch-none text-muted-foreground" aria-label={`Drag ${slot.videoTitle}`} {...attributes} {...listeners}>
        <GripVertical className="size-4" />
      </button>
      <span className="w-6 text-right text-xs text-muted-foreground">{index + 1}</span>
      <VideoThumb src={slot.thumbnailUrl} className="h-10 w-6 shrink-0" />
      <span className="min-w-36 flex-1 truncate text-sm font-medium">{slot.videoTitle}</span>
      <Input type="date" aria-label={`Date for ${slot.videoTitle}`} value={slot.localDate} className="w-40" onChange={(e) => onEdit({ localDate: e.target.value })} />
      <Input type="time" aria-label={`Time for ${slot.videoTitle}`} value={slot.localTime} className="w-32" onChange={(e) => onEdit({ localTime: e.target.value })} />
      <div className="flex min-w-24 flex-wrap gap-1">
        {slot.warnings.map((w) => (
          <Badge key={w} title={w === "UNAVAILABLE" ? slot.problem : WARNING_TEXT[w]} className={cn(w.startsWith("DST_") ? "bg-st-paused/15 text-st-paused" : "bg-danger/15 text-danger")}>
            {w === "IN_PAST" ? "In the past" : w === "CONFLICT" ? "Clash" : w === "UNAVAILABLE" ? "Unavailable" : "Clock change"}
          </Badge>
        ))}
      </div>
      <Button size="sm" variant="ghost" onClick={onSwap} aria-pressed={swapping}>
        Swap
      </Button>
    </li>
  );
}
