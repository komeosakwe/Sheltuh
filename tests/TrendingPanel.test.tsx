// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminTrendingList from "@/components/admin/AdminTrendingList";
import TrendingPanel, { describeCurationChange } from "@/components/admin/TrendingPanel";
import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { AdminOwnerProvider } from "@/components/admin/AdminSessionExpired";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { fakeUrl } from "./test-utils/fakeUrl";
import type { EventCuration, TrendingEvent } from "@/lib/api/trending";
import type { AdminEventRecord } from "@/lib/api/types";

const getEventCuration = vi.fn();
const setEventCuration = vi.fn();
const getTrendingEvents = vi.fn();
vi.mock("@/lib/api/trending", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/trending")>()),
  getEventCuration: (...args: unknown[]) => getEventCuration(...args),
  setEventCuration: (...args: unknown[]) => setEventCuration(...args),
  getTrendingEvents: (...args: unknown[]) => getTrendingEvents(...args),
}));

vi.mock("next/navigation", async () => (await import("./test-utils/fakeUrl")).fakeNavigation);
const adminListEvents = vi.fn();
vi.mock("@/lib/api/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/admin")>()),
  adminListEvents: (...args: unknown[]) => adminListEvents(...args),
}));

const CURATION: EventCuration = {
  eventId: "evt-1",
  boost: 1,
  excluded: false,
  updatedAt: null,
  log: [],
};

const getToken = vi.fn().mockResolvedValue("t");

beforeEach(() => {
  getEventCuration.mockReset();
  setEventCuration.mockReset();
  getTrendingEvents.mockReset();
  adminListEvents.mockReset();
  adminListEvents.mockResolvedValue({ items: [] });
  fakeUrl.set("");
  fakeUrl.replace.mockReset();
});
afterEach(cleanup);

describe("TrendingPanel", () => {
  it("shows the current boost and lets an admin change it with a reason", async () => {
    getEventCuration.mockResolvedValue(CURATION);
    setEventCuration.mockResolvedValue({
      ...CURATION,
      boost: 1.5,
      updatedAt: "2026-10-24T01:00:00.000Z",
      log: [
        { by: "u1", at: "2026-10-24T01:00:00.000Z", reason: "Local favourite", changes: { boost: { old: 1, new: 1.5 } } },
      ],
    });
    render(<TrendingPanel eventId="evt-1" getToken={getToken} />);
    const panel = screen.getByRole("region", { name: "Trending" });
    expect(await within(panel).findByText(/^Now:/)).toHaveTextContent("Now: Normal (×1)");
    expect(within(panel).getByText("No changes yet.")).toBeInTheDocument();

    fireEvent.change(within(panel).getByRole("combobox", { name: "Boost" }), { target: { value: "1.5" } });
    const save = within(panel).getByRole("button", { name: "Save Trending settings" });
    await act(async () => {
      fireEvent.click(save);
    });
    // A reason is required first.
    expect(setEventCuration).not.toHaveBeenCalled();
    const reason = within(panel).getByRole("textbox", { name: /Reason \(admins only\)/ });
    expect(reason).toHaveFocus();
    expect(reason).toHaveAccessibleDescription(/Enter a reason\./);

    fireEvent.change(reason, { target: { value: "Local favourite" } });
    save.focus();
    await act(async () => {
      fireEvent.click(save);
    });
    expect(setEventCuration).toHaveBeenCalledWith(
      "evt-1",
      { boost: 1.5, excluded: false, reason: "Local favourite" },
      getToken,
    );
    expect(within(panel).getByRole("status")).toHaveTextContent("Saved: More (×1.5), allowed in Trending.");
    expect(within(panel).getByText(/Boost ×1 → ×1.5/)).toBeInTheDocument();
    expect(within(panel).getByText("Local favourite")).toBeInTheDocument();
    // The form stays put, so focus isn't lost to the page.
    expect(save).toHaveFocus();
  });

  it("says when nothing has changed, and ties an API field error to its field", async () => {
    getEventCuration.mockResolvedValue(CURATION);
    setEventCuration.mockRejectedValue(
      new ApiError(400, "Invalid", { reason: "Reasons can't contain control characters." }),
    );
    render(<TrendingPanel eventId="evt-1" getToken={getToken} />);
    const panel = screen.getByRole("region", { name: "Trending" });
    await within(panel).findByText(/^Now:/);
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Save Trending settings" }));
    });
    expect(within(panel).getByRole("alert")).toHaveTextContent("Nothing has changed");

    fireEvent.click(within(panel).getByRole("checkbox", { name: "Keep out of Trending" }));
    fireEvent.change(within(panel).getByRole("textbox", { name: /Reason/ }), { target: { value: "Spam" } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Save Trending settings" }));
    });
    const reason = within(panel).getByRole("textbox", { name: /Reason/ });
    expect(reason).toHaveFocus();
    expect(reason).toHaveAccessibleDescription(/control characters/);
  });

  it("a failed load is shown in plain words with Try again", async () => {
    getEventCuration.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValue(CURATION);
    render(<TrendingPanel eventId="evt-1" getToken={getToken} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load this event’s Trending settings.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^Now:/)).toHaveTextContent("Now: Normal (×1)");
  });

  it("an expired session while loading offers the sign-in form right there, then loads", async () => {
    getEventCuration.mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValue(CURATION);
    const auth = fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true });
    render(
      <FakeAuthProvider value={auth}>
        <AdminOwnerProvider>
          <TrendingPanel eventId="evt-1" getToken={getToken} />
        </AdminOwnerProvider>
      </FakeAuthProvider>,
    );
    const panel = screen.getByRole("region", { name: "Trending" });
    expect(await within(panel).findByText(/Your session has expired\. Sign in again below, then try again\./)).toBeInTheDocument();
    expect(within(panel).getByLabelText("Email")).toHaveValue("admin@sheltuh.example");
    fireEvent.change(within(panel).getByLabelText("Password"), { target: { value: "pw" } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Sign in" }));
    });
    expect(auth.signIn).toHaveBeenCalled();
    expect(await within(panel).findByText(/^Now:/)).toHaveTextContent("Now: Normal (×1)");
    expect(getEventCuration).toHaveBeenCalledTimes(2);
  });

  it("describes log entries in words", () => {
    expect(
      describeCurationChange({ by: "u", at: "", changes: { excluded: { old: false, new: true }, boost: { old: 2, new: 1 } } }),
    ).toBe("Boost ×2 → ×1; Hidden from Trending");
  });
});

describe("AdminTrendingList", () => {
  const item = (eventId: string, title: string, extra: Partial<TrendingEvent> = {}): TrendingEvent => ({
    event: {
      organiserId: "o",
      eventId,
      slug: eventId,
      title,
      description: "",
      category: "live-music",
      venueName: "V",
      venueAddress: "A",
      suburb: "Fitzroy",
      startsAt: "2099-01-01T09:00:00.000Z",
      endsAt: "2099-01-01T12:00:00.000Z",
      organiserName: "Org",
      ticketTypes: [],
    },
    label: "popular",
    ...extra,
  });
  const published = (eventId: string, title: string, curation: AdminEventRecord["curation"]): AdminEventRecord => ({
    organiserId: "o",
    eventId,
    slug: eventId,
    title,
    description: "",
    category: "live-music",
    venueName: "V",
    venueAddress: "A",
    suburb: "Fitzroy",
    startsAt: "2099-01-01T09:00:00.000Z",
    endsAt: "2099-01-01T12:00:00.000Z",
    organiserName: "Org",
    ticketTypes: [],
    ticketingMode: "sheltuh",
    status: "published",
    moderationLog: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    organiserPlatformManaged: false,
    curation,
  });
  const renderList = () =>
    render(
      <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
        <AdminTrendingList />
      </FakeAuthProvider>,
    );
  const views = () => screen.getByRole("group", { name: "Show Trending" });

  it("starts on Boosted: the curated upcoming events, read from the published list, with counts on the filters", async () => {
    getTrendingEvents.mockResolvedValue({ items: [item("e1", "First"), item("e2", "Second"), item("e3", "Third")] });
    adminListEvents
      .mockResolvedValueOnce({
        items: [published("b1", "Boosted one", { boost: 1.5, excluded: false }), published("p1", "Plain", { boost: 1, excluded: false })],
        nextCursor: "c2",
      })
      .mockResolvedValueOnce({
        items: [published("k1", "Kept one", { boost: 1, excluded: true }), published("l1", "Lowered", { boost: 0.5, excluded: false })],
      });
    renderList();
    const heading = await screen.findByRole("heading", { level: 2, name: "Boosted events 1" });
    expect(heading).toBeInTheDocument();
    expect(adminListEvents).toHaveBeenNthCalledWith(1, { status: "published", upcoming: true, limit: 50, cursor: undefined }, expect.any(Function));
    expect(adminListEvents).toHaveBeenNthCalledWith(2, { status: "published", upcoming: true, limit: 50, cursor: "c2" }, expect.any(Function));
    const list = within(heading.closest("section")!).getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list).toHaveTextContent("Boosted one");
    expect(list).toHaveTextContent("Boosted ×1.5");
    expect(screen.getByRole("link", { name: "Curate Boosted one" })).toHaveAttribute("href", "/admin/events/b1/edit#trending");
    await vi.waitFor(() =>
      expect(within(views()).getAllByRole("button").map((b) => b.textContent)).toEqual(["Boosted · 1", "Kept out · 1", "Ranked now · 3"]),
    );
    expect(within(views()).getByRole("button", { name: "Boosted · 1" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(within(views()).getByRole("button", { name: "Kept out · 1" }));
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/trending?status=kept-out", { scroll: false });
    expect(await screen.findByRole("heading", { level: 2, name: "Kept out of Trending 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Curate Kept one" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Curate Plain" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Curate Lowered" })).toBeNull();
  });

  it("lists what's ranked now in order, each linking to its curation panel", async () => {
    fakeUrl.set("status=ranked");
    getTrendingEvents.mockResolvedValue({
      items: [item("e1", "First", { label: "going", goingCount: 12 }), item("e2", "Second", { label: "just-announced" })],
    });
    renderList();
    const heading = await screen.findByRole("heading", { level: 2, name: "Ranked now 2" });
    const list = within(heading.closest("section")!).getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("1.First");
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("12 going");
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Just announced");
    expect(screen.getByRole("link", { name: "Curate First" })).toHaveAttribute("href", "/admin/events/e1/edit#trending");
  });

  it("explains an empty Trending and empty curated lists, and shows a failure with Try again", async () => {
    getTrendingEvents.mockResolvedValueOnce({ items: [] });
    renderList();
    expect(await screen.findByText("Nothing boosted")).toBeInTheDocument();
    expect(screen.getByText("Search for an event above to boost it or keep it out.")).toBeInTheDocument();
    fireEvent.click(within(views()).getByRole("button", { name: /^Ranked now/ }));
    expect(await screen.findByText("Trending is hidden right now")).toBeInTheDocument();
    expect(screen.getByText("Fewer than 3 events qualify.")).toBeInTheDocument();
    cleanup();
    getTrendingEvents.mockRejectedValueOnce(new ApiError(503, "x")).mockResolvedValue({ items: [item("e1", "First")] });
    renderList();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load Trending. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Curate First" })).toBeInTheDocument();
  });

  it("a count past the pages it reads is marked as more, not given as a full count", async () => {
    getTrendingEvents.mockResolvedValue({ items: [] });
    adminListEvents.mockResolvedValue({ items: [published("b1", "Boosted one", { boost: 2, excluded: false })], nextCursor: "next" });
    renderList();
    // Ten pages of 50 at most; the same boosted event on each page here.
    expect(await screen.findByRole("heading", { level: 2, name: "Boosted events 10+" })).toBeInTheDocument();
    expect(adminListEvents).toHaveBeenCalledTimes(10);
    expect(within(views()).getByRole("button", { name: "Boosted" })).toBeInTheDocument();
  });

  it("searches upcoming published events to curate, and Clear search drops the results", async () => {
    getTrendingEvents.mockResolvedValue({ items: [] });
    renderList();
    await screen.findByText("Nothing boosted");
    adminListEvents.mockResolvedValueOnce({ items: [published("s1", "Neon Static", { boost: 1, excluded: false })] });
    const search = screen.getByRole("search", { name: "Events to curate" });
    fireEvent.change(within(search).getByRole("searchbox", { name: "Search an event to boost or keep out" }), {
      target: { value: "  neon " },
    });
    fireEvent.submit(search);
    expect(await screen.findByRole("heading", { level: 2, name: "Matching “neon” 1" })).toBeInTheDocument();
    expect(adminListEvents).toHaveBeenLastCalledWith({ status: "published", upcoming: true, q: "neon", limit: 20 }, expect.any(Function));
    expect(screen.getByRole("link", { name: "Curate Neon Static" })).toHaveAttribute("href", "/admin/events/s1/edit#trending");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.queryByRole("heading", { name: /^Matching/ })).toBeNull();
  });
});
