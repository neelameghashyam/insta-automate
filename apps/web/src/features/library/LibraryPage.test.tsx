import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LibraryPage } from "./LibraryPage";
import { defaultSettings, mockApi, renderWithProviders, video } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

const videos = [video(1), video(2), video(3, { postStatus: "PUBLISHED", postId: "p3", scheduledAtUtc: "2026-12-10T14:30:00Z" }), video(4)];

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /videos": { items: videos, total: videos.length, page: 1, pageSize: 200 },
    "GET /videos/storage": { usedBytes: 9 * 1024 ** 3, limitBytes: 10 * 1024 ** 3, warnRatio: 0.8, level: "warning" },
    "GET /settings": defaultSettings,
    ...extra,
  });
}

describe("LibraryPage", () => {
  it("lists videos with status and metadata", async () => {
    setup();
    renderWithProviders(<LibraryPage />);
    const cards = await screen.findAllByTestId("video-card");
    expect(cards).toHaveLength(4);
    expect(within(cards[2]!).getByText("Published")).toBeInTheDocument();
    expect(cards.filter((c) => within(c).queryByText("Unscheduled"))).toHaveLength(3);
    expect(screen.getByText(/Approaching your free-tier allowance/)).toBeInTheDocument();
  });

  it("supports bulk selection, select-all and clearing", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<LibraryPage />);
    await screen.findAllByTestId("video-card");
    await user.click(screen.getByRole("checkbox", { name: "Select Reel 001" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Reel 002" }));
    expect(screen.getByTestId("selected-count")).toHaveTextContent("2 selected");
    await user.click(screen.getByRole("checkbox", { name: "Select all videos" }));
    expect(screen.getByTestId("selected-count")).toHaveTextContent("4 selected");
    // Only unscheduled videos can be scheduled.
    expect(screen.getByRole("button", { name: /Schedule 3/ })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByTestId("selected-count")).not.toBeInTheDocument();
  });

  it("sends selected videos to the schedule page", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<LibraryPage />, { path: "/library", route: "/library" });
    await screen.findAllByTestId("video-card");
    await user.click(screen.getByRole("checkbox", { name: "Select Reel 002" }));
    await user.click(screen.getByRole("button", { name: /Schedule 1/ }));
    expect(screen.getByTestId("navigated")).toBeInTheDocument();
  });

  it("confirms before deleting and skips published Reels", async () => {
    const user = userEvent.setup();
    const calls = setup({ "POST /videos/bulk-delete": ({ body }: any) => ({ deleted: body.ids.length, results: body.ids.map((id: string) => ({ id, deleted: true })) }) });
    renderWithProviders(<LibraryPage />);
    await screen.findAllByTestId("video-card");
    await user.click(screen.getByRole("checkbox", { name: "Select all videos" }));
    await user.click(screen.getByRole("button", { name: /^Delete$/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Delete 3 videos\?/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1 published Reel\(s\) will be kept/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/videos/bulk-delete")?.body.ids).toHaveLength(3));
  });

  it("searches by filename (debounced, server-side)", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderWithProviders(<LibraryPage />);
    await screen.findAllByTestId("video-card");
    await user.type(screen.getByRole("textbox", { name: "Search videos" }), "reel_002");
    await waitFor(() => expect(calls.some((c) => c.path === "/videos" && c.method === "GET" && (fetch as any).mock.calls.some((x: any[]) => String(x[0]).includes("q=reel_002")))).toBe(true));
  });

  it("shows an error with retry when loading fails", async () => {
    mockApi({
      "GET /videos": () => new Response(JSON.stringify({ error: { message: "Database unavailable" } }), { status: 500 }),
      "GET /videos/storage": { usedBytes: 0, limitBytes: 1, warnRatio: 0.8, level: "ok" },
      "GET /settings": defaultSettings,
    });
    renderWithProviders(<LibraryPage />);
    expect(await screen.findByText("Database unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("caption import", () => {
  it("imports captions from a spreadsheet and applies only the valid rows", async () => {
    const user = userEvent.setup();
    const calls = setup({
      "POST /videos/bulk-captions": ({ body }: any) => ({ updated: body.items.length, schedulesUpdated: 0, missing: [] }),
    });
    renderWithProviders(<LibraryPage />);
    await screen.findAllByTestId("video-card");
    await user.click(screen.getByRole("button", { name: /Import captions/ }));
    const csv = "filename,caption,hashtags\r\nreel_001.mp4,Sunset 🌅,travel india\r\nnope.mp4,x,\r\nreel_002,Beach,\r\n";
    await user.upload(screen.getByLabelText("Spreadsheet file"), new File([csv], "captions.csv", { type: "text/csv" }));
    expect(await screen.findByTestId("import-summary")).toHaveTextContent("2 ready, 1 with problems (skipped)");
    expect(screen.getByText("No uploaded video with this file name.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Apply 2 captions/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/videos/bulk-captions")).toBe(true));
    expect(calls.find((c) => c.path === "/videos/bulk-captions")!.body).toEqual({
      items: [
        { id: videos[0]!.id, caption: "Sunset 🌅\n\n#travel #india" },
        { id: videos[1]!.id, caption: "Beach" },
      ],
    });
  });
});
