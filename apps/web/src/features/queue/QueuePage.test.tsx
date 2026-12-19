import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueuePage } from "./QueuePage";
import { mockApi, post, renderWithProviders } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

function setup(items: ReturnType<typeof post>[], extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /posts": ({ query }: any) => {
      const s = query.get("status");
      const list = items.filter((p) => (s === "PENDING" ? ["DRAFT", "SCHEDULED", "PAUSED", "PROCESSING"].includes(p.status as string) : p.status === s));
      return { items: list, total: list.length, page: 1, pageSize: 500 };
    },
    "GET /posts/:id": ({ path }: any) => ({ ...items.find((p) => path.endsWith(p.id))!, logs: [{ id: "1", eventType: "CREATED", fromStatus: null, toStatus: "SCHEDULED", actor: "user", message: "Scheduled for later.", createdAt: "2026-12-18T10:00:00Z" }] }),
    "POST /posts/:id/pause": {},
    "POST /posts/:id/retry": {},
    "POST /posts/:id/publish-now": {},
    "POST /posts/bulk": ({ body }: any) => ({ results: body.postIds.map((id: string) => ({ id, ok: true })), succeeded: body.postIds.length }),
    ...extra,
  });
}

describe("QueuePage", () => {
  it("lists upcoming posts grouped by day with status", async () => {
    setup([post(1), post(2, { status: "PAUSED" }), post(3, { status: "DRAFT" })]);
    renderWithProviders(<QueuePage />);
    const rows = await screen.findAllByTestId("queue-row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText("Paused")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /21 Dec 2026/ })).toBeInTheDocument();
  });

  it("pauses a post from its menu", async () => {
    const user = userEvent.setup();
    const calls = setup([post(1)]);
    renderWithProviders(<QueuePage />);
    await user.click(await screen.findByRole("button", { name: "Actions for Reel 001" }));
    await user.click(await screen.findByRole("menuitem", { name: /Pause/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/pause"))).toBe(true));
  });

  it("only offers pause for scheduled posts in bulk and sends the right ids", async () => {
    const user = userEvent.setup();
    const calls = setup([post(1), post(2, { status: "PAUSED" })]);
    renderWithProviders(<QueuePage />);
    await screen.findAllByTestId("queue-row");
    await user.click(screen.getByRole("checkbox", { name: "Select all posts" }));
    expect(screen.getByTestId("selected-count")).toHaveTextContent("2 selected");
    await user.click(screen.getByRole("button", { name: /^Pause$/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/posts/bulk")).toBe(true));
    expect(calls.find((c) => c.path === "/posts/bulk")!.body).toEqual({ action: "pause", postIds: [post(1).id] });
  });

  it("requires explicit confirmation before retrying an ambiguous failure", async () => {
    const user = userEvent.setup();
    const calls = setup([post(4, { status: "FAILED", failureKind: "AMBIGUOUS", errorMessage: "Outcome unknown" })]);
    renderWithProviders(<QueuePage />, { route: "/?tab=FAILED" });
    expect(await screen.findByText(/Check Instagram before retrying/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Reel 004" }));
    await user.click(await screen.findByRole("menuitem", { name: /Retry/ }));
    expect(await screen.findByText("Instagram may already have this Reel")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(calls.some((c) => c.path.endsWith("/retry"))).toBe(false);

    await user.click(screen.getByRole("button", { name: "Actions for Reel 004" }));
    await user.click(await screen.findByRole("menuitem", { name: /Retry/ }));
    await user.click(await screen.findByRole("button", { name: /I checked/ }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/retry"))?.body).toEqual({ confirmPossibleDuplicate: true }));
  });

  it("publish now requires typing PUBLISH", async () => {
    const user = userEvent.setup();
    const calls = setup([post(1)]);
    renderWithProviders(<QueuePage />);
    await user.click(await screen.findByRole("button", { name: "Actions for Reel 001" }));
    await user.click(await screen.findByRole("menuitem", { name: /Publish now/ }));
    const confirmBtn = await screen.findByRole("button", { name: "Publish now" });
    expect(confirmBtn).toBeDisabled();
    await user.type(screen.getByLabelText(/to confirm/), "PUBLISH");
    await user.click(confirmBtn);
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/publish-now"))?.body).toEqual({ confirm: "PUBLISH" }));
  });

  it("opens post details with its activity log", async () => {
    const user = userEvent.setup();
    setup([post(1)]);
    renderWithProviders(<QueuePage />);
    await user.click(await screen.findByRole("button", { name: /^Reel 001/ }));
    expect(await screen.findByText("Scheduled for later.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("hello");
  });
});
