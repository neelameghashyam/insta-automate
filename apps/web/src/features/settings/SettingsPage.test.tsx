import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsPage } from "./SettingsPage";
import { defaultSettings, mockApi, renderWithProviders, video } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

const connected = { status: "CONNECTED", username: "myreels", accountType: "BUSINESS", profilePictureUrl: null, tokenExpiresAt: "2027-02-15T00:00:00Z", lastError: null };

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /settings": defaultSettings,
    "PATCH /settings": ({ body }: any) => ({ ...defaultSettings, ...body }),
    "POST /settings/publishing": ({ body }: any) => ({ ...defaultSettings, publishingEnabled: body.enabled }),
    "GET /settings/health": { lastTickAt: "2026-12-19T10:00:00Z", lastDbRunAt: "2026-12-19T10:00:00Z", lastOutcome: "OK", lastError: null, stalled: false, nextWakeAt: null },
    "GET /instagram/status": connected,
    "POST /instagram/test": { ok: true, message: "Connected as @myreels.", status: connected },
    "POST /instagram/disconnect": { ok: true, status: { ...connected, status: "NOT_CONNECTED", username: null } },
    "POST /settings/test/database": { ok: true, message: "Connected (12 ms, 1 migrations applied)." },
    "POST /settings/test/r2": { ok: false, message: "Public domain answered HTTP 403." },
    "POST /settings/test/video-url": { ok: true, message: "Reachable (video/mp4)." },
    "POST /settings/scheduler/run": { outcome: "OK", claimed: 1, advanced: 0, published: 0, failed: 0, errors: [] },
    "GET /videos": { items: [video(1)], total: 1, page: 1, pageSize: 50 },
    "GET /videos/storage": { usedBytes: 1e9, limitBytes: 10 * 1024 ** 3, warnRatio: 0.8, level: "ok" },
    ...extra,
  });
}

describe("SettingsPage", () => {
  it("shows the connected Instagram account and tests it without exposing tokens", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByText("@myreels")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Test connection/ }));
    expect(await screen.findByText("Connected as @myreels.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/access_token|IGAA/i);
  });

  it("runs integration tests and shows results", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<SettingsPage />);
    const db = await screen.findByTestId("integration-db");
    await user.click(within(db).getByRole("button", { name: "Test" }));
    expect(await within(db).findByText(/Connected \(12 ms/)).toBeInTheDocument();
    const r2 = screen.getByTestId("integration-r2");
    await user.click(within(r2).getByRole("button", { name: "Test" }));
    expect(await within(r2).findByText(/HTTP 403/)).toBeInTheDocument();

    await user.selectOptions(await screen.findByLabelText("Video to check"), video(1).id);
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Reachable (video/mp4).")).toBeInTheDocument();
  });

  it("validates and saves defaults", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SettingsPage />);
    const interval = await screen.findByLabelText("Days between posts");
    await user.clear(interval);
    await user.type(interval, "45");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("At most 30 days.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);

    await user.clear(interval);
    await user.type(interval, "2");
    await user.selectOptions(screen.getByLabelText("Caption"), "template");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Write a template/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Caption template"), "New Reel: {{title}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ defaultIntervalDays: 2, captionMode: "template", captionTemplate: "New Reel: {title}", storageWarnRatio: 0.8, storageLimitBytes: 10 * 1024 ** 3 }));
  });

  it("toggles publishing and runs the scheduler", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SettingsPage />);
    await user.click(await screen.findByRole("switch", { name: "Automatic publishing" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/settings/publishing")?.body).toEqual({ enabled: true }));
    await user.click(screen.getByRole("button", { name: /Run now/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/settings/scheduler/run")).toBe(true));
    expect(screen.getByTestId("scheduler-health")).toHaveTextContent("Healthy");
  });

  it("confirms before disconnecting", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/instagram/disconnect")).toBe(true));
    expect(await screen.findByText("No account connected")).toBeInTheDocument();
  });
});
