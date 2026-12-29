// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminShareCounts from "@/components/admin/AdminShareCounts";
import { ApiError } from "@/lib/api/client";
import { SHARE_METHODS, type AdminShareCounts as Report, type ShareMethod } from "@/lib/api/types";
import { AuthContext, type AuthContextValue } from "@/lib/auth/AuthContext";

const adminGetShareCounts = vi.fn();
vi.mock("@/lib/api/admin", () => ({ adminGetShareCounts: (...args: unknown[]) => adminGetShareCounts(...args) }));

const auth = { status: "signed-in", isAdmin: true, getAccessToken: async () => "token" } as unknown as AuthContextValue;

function renderPage() {
  return render(
    <AuthContext.Provider value={auth}>
      <AdminShareCounts />
    </AuthContext.Provider>,
  );
}

const methods = (counts: Partial<Record<ShareMethod, [number, number]>> = {}) =>
  SHARE_METHODS.map((method) => ({ method, last30Days: counts[method]?.[0] ?? 0, allTime: counts[method]?.[1] ?? 0 }));

function report(overrides: Partial<Report> = {}): Report {
  return {
    available: true,
    recentFrom: "2026-11-30",
    countedSince: "2026-11-02",
    totals: { last30Days: 7, allTime: 12, byMethod: methods({ copy_link: [5, 9], instagram_story: [0, 1], app_share: [2, 2] }) },
    eventCount: 2,
    events: [
      {
        eventId: "6f0c1f9e-6c43-4a4f-9d0b-8b1f3e7a2c11",
        title: "Neon Static",
        slug: "neon-static",
        status: "published",
        startsAt: "2027-03-06T09:00:00.000Z",
        timeZone: "Australia/Melbourne",
        last30Days: 5,
        allTime: 10,
        byMethod: methods({ copy_link: [5, 9], instagram_story: [0, 1] }),
      },
      {
        eventId: "0b3a5f0e-1111-4c2d-9e8f-123456789abc",
        title: "Quiet night",
        slug: "quiet-night",
        status: "draft",
        startsAt: "2027-01-10T09:00:00.000Z",
        timeZone: "Australia/Perth",
        last30Days: 2,
        allTime: 2,
        byMethod: methods({ app_share: [2, 2] }),
      },
    ],
    ...overrides,
  };
}

beforeEach(() => adminGetShareCounts.mockReset());
afterEach(cleanup);

describe("AdminShareCounts", () => {
  it("shows the totals, each method, and each event's methods, most shared first", async () => {
    adminGetShareCounts.mockResolvedValue(report());
    renderPage();
    const figures = await screen.findByLabelText("Shares");
    expect(within(figures).getByText("Shares in the last 30 days")).toBeInTheDocument();
    expect(within(figures).getByText("7")).toBeInTheDocument();
    expect(within(figures).getByText("12")).toBeInTheDocument();
    expect(within(figures).getByText("Since 30 Nov 2026")).toBeInTheDocument();
    expect(within(figures).getByText("Counted since 2 Nov 2026")).toBeInTheDocument();

    // Every method, every event together.
    const byMethod = screen.getByRole("table", { name: "By method" });
    expect(within(byMethod).getAllByRole("row")).toHaveLength(SHARE_METHODS.length + 1);
    expect(within(byMethod).getByRole("row", { name: "Link copied 5 9" })).toBeInTheDocument();
    expect(within(byMethod).getByRole("row", { name: "App share sheet 2 2" })).toBeInTheDocument();

    // Each event: its title links to its analytics; only the methods it was shared by.
    const events = screen.getAllByRole("listitem");
    expect(events.map((e) => within(e).getByRole("heading").textContent)).toEqual(["Neon Static", "Quiet night"]);
    expect(within(events[0]).getByRole("link", { name: "Neon Static" })).toHaveAttribute(
      "href",
      "/admin/events/6f0c1f9e-6c43-4a4f-9d0b-8b1f3e7a2c11/analytics",
    );
    expect(within(events[0]).getByText("5 in the last 30 days · 10 all time")).toBeInTheDocument();
    expect(within(events[0]).getAllByRole("row").map((r) => r.textContent)).toEqual([
      "MethodLast 30 daysAll time",
      "Link copied59",
      "Story card shared01",
    ]);
    // Not published: said; published isn't.
    expect(within(events[1]).getByText("Draft")).toBeInTheDocument();
    expect(within(events[0]).queryByText("Published")).toBeNull();
    // Nothing says there are more than shown.
    expect(screen.queryByText(/most shared of/)).toBeNull();
  });

  it("says when only the most shared are listed", async () => {
    adminGetShareCounts.mockResolvedValue(report({ eventCount: 140 }));
    renderPage();
    expect(await screen.findByText("The 2 most shared of 140 events shared.")).toBeInTheDocument();
  });

  it("says nothing is shared yet, and before the database update that it isn't counting", async () => {
    adminGetShareCounts.mockResolvedValue(report({ countedSince: null, eventCount: 0, events: [], totals: { last30Days: 0, allTime: 0, byMethod: methods() } }));
    const { unmount } = renderPage();
    expect(await screen.findByText("No shares yet")).toBeInTheDocument();
    expect(screen.getByText("None yet")).toBeInTheDocument();
    unmount();

    adminGetShareCounts.mockResolvedValue(report({ available: false, countedSince: null, eventCount: 0, events: [] }));
    renderPage();
    expect(await screen.findByText("Not counting yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("says when it couldn't load, and tries again", async () => {
    adminGetShareCounts.mockRejectedValueOnce(new ApiError(500, "Something went wrong.")).mockResolvedValue(report());
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: "By method" })).toBeInTheDocument();
  });
});
