import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HistoryPage } from "./HistoryPage";
import { mockApi, post, renderWithProviders } from "@/test/render";

afterEach(() => vi.unstubAllGlobals());

describe("HistoryPage", () => {
  it("shows published Reels with permalinks and filters by status and date", async () => {
    const user = userEvent.setup();
    const published = post(1, { status: "PUBLISHED", publishedAt: "2026-12-21T14:31:00Z", instagramPermalink: "https://www.instagram.com/reel/abc/" });
    const failed = post(2, { status: "FAILED", failureKind: "PERMANENT", errorMessage: "Video too long" });
    const calls = mockApi({
      "GET /posts": ({ query }: any) => {
        const list = [published, failed].filter((p) => query.get("status") === "ALL" || p.status === query.get("status"));
        return { items: list, total: list.length, page: 1, pageSize: 50 };
      },
    });
    renderWithProviders(<HistoryPage />);
    const rows = await screen.findAllByTestId("history-row");
    expect(rows).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Open/ })).toHaveAttribute("href", "https://www.instagram.com/reel/abc/");

    await user.selectOptions(screen.getByLabelText("Show"), "FAILED");
    expect(await screen.findByText("Video too long")).toBeInTheDocument();

    await user.type(screen.getByLabelText("From"), "2026-12-01");
    await waitFor(() => expect(calls.some((c) => c.path === "/posts" && c.method === "GET")).toBe(true));
    const last = (globalThis.fetch as any).mock.calls.at(-1)[0] as URL;
    expect(new URL(String(last)).searchParams.get("from")).toMatch(/^2026-1[12]-\d\dT/);
    expect(new URL(String(last)).searchParams.get("order")).toBe("desc");
  });
});
