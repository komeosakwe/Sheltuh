// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnalyticsOverview from "@/components/analytics/AnalyticsOverview";
import { ApiError } from "@/lib/api/client";
import type { OrganiserRecord } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { days, overview, totals } from "./test-utils/analyticsFixtures";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

let search = "";
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/analytics",
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));

let organiserState: { loading: boolean; organiser: Partial<OrganiserRecord> | null; error: string | null } = {
  loading: false,
  organiser: { organiserId: "org-1", status: "approved" },
  error: null,
};
vi.mock("@/lib/auth/useOrganiser", () => ({ useOrganiser: () => ({ ...organiserState, refetch: vi.fn() }) }));

const api = {
  getAnalyticsOverview: vi.fn(),
  downloadAnalyticsOverviewCsv: vi.fn(),
};
vi.mock("@/lib/api/analytics", () => ({
  getAnalyticsOverview: (...a: unknown[]) => api.getAnalyticsOverview(...a),
  downloadAnalyticsOverviewCsv: (...a: unknown[]) => api.downloadAnalyticsOverviewCsv(...a),
}));

beforeEach(() => {
  search = "";
  replace.mockReset();
  organiserState = { loading: false, organiser: { organiserId: "org-1", status: "approved" }, error: null };
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(cleanup);

function renderOverview(auth: AuthContextValue = fakeAuthValue()) {
  return render(
    <FakeAuthProvider value={auth}>
      <Suspense fallback={null}>
        <AnalyticsOverview />
      </Suspense>
    </FakeAuthProvider>,
  );
}

/** Opens the top bar's ••• (the date range, compare and export). */
function openMore() {
  const more = screen.getByRole("button", { name: "Date range and export" });
  if (more.getAttribute("aria-expanded") !== "true") fireEvent.click(more);
}

/** A metric grid as label → [value, change?]: the summary's (the first on the page), or the one in `within`. */
function statValues(root: ParentNode = document) {
  const grid = root.querySelector("dl[data-metric-grid]");
  if (!grid) throw new Error("no stats");
  return Object.fromEntries(
    Array.from(grid.children).map((item) => {
      const [dt, ...dds] = Array.from(item.children);
      return [dt.textContent, dds.map((dd) => dd.textContent)];
    }),
  );
}

/** By event's rows that open (narrow) and its table (wide): both are in the page, CSS shows one. */
const eventList = () => screen.getByRole("list", { name: "Views and sales by event" });
const eventTable = () => screen.getByRole("table", { name: "Views and sales by event" });
const eventRow = (name: RegExp) => within(eventList()).getByRole("button", { name });

const NOTHING = { views: 0, orders: 0, ticketsSold: 0, grossCents: 0, feesCents: 0, netCents: 0, conversionRate: null };
type Row = ReturnType<typeof overview>["events"][number];
function listed(eventId: string, title: string, overrides: Partial<Row> = {}): Row {
  return { eventId, title, slug: eventId, status: "draft", startsAt: "2026-12-24T09:00:00.000Z", totals: totals(NOTHING), ...overrides };
}
/** The owner's own page: one view and no orders on one draft, and nothing at all on the others. */
function quietOverview() {
  const oneView = totals({ ...NOTHING, views: 1, conversionRate: 0 });
  return overview({
    totals: oneView,
    events: [
      listed("evt-1", "sdxca", { totals: oneView }),
      listed("evt-2", "Test-1", { startsAt: "2026-12-02T09:00:00.000Z" }),
      listed("evt-3", "rdr", { startsAt: "2026-09-30T09:00:00.000Z", status: "published" }),
    ],
  });
}

describe("AnalyticsOverview — states", () => {
  it("demo: says accounts aren't configured, and calls nothing", () => {
    renderOverview(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Accounts aren’t configured in this environment yet.");
    expect(screen.getByRole("heading", { level: 1, name: "Analytics" })).toBeInTheDocument();
    expect(api.getAnalyticsOverview).not.toHaveBeenCalled();
  });

  it("auth or organiser loading: Loading…", () => {
    organiserState = { loading: true, organiser: null, error: null };
    renderOverview();
    expect(screen.getByRole("progressbar", { name: "Loading your account" })).toBeInTheDocument();
    // The gate is the page's whole content, so it carries the page's h1.
    expect(screen.getByRole("heading", { level: 1, name: "Analytics" })).toBeInTheDocument();
    expect(api.getAnalyticsOverview).not.toHaveBeenCalled();
  });

  it("signed out: Sign in, back to analytics", () => {
    renderOverview(fakeAuthValue({ status: "signed-out", email: undefined }));
    // The prompt is the page's h1.
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to see your analytics" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fanalytics");
  });

  it("not an approved organiser: the dashboard's copy and Apply link", () => {
    organiserState = { loading: false, organiser: { status: "pending" }, error: null };
    renderOverview();
    expect(screen.getByText("Your organiser application is still pending review.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Analytics" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View application" })).toHaveAttribute("href", "/organisers/apply");
    expect(api.getAnalyticsOverview).not.toHaveBeenCalled();
  });

  it("a 403 from the API is the not-approved state, not an error", async () => {
    api.getAnalyticsOverview.mockRejectedValue(new ApiError(403, "Organisers only."));
    renderOverview();
    expect(await screen.findByRole("link", { name: "Apply as an organiser" })).toBeInTheDocument();
    expect(screen.queryByText("Couldn’t load analytics.")).toBeNull();
  });

  it("first load: a busy region", () => {
    api.getAnalyticsOverview.mockImplementation(() => new Promise(() => {}));
    renderOverview();
    expect(screen.getByRole("progressbar", { name: "Loading analytics" }).closest("[aria-busy='true']")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Analytics" })).toBeInTheDocument();
  });

  it("error: an alert with Try again, which reloads", async () => {
    api.getAnalyticsOverview.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValue(overview());
    renderOverview();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load analytics.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "By event" })).toBeInTheDocument();
    expect(api.getAnalyticsOverview).toHaveBeenCalledTimes(2);
  });

  it("no events yet (FINAL 807:11685): the head, the top bar and the grey No orders yet block, nothing to export", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview({ events: [] }));
    renderOverview();
    expect(await screen.findByRole("heading", { level: 2, name: "No orders yet" })).toBeInTheDocument();
    expect(
      screen.getByText("When people buy tickets, each order shows up here with the buyer, tickets and money in. You can export it as a CSV."),
    ).toBeInTheDocument();
    expect(screen.getByText("Orders, sales and page views across your events.")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search your events" })).toBeInTheDocument();
    openMore();
    expect(screen.getByRole("combobox", { name: "Date range" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Export CSV/ })).toBeNull();
  });
});

describe("AnalyticsOverview — head and toolbar", () => {
  it("the H1 is in the text colour, not faded; the line under it is secondary", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const h1 = screen.getByRole("heading", { level: 1, name: "Analytics" });
    expect(h1).not.toHaveClass("text-muted");
    expect(screen.getByText("Orders, sales and page views across your events.")).toHaveClass("text-muted");
  });

  it("no date range, compare or export in the head: they're behind •••, which opens and closes", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const more = screen.getByRole("button", { name: "Date range and export" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox", { name: "Date range" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Compare with the previous period" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Export CSV/ })).toBeNull();
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: "Date range" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Compare with the previous period" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV for Last 30 days" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Date range" }), { key: "Escape" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveFocus();
  });

  it("the In: chips go to Events and mark Analytics as this page", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const places = screen.getByRole("navigation", { name: "Analytics places" });
    expect(within(places).getByRole("link", { name: "Events" })).toHaveAttribute("href", "/dashboard/events");
    expect(within(places).getByRole("link", { name: "Analytics" })).toHaveAttribute("aria-current", "page");
  });

  it("the search narrows By event to matching titles, open rows staying open, and says the numbers are every event's", async () => {
    api.getAnalyticsOverview.mockResolvedValue(quietOverview());
    renderOverview();
    const panel = await screen.findByRole("region", { name: "By event" });
    const box = screen.getByRole("searchbox", { name: "Search your events" });
    fireEvent.click(eventRow(/^rdr/));
    const summary = statValues();

    fireEvent.change(box, { target: { value: "RD" } });
    expect(within(eventList()).getAllByRole("listitem")).toHaveLength(1);
    expect(eventRow(/^rdr/)).toHaveAttribute("aria-expanded", "true");
    expect(within(eventTable()).getAllByRole("link").map((link) => link.textContent)).toEqual(["rdr"]);
    expect(within(panel).getByText("Showing 1 of 3 events. The numbers above are for every event.")).toBeInTheDocument();
    expect(statValues()).toEqual(summary);

    fireEvent.change(box, { target: { value: "zzz no match" } });
    expect(screen.queryByRole("list", { name: "Views and sales by event" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Views and sales by event" })).toBeNull();
    expect(within(panel).getByRole("status")).toHaveTextContent("No events match “zzz no match”.");

    fireEvent.change(box, { target: { value: "" } });
    expect(within(eventList()).getAllByRole("listitem")).toHaveLength(3);
    expect(eventRow(/^rdr/)).toHaveAttribute("aria-expanded", "true");
    expect(eventRow(/^sdxca/)).toHaveAttribute("aria-expanded", "false");
    expect(within(panel).queryByText(/^Showing/)).toBeNull();
  });

  it("on a phone the magnifier brings up the field and focuses it; × and Escape clear it and go back", async () => {
    api.getAnalyticsOverview.mockResolvedValue(quietOverview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const box = screen.getByRole("searchbox", { name: "Search your events" });
    const magnifier = screen.getByRole("button", { name: "Search your events" });
    for (const close of [
      () => fireEvent.click(screen.getByRole("button", { name: "Close search" })),
      () => fireEvent.keyDown(box, { key: "Escape" }),
    ]) {
      fireEvent.click(magnifier);
      expect(box).toHaveFocus();
      fireEvent.change(box, { target: { value: "rdr" } });
      expect(within(eventList()).getAllByRole("listitem")).toHaveLength(1);
      close();
      expect(box).toHaveValue("");
      expect(magnifier).toHaveFocus();
      expect(within(eventList()).getAllByRole("listitem")).toHaveLength(3);
    }
  });
});

describe("AnalyticsOverview — By event", () => {
  it("a closed row is a button with the name, status, date, views and tickets sold, and nothing else", async () => {
    api.getAnalyticsOverview.mockResolvedValue(quietOverview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const row = eventRow(/^sdxca/);
    expect(row).toHaveAccessibleName("sdxca Draft Thu 24 Dec Views 1 Tickets 0");
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(eventRow(/^rdr/)).toHaveAccessibleName("rdr Published Wed 30 Sept Views 0 Tickets 0");
    expect(eventList().querySelector("dl")).toBeNull();
    expect(within(eventList()).queryByRole("link")).toBeNull();
    expect(within(row).getByText("Thu 24 Dec")).toHaveClass("text-muted", "dash-body-s");
  });

  it("open, it has all six numbers in the summary's order and the way to the event's own report; several can be open", async () => {
    api.getAnalyticsOverview.mockResolvedValue(quietOverview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const first = eventRow(/^sdxca/);
    const second = eventRow(/^Test-1/);
    fireEvent.click(first);
    fireEvent.click(second);
    for (const [row, title, href, values] of [
      // One counted view and no orders is a real 0.0%; no views at all can't have a rate.
      [first, "sdxca", "/dashboard/events/evt-1/analytics", { Views: ["1"], Conversion: ["0.0%"] }],
      [second, "Test-1", "/dashboard/events/evt-2/analytics", { Views: ["0"], Conversion: ["—No data"] }],
    ] as const) {
      expect(row).toHaveAttribute("aria-expanded", "true");
      const panel = document.getElementById(row.getAttribute("aria-controls") ?? "");
      if (!panel) throw new Error("no panel");
      expect(panel).toBeVisible();
      const stats = statValues(panel);
      expect(Object.keys(stats)).toEqual(["Views", "Orders", "Conversion", "Tickets sold", "Gross", "Net"]);
      expect(Object.keys(stats)).toEqual(Object.keys(statValues()));
      expect(stats).toMatchObject({ Orders: ["0"], "Tickets sold": ["0"], Gross: ["A$0.00"], Net: ["A$0.00"], ...values });
      expect(within(panel).getByRole("link", { name: `Event analytics for ${title}` })).toHaveAttribute("href", href);
    }
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(second).toHaveAttribute("aria-expanded", "true");
  });

  it("open rows stay open when the range changes", async () => {
    api.getAnalyticsOverview.mockResolvedValue(quietOverview());
    const view = renderOverview();
    await screen.findByRole("region", { name: "By event" });
    fireEvent.click(eventRow(/^sdxca/));
    search = "range=7d";
    view.rerender(
      <FakeAuthProvider value={fakeAuthValue()}>
        <Suspense fallback={null}>
          <AnalyticsOverview />
        </Suspense>
      </FakeAuthProvider>,
    );
    await waitFor(() => expect(api.getAnalyticsOverview).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Showing Last 7 days.")).toBeInTheDocument();
    expect(eventRow(/^sdxca/)).toHaveAttribute("aria-expanded", "true");
  });

  it("wide enough for all six: a table with every number, whose names go to the event's own report", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    const table = eventTable();
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Event",
      "Status",
      "Views",
      "Orders",
      "Conversion",
      "Tickets sold",
      "Gross",
      "Net",
    ]);
    expect(within(table).getByRole("link", { name: "Night Market" })).toHaveAttribute("href", "/dashboard/events/evt-1/analytics");
    const row = within(table).getByRole("rowheader", { name: /Night Market/ }).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByRole("rowheader")).toHaveTextContent("Night MarketFri 23 Oct");
    expect(within(row).getAllByRole("cell").map((td) => td.textContent)).toEqual([
      "Published",
      "1,204",
      "41",
      "3.4%",
      "60",
      "A$1,204.50",
      "A$1,120.00",
    ]);
  });

  it("no Total: the summary is every event's, whether or not the list is cut short", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview({ eventsTruncated: true }));
    renderOverview();
    const panel = await screen.findByRole("region", { name: "By event" });
    expect(screen.queryByText("Total")).toBeNull();
    expect(within(panel).getByText("Only your first 500 events are listed. The totals above include every event.")).toBeInTheDocument();
  });
});

describe("AnalyticsOverview — How we count", () => {
  it("closed: the heading and one line; open: the whole explanation and what each number is", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    const section = await screen.findByRole("region", { name: "How we count" });
    const button = within(section).getByRole("button", { name: "How we count" });
    expect(within(section).getByRole("heading", { level: 2, name: "How we count" })).toContainElement(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAccessibleDescription("Page views, not unique visitors. Today’s numbers are still adding up.");
    const whole = within(section).getByText(
      "We add up page views and sales once per event per day, as totals. We don’t use cookies, store IP addresses or give visitors an ID, so we can’t show unique visitors. A view counts under where the visit to Sheltüh began. Today’s numbers are still adding up.",
    );
    expect(whole).not.toBeVisible();

    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(button.getAttribute("aria-controls") ?? "")).toContainElement(whole);
    expect(whole).toBeVisible();
    expect(within(section).getAllByRole("term").map((dt) => dt.textContent)).toEqual([
      "Views",
      "Orders",
      "Conversion",
      "Tickets sold",
      "Gross",
      "Net",
    ]);
    expect(within(section).getByText(/^Gross minus fees: your share\./)).toBeVisible();
    fireEvent.click(button);
    expect(whole).not.toBeVisible();
  });
});

describe("AnalyticsOverview — report", () => {
  it("asks for the last 30 days by default and shows the headline numbers with cents", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    expect(api.getAnalyticsOverview).toHaveBeenCalledWith(expect.any(Function), {
      from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    const stats = statValues();
    expect(stats.Views).toEqual(["1,204"]);
    expect(stats.Orders).toEqual(["41"]);
    expect(stats.Conversion).toEqual(["3.4%"]);
    expect(stats.Gross).toEqual(["A$1,204.50"]);
    expect(stats.Net).toEqual(["A$1,120.00"]);
    expect(stats.Fees).toBeUndefined(); // the event page has fees; the overview doesn't
    expect(await screen.findByText("Showing Last 30 days.")).toHaveAttribute("role", "status");
  });

  it("with compare: the change in words, never colour", async () => {
    search = "range=7d&compare=1";
    api.getAnalyticsOverview.mockResolvedValue(
      overview({
        range: { from: "2026-10-09", to: "2026-10-15" },
        previous: { range: { from: "2026-10-02", to: "2026-10-08" }, totals: totals({ grossCents: 107545, orders: 0 }), byDay: [] },
      }),
    );
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    expect(api.getAnalyticsOverview).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ compare: "prevPeriod" }));
    const stats = statValues();
    expect(stats.Gross).toEqual(["A$1,204.50", "Up 12% vs previous 7 days"]);
    expect(stats.Orders).toEqual(["41", "New this period"]);
    expect(stats.Views).toEqual(["1,204", "No change vs previous 7 days"]);
  });

  it("views not counted yet: '—' read as 'No data', never 0, with a footnote", async () => {
    api.getAnalyticsOverview.mockResolvedValue(
      overview({ viewsTrackedSince: null, totals: totals({ views: 0, conversionRate: null }) }),
    );
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    expect(statValues().Views).toEqual(["—No data"]);
    expect(statValues().Conversion).toEqual(["—No data"]);
    expect(eventRow(/^Night Market/)).toHaveAccessibleName(/ Views No data Tickets 60$/);
    // Beside the numbers, not inside How we count.
    const note = screen.getByText(/Page views weren't being counted yet in this period/);
    expect(note).toBeVisible();
    expect(screen.getByRole("region", { name: "How we count" })).not.toContainElement(note);
  });

  it("views counted part-way: shows the count, conversion as no data, and when counting began", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview({ viewsTrackedSince: "2026-10-01", totals: totals({ conversionRate: null }) }));
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    expect(statValues().Views).toEqual(["1,204"]);
    expect(statValues().Conversion).toEqual(["—No data"]);
    expect(screen.getByText(/Views were first counted on 1 October 2026/)).toBeInTheDocument();
  });

  it("notes days where some views may be missing (optional API flag)", async () => {
    api.getAnalyticsOverview.mockResolvedValue(
      overview({ byDay: days("2026-10-01", 3, (i) => (i === 1 ? { viewsUnreliable: true } as object : {})) }),
    );
    renderOverview();
    const note = await screen.findByText("Some views may be missing on these days: 2 Oct.");
    expect(note).toBeVisible();
    expect(screen.getByRole("region", { name: "How we count" })).not.toContainElement(note);
  });

  it("changing the range updates the URL (no scroll)", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    openMore();
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "7d" } });
    expect(replace).toHaveBeenCalledWith("/dashboard/analytics?range=7d", { scroll: false });
    expect(screen.queryByRole("option", { name: "All time" })).toBeNull();
  });

  it("custom dates apply on Apply, and an end before the start is refused on the field", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    openMore();
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } });
    expect(replace).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-10-10" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const to = screen.getByLabelText("To");
    expect(to).toHaveAttribute("aria-invalid", "true");
    expect(to).toHaveAccessibleDescription("Choose an end date on or after the start date.");
    expect(to).toHaveFocus();
    expect(replace).not.toHaveBeenCalled();
    fireEvent.change(to, { target: { value: "2026-10-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(replace).toHaveBeenCalledWith("/dashboard/analytics?range=custom&from=2026-10-10&to=2026-10-12", { scroll: false });
  });

  it("a range the API refuses (400) shows its message on To", async () => {
    search = "range=custom&from=2024-01-01&to=2026-10-01";
    api.getAnalyticsOverview.mockRejectedValue(new ApiError(400, "Bad range.", { to: "Choose a range of two years or less." }));
    renderOverview();
    expect(await screen.findByText("Choose a range of two years or less.")).toBeInTheDocument();
    expect(screen.getByLabelText("To")).toHaveAttribute("aria-invalid", "true");
    // ••• opens by itself so the message is seen.
    expect(screen.getByRole("button", { name: "Date range and export" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Choose a range of two years or less.")).toBeVisible();
  });

  it("Export CSV downloads the API's file for the range", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    api.downloadAnalyticsOverviewCsv.mockResolvedValue(new Blob(["a,b"], { type: "text/csv" }));
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    openMore();
    const button = await screen.findByRole("button", { name: "Export CSV for Last 30 days" });
    fireEvent.click(button);
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.downloadAnalyticsOverviewCsv).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ from: expect.any(String) }));
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("sheltuh-analytics_2026-09-16_2026-10-15.csv");
    click.mockRestore();
  });

  it("an export failure is shown beside the button", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview());
    api.downloadAnalyticsOverviewCsv.mockRejectedValue(new ApiError(500, "boom"));
    renderOverview();
    await screen.findByRole("region", { name: "By event" });
    openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV for Last 30 days" }));
    expect(await screen.findByText("Couldn't prepare the file. Try again.")).toHaveAttribute("role", "alert");
  });
});
