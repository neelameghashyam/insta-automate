import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SchedulePage } from "./SchedulePage";
import { defaultSettings, mockApi, renderWithProviders, video } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

const videos = [video(1), video(2), video(3)];

/** Echo preview: consecutive days at the requested time; custom echoes what was sent. */
function previewHandler({ body }: any) {
  const ids: string[] = body.mode === "custom" ? body.slots.map((s: any) => s.videoId) : body.videoIds;
  return {
    slots: ids.map((id, i) => {
      const v = videos.find((x) => x.id === id)!;
      const localDate = body.mode === "custom" ? body.slots[i].localDate : `2026-12-2${i + 1}`;
      const localTime = body.mode === "custom" ? body.slots[i].localTime : body.time ?? "20:00";
      return {
        videoId: id,
        videoTitle: v.title,
        thumbnailUrl: null,
        localDate,
        localTime,
        timezone: body.timezone,
        scheduledAtUtc: `${localDate}T${localTime}:00+05:30`,
        warnings: localDate < "2026-01-01" ? ["IN_PAST"] : [],
      };
    }),
  };
}

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /settings": defaultSettings,
    "GET /videos": { items: videos, total: 3, page: 1, pageSize: 200 },
    "POST /schedule/preview": previewHandler,
    "POST /schedule/commit": ({ body }: any) => ({ created: body.slots.length, postIds: [], status: body.activate ? "SCHEDULED" : "DRAFT" }),
    ...extra,
  });
}

describe("SchedulePage", () => {
  it("generates a daily schedule from the picked Reels and activates it", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SchedulePage />, { path: "/schedule", route: "/schedule" });

    await user.click(await screen.findByRole("checkbox", { name: "Select all Reels" }));
    expect(screen.getByTestId("pick-count")).toHaveTextContent("3 selected");
    await user.click(screen.getByRole("button", { name: /Next/ }));

    const time = await screen.findByLabelText("Posting time");
    expect(time).toHaveValue("20:00");
    await user.clear(time);
    await user.type(time, "09:30");
    await user.click(screen.getByRole("button", { name: /Preview schedule/ }));

    const rows = await screen.findAllByTestId("slot-row");
    expect(rows).toHaveLength(3);
    const preview = calls.find((c) => c.path === "/schedule/preview")!;
    expect(preview.body).toMatchObject({ mode: "daily", time: "09:30", timezone: "Asia/Kolkata", intervalDays: 1, videoIds: videos.map((v) => v.id) });

    await user.click(screen.getByRole("button", { name: /Save & activate/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/schedule/commit")).toBe(true));
    const commit = calls.find((c) => c.path === "/schedule/commit")!;
    expect(commit.body.activate).toBe(true);
    expect(commit.body.slots).toHaveLength(3);
    expect(await screen.findByTestId("navigated")).toBeInTheDocument();
  });

  it("starts at the rule step with Reels chosen in the library and supports weekly rules", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SchedulePage />, { path: "/schedule", route: "/schedule", state: { videoIds: [videos[1]!.id] } });

    await user.click(await screen.findByRole("tab", { name: "Weekly" }));
    expect(screen.getByRole("checkbox", { name: "Monday" })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Wednesday" }));
    await user.click(screen.getByRole("checkbox", { name: "Friday" }));
    await user.click(screen.getByRole("button", { name: /Preview schedule/ }));
    await screen.findAllByTestId("slot-row");
    const body = calls.find((c) => c.path === "/schedule/preview")!.body;
    expect(body.mode).toBe("weekly");
    expect(body.videoIds).toEqual([videos[1]!.id]);
    expect(body.weekdayTimes).toEqual({ "1": ["20:00"] });
  });

  it("lets custom times be edited, rechecks them, and blocks saving times in the past", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SchedulePage />, { path: "/schedule", route: "/schedule", state: { videoIds: [videos[0]!.id, videos[1]!.id] } });

    await user.click(await screen.findByRole("button", { name: /Preview schedule/ }));
    await screen.findAllByTestId("slot-row");

    const date = screen.getByLabelText("Date for Reel 001");
    await user.clear(date);
    await user.type(date, "2025-05-05");
    expect(screen.getByRole("button", { name: /Save as draft/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Check times" }));

    await screen.findByText(/Fix these before saving/);
    const recheck = calls.filter((c) => c.path === "/schedule/preview").at(-1)!;
    expect(recheck.body.mode).toBe("custom");
    expect(recheck.body.slots[0]).toEqual({ videoId: videos[0]!.id, localDate: "2025-05-05", localTime: "20:00" });
    expect(screen.getByText("1 time is in the past.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save as draft/ })).toBeDisabled();
  });

  it("swaps which Reel posts in a slot while keeping the times", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SchedulePage />, { path: "/schedule", route: "/schedule", state: { videoIds: videos.map((v) => v.id) } });
    await user.click(await screen.findByRole("button", { name: /Preview schedule/ }));
    let rows = await screen.findAllByTestId("slot-row");

    await user.click(within(rows[0]!).getByRole("button", { name: "Swap" }));
    await user.click(within(rows[2]!).getByRole("button", { name: "Swap" }));
    rows = screen.getAllByTestId("slot-row");
    expect(rows[0]).toHaveTextContent("Reel 003");
    expect(rows[2]).toHaveTextContent("Reel 001");
    expect(within(rows[0]!).getByLabelText("Date for Reel 003")).toHaveValue("2026-12-21");

    await user.click(screen.getByRole("button", { name: /Save as draft/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/schedule/commit")).toBe(true));
    const commit = calls.find((c) => c.path === "/schedule/commit")!.body;
    expect(commit.activate).toBe(false);
    expect(commit.slots[0]).toMatchObject({ videoId: videos[2]!.id, scheduledAtUtc: "2026-12-21T20:00:00+05:30" });
  });
});
