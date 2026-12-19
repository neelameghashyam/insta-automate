import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardPage } from "./DashboardPage";
import { defaultSettings, mockApi, post, renderWithProviders } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

function summary(extra: Record<string, unknown> = {}) {
  return {
    counts: { totalVideos: 100, unscheduled: 40, draft: 2, scheduled: 50, paused: 1, processing: 0, published: 5, failed: 2 },
    nextPost: post(1),
    recentActivity: [{ id: "9", postId: post(1).id, videoTitle: "Reel 001", eventType: "CREATED", message: "Scheduled for later.", createdAt: "2026-12-18T10:00:00Z" }],
    publishingEnabled: true,
    instagram: { status: "CONNECTED", username: "me" },
    storage: { usedBytes: 1e9, limitBytes: 10e9, warnRatio: 0.8, level: "ok" },
    scheduler: { lastTickAt: null, lastDbRunAt: null, lastOutcome: null, lastError: null, stalled: false, nextWakeAt: null },
    ...extra,
  };
}

function setup(s = summary(), extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /dashboard": s,
    "GET /videos/storage": s.storage,
    "GET /settings": defaultSettings,
    "POST /settings/publishing": ({ body }: any) => ({ ...defaultSettings, publishingEnabled: body.enabled }),
    ...extra,
  });
}

describe("DashboardPage", () => {
  it("shows counts, next Reel, progress, activity and a failure banner", async () => {
    setup();
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByTestId("next-post")).toHaveTextContent("Reel 001");
    expect(screen.getByText("5 of 100 published")).toBeInTheDocument();
    expect(screen.getByText("40 not scheduled")).toBeInTheDocument();
    expect(screen.getByText("2 drafts · 1 paused")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("2 Reels failed to publish.");
    expect(screen.getByRole("list", { name: "Recent activity" })).toHaveTextContent("Scheduled for later.");
  });

  it("asks to connect Instagram when not connected", async () => {
    setup(summary({ instagram: { status: "NOT_CONNECTED", username: null }, publishingEnabled: false, counts: { ...summary().counts, failed: 0 } }));
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByText(/Connect your Instagram account/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Connect/ })).toHaveAttribute("href", "/settings#instagram");
  });

  it("pauses publishing after confirmation", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<DashboardPage />);
    await user.click(await screen.findByRole("button", { name: /Pause publishing/ }));
    await user.click(await screen.findByRole("button", { name: "Pause publishing" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/settings/publishing")?.body).toEqual({ enabled: false }));
  });

  it("warns when the scheduler is stalled", async () => {
    setup(summary({ scheduler: { ...summary().scheduler, stalled: true }, counts: { ...summary().counts, failed: 0 } }));
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("scheduler hasn't run recently");
  });
});
