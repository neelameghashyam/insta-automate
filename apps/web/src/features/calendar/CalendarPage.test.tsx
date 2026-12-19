import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CalendarPage } from "./CalendarPage";
import { defaultSettings, mockApi, post, renderWithProviders } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

const posts = [
  post(1), // 2026-12-21 20:00 IST
  post(2, { status: "PUBLISHED", publishedAt: "2026-12-22T14:31:00Z" }),
  post(3, { status: "FAILED", failureKind: "PERMANENT" }),
  post(4, { status: "CANCELLED" }),
  post(5, { scheduledAtUtc: "2026-12-21T03:30:00.000Z" }), // 09:00 IST same day
];

function setup() {
  return mockApi({
    "GET /settings": defaultSettings,
    "GET /posts": { items: posts, total: posts.length, page: 1, pageSize: 500 },
    "GET /posts/:id": ({ path }: any) => ({ ...posts.find((p) => path.endsWith(p.id))!, logs: [] }),
  });
}

describe("CalendarPage", () => {
  it("renders a month with posts on their local day, coloured by status, hiding unscheduled", async () => {
    const calls = setup();
    renderWithProviders(<CalendarPage />, { route: "/?view=month&date=2026-12-10" });
    expect(await screen.findByTestId("calendar-title")).toHaveTextContent("December 2026");
    const day21 = await screen.findByTestId("day-2026-12-21");
    const chips = await within(day21).findAllByTestId("calendar-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["09:00Reel 005", "20:00Reel 001"]);
    expect(within(screen.getByTestId("day-2026-12-22")).getByRole("button", { name: /Reel 002.*Published/ })).toBeInTheDocument();
    expect(within(screen.getByTestId("day-2026-12-23")).getByRole("button", { name: /Reel 003.*Failed/ })).toBeInTheDocument();
    expect(screen.queryByText("Reel 004")).not.toBeInTheDocument();
    // Month grid Mon 30 Nov → Sun 3 Jan, queried in IST.
    const q = new URL(String((globalThis.fetch as any).mock.calls.find((c: any) => String(c[0]).includes("/api/posts"))[0]));
    expect(q.searchParams.get("from")).toBe("2026-11-29T18:30:00.000Z");
    expect(q.searchParams.get("to")).toBe("2027-01-03T18:30:00.000Z");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("switches to week and day views and navigates", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<CalendarPage />, { route: "/?view=month&date=2026-12-21" });
    await user.click(await screen.findByRole("tab", { name: "Week" }));
    expect(screen.getByTestId("calendar-title")).toHaveTextContent("Mon, 21 Dec 2026 – Sun, 27 Dec 2026");
    expect(screen.getAllByTestId(/^day-/)).toHaveLength(7);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByTestId("calendar-title")).toHaveTextContent("Mon, 14 Dec 2026");

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Open 2026-12-21" }));
    expect(screen.getByTestId("calendar-title")).toHaveTextContent("Mon, 21 Dec 2026");
    expect(await screen.findAllByTestId("calendar-chip")).toHaveLength(2);
    expect(screen.getByRole("list", { name: "Hours" })).toBeInTheDocument();
  });

  it("opens details when a post is clicked", async () => {
    const user = userEvent.setup();
    setup();
    renderWithProviders(<CalendarPage />, { route: "/?view=week&date=2026-12-21" });
    await user.click(await screen.findByRole("button", { name: /Reel 003/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Not published");
  });
});
