// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventOrders from "@/components/dashboard/EventOrders";
import { ApiError } from "@/lib/api/client";
import type { EventOrderRow, EventOrders as EventOrdersData } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status: "approved" }, error: null, refetch: vi.fn() }),
}));
const api = { getEventOrders: vi.fn(), downloadEventOrdersCsv: vi.fn() };
vi.mock("@/lib/api/event-orders", () => ({
  getEventOrders: (...a: unknown[]) => api.getEventOrders(...a),
  downloadEventOrdersCsv: (...a: unknown[]) => api.downloadEventOrdersCsv(...a),
}));
const saveBlob = vi.fn();
vi.mock("@/components/analytics/ExportCsvButton", () => ({ saveBlob: (...a: unknown[]) => saveBlob(...a) }));

const NOTE = "Use these details only for this event. Don't add them to a mailing list.";

function order(n: number, extra: Partial<EventOrderRow> = {}): EventOrderRow {
  return {
    reference: `REF${n}`,
    placedAt: "2026-11-04T09:05:00.000Z",
    status: "paid",
    buyerName: `Buyer ${n}`,
    buyerEmail: `buyer${n}@example.com`,
    tickets: [{ ticketTypeName: "General", quantity: 2 }],
    paidCents: 6460,
    refundedCents: 0,
    ...extra,
  };
}

/** An element's text as seen (without screen-reader-only text) and as heard (without aria-hidden text). */
function textWithout(element: Element, selector: string): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll(selector).forEach((e) => e.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}
const seen = (element: Element) => textWithout(element, ".sr-only");
const heard = (element: Element) => textWithout(element, '[aria-hidden="true"]');

function pageOf(items: EventOrderRow[], extra: Partial<EventOrdersData> = {}): EventOrdersData {
  return {
    event: { title: "Night Market", slug: "night-market", timeZone: "Australia/Melbourne", endsAt: "2027-03-06T12:30:00.000Z" },
    detailsVisibleUntil: "2028-03-06T12:30:00.000Z",
    items,
    total: items.length,
    ...extra,
  };
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  saveBlob.mockReset();
  // The fixtures' dates are in November 2026, and a date in the current year is shown without its year: pin the
  // clock so the expected text doesn't change when the year does.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function renderOrders() {
  return render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <EventOrders eventId="evt-1" />
    </FakeAuthProvider>,
  );
}

describe("EventOrders", () => {
  it("lists orders as a table (with a caption) and as cards, with the details or a dash", async () => {
    api.getEventOrders.mockResolvedValue(
      pageOf([
        order(1),
        order(2, { buyerName: null, buyerEmail: null, paidCents: 0, tickets: [{ ticketTypeName: "Free", quantity: 1 }] }),
        order(3, { status: "refunded", refundedCents: 6460 }),
        order(4, { status: "refunded", refundedCents: 1500 }),
      ]),
    );
    renderOrders();
    const table = await screen.findByRole("table", { name: "Orders for Night Market" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Name",
      "Email",
      "Tickets",
      "Paid",
      "Placed",
      "Status",
    ]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("Buyer 1")).toBeInTheDocument();
    expect(within(rows[0]).getByText("buyer1@example.com")).toBeInTheDocument();
    expect(within(rows[0]).getByText("2 × General")).toBeInTheDocument();
    expect(within(rows[0]).getByText("A$64.60")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Wed 4 Nov, 8:05 pm")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Paid")).toBeInTheDocument();
    expect(within(rows[1]).getAllByText("—")).toHaveLength(2);
    // The dashes are for the eye; a screen reader is told what's missing.
    expect(within(rows[1]).getByText("No name")).toHaveClass("sr-only");
    expect(within(rows[1]).getByText("No email")).toHaveClass("sr-only");
    expect(within(rows[1]).getByText("Free")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Refunded")).toBeInTheDocument();
    expect(within(rows[3]).getByText("Part refunded A$15")).toBeInTheDocument();
    // Phones get the same rows as cards (CSS shows one of the two).
    const cards = screen.getByRole("list", { name: "Orders for Night Market" });
    expect(cards).toHaveClass("lg:hidden");
    expect(within(cards).getAllByRole("listitem")).toHaveLength(4);
    expect(table.parentElement).toHaveClass("hidden", "lg:block");
    expect(screen.getByRole("status")).toHaveTextContent("4 orders.");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Orders");
    // No small "Orders" over the heading; the event's name is under it.
    expect(screen.getAllByText("Orders", { exact: true })).toHaveLength(1);
    expect(screen.getByText("Night Market")).toBeInTheDocument();
    expect(screen.getByLabelText("Search by name, email or reference")).not.toHaveAttribute("aria-describedby");
    expect(screen.getByRole("link", { name: /Edit event/ })).toHaveAttribute("href", "/dashboard/evt-1");
    // Within the 12 months: no removal footer.
    expect(screen.queryByText(/Buyer details are removed/)).toBeNull();
  });

  it("says details are removed once past the 12 months", async () => {
    api.getEventOrders.mockResolvedValue(pageOf([order(1, { buyerName: null, buyerEmail: null })], { detailsVisibleUntil: "2020-01-01T00:00:00.000Z" }));
    renderOrders();
    expect(await screen.findByText("Buyer details are removed 12 months after the event.")).toBeInTheDocument();
  });

  it("says No orders yet. with nothing to export", async () => {
    api.getEventOrders.mockResolvedValue(pageOf([]));
    renderOrders();
    expect(await screen.findByText("No orders yet.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No orders yet.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  });

  it("searches 300 ms after the last keystroke, with a labelled search field, and says the count", async () => {
    api.getEventOrders.mockImplementation(async (_id: string, _t: unknown, q: { q?: string }) =>
      q.q ? pageOf([order(7)], { total: 1 }) : pageOf([order(1), order(2)]),
    );
    renderOrders();
    await screen.findByRole("table");
    const search = screen.getByLabelText("Search by name, email or reference");
    expect(search).toHaveAttribute("type", "search");
    expect(search).toHaveClass("min-h-12", "text-base");
    expect(api.getEventOrders).toHaveBeenCalledTimes(1);
    fireEvent.change(search, { target: { value: "an" } });
    fireEvent.change(search, { target: { value: " anna " } });
    expect(api.getEventOrders).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.getEventOrders).toHaveBeenCalledTimes(2));
    expect(api.getEventOrders.mock.calls[1][2]).toEqual({ q: "anna", limit: 20 });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 order matches “anna”."));
    expect(within(screen.getByRole("table")).getByText("Buyer 7")).toBeInTheDocument();
  });

  it("says when nothing matches the search", async () => {
    api.getEventOrders.mockImplementation(async (_id: string, _t: unknown, q: { q?: string }) =>
      q.q ? pageOf([], { total: 0 }) : pageOf([order(1)]),
    );
    renderOrders();
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Search by name, email or reference"), { target: { value: "zzz" } });
    expect(await screen.findByText("No orders match “zzz”.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    // Still exportable: the file is every order, not the search.
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
  });

  it("shows more with the cursor, appends, and drops the button on the last page", async () => {
    api.getEventOrders
      .mockResolvedValueOnce(pageOf([order(1), order(2)], { nextCursor: "c2", total: 3 }))
      .mockResolvedValueOnce(pageOf([order(3)], { total: 3 }));
    renderOrders();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(4));
    expect(api.getEventOrders.mock.calls[1][2]).toEqual({ q: "", cursor: "c2", limit: 20 });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("says a failed Show more, and keeps the rows", async () => {
    api.getEventOrders
      .mockResolvedValueOnce(pageOf([order(1)], { nextCursor: "c2", total: 2 }))
      .mockRejectedValueOnce(new ApiError(500, "Boom"));
    renderOrders();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load orders.");
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Show more" })).toBeInTheDocument();
  });

  it("exports every order, with the use note beside the button, and saves the file", async () => {
    api.getEventOrders.mockResolvedValue(pageOf([order(1)]));
    api.downloadEventOrdersCsv.mockResolvedValue(new Blob(["x"]));
    renderOrders();
    await screen.findByRole("table");
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    expect(api.downloadEventOrdersCsv).toHaveBeenCalledWith("evt-1", expect.any(Function));
    expect(saveBlob.mock.calls[0][1]).toBe("sheltuh-night-market-orders.csv");
  });

  it.each([
    [429, "Too many exports. Try again in an hour."],
    [409, "Too many orders to export."],
    [500, "Couldn’t prepare the file. Try again."],
  ])("says a %s export refusal", async (status, text) => {
    api.getEventOrders.mockResolvedValue(pageOf([order(1)]));
    api.downloadEventOrdersCsv.mockRejectedValue(new ApiError(status, "Too many orders to export."));
    renderOrders();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("says who each order's sent tickets went to, under the order, in the table and the cards", async () => {
    api.getEventOrders.mockResolvedValue(
      pageOf([
        order(1, {
          holders: [
            { ticketNumber: 2, ticketTypeName: "General", holderName: "Sam Lee", holderEmail: "sam@example.com", transferredAt: "2026-11-04T09:05:00.000Z" },
            { ticketNumber: 1, ticketTypeName: "General", holderName: null, holderEmail: null, transferredAt: "2026-11-04T09:05:00.000Z" },
          ],
        }),
        order(2, { holders: [] }),
      ]),
    );
    renderOrders();
    const table = await screen.findByRole("table", { name: "Orders for Night Market" });
    const [first, second] = within(table).getAllByRole("row").slice(1);
    const lines = Array.from(first.querySelectorAll("td p"));
    // For the eye: dots between the parts. For a screen reader: commas (the dots are hidden from it).
    expect(lines.map(seen)).toEqual([
      "1 ticket sent to Sam Lee · sam@example.com · Sent Wed 4 Nov",
      "1 ticket sent to someone else (details not shared) · Sent Wed 4 Nov",
    ]);
    expect(lines.map(heard)).toEqual([
      "1 ticket sent to Sam Lee, sam@example.com, Sent Wed 4 Nov",
      "1 ticket sent to someone else (details not shared), Sent Wed 4 Nov",
    ]);
    // Inside the Tickets cell, after the tickets, in the muted body text.
    expect(seen(lines[0].closest("td")!)).toMatch(/^2 × General1 ticket sent to Sam Lee/);
    expect(lines[0]).toHaveClass("text-sm", "text-muted");
    expect(second.querySelectorAll("td p")).toHaveLength(0);
    // The cards say the same, and stay one list item per order.
    const cards = screen.getByRole("list", { name: "Orders for Night Market" });
    expect(within(cards).getAllByRole("listitem")).toHaveLength(2);
    expect(seen(within(cards).getAllByRole("listitem")[0])).toContain("1 ticket sent to Sam Lee · sam@example.com · Sent Wed 4 Nov");
    // The file includes them, and the note says so.
    expect(screen.getByText("Includes people tickets were sent to.")).toBeInTheDocument();
  });

  it("the export note about sent tickets shows once sending is on, and not before (with none sent)", async () => {
    api.getEventOrders.mockResolvedValue(pageOf([order(1, { holders: [] })]));
    const first = renderOrders();
    await screen.findByRole("table");
    expect(screen.queryByText("Includes people tickets were sent to.")).toBeNull();
    first.unmount();
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    try {
      renderOrders();
      await screen.findByRole("table");
      expect(screen.getByText("Includes people tickets were sent to.")).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says a rate-limited list in words, and tries again", async () => {
    api.getEventOrders.mockRejectedValueOnce(new ApiError(429, "Slow down.", undefined, { code: "rate_limited" }));
    api.getEventOrders.mockResolvedValueOnce(pageOf([order(1)]));
    renderOrders();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many searches. Wait a few minutes, then try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the day's allowance of buyer details is used up, for the list and for an export", async () => {
    const daily = () => new ApiError(429, "Too much today.", undefined, { code: "daily_limit" });
    api.getEventOrders.mockResolvedValueOnce(pageOf([order(1)]));
    api.downloadEventOrdersCsv.mockRejectedValue(daily());
    renderOrders();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You’ve viewed a lot of buyer details for this event today. Try again tomorrow.");

    api.getEventOrders.mockRejectedValue(daily());
    fireEvent.change(screen.getByLabelText("Search by name, email or reference"), { target: { value: "anna" } });
    await waitFor(() =>
      expect(screen.getAllByRole("alert").map((a) => a.textContent).join(" ")).toContain("Try again tomorrow."),
    );
  });

  it("says Couldn’t load orders. for any other failure", async () => {
    api.getEventOrders.mockRejectedValue(new ApiError(500, "Boom"));
    renderOrders();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load orders.");
  });

  it("says Event not found for another organiser's event", async () => {
    api.getEventOrders.mockRejectedValue(new ApiError(404, "Not found."));
    renderOrders();
    expect(await screen.findByRole("heading", { level: 1, name: "Event not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to events" })).toHaveAttribute("href", "/dashboard/events");
  });

  it("shows the loading state before the first answer", () => {
    api.getEventOrders.mockReturnValue(new Promise(() => {}));
    renderOrders();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Orders");
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("EventOrders: promo codes", () => {
  it("names the code an order used, in the table and on the phone's cards; nothing for the others", async () => {
    api.getEventOrders.mockResolvedValue(pageOf([order(1, { promoCode: "EARLY20" }), order(2)]));
    renderOrders();
    const table = await screen.findByRole("table", { name: "Orders for Night Market" });
    const [first, second] = within(table).getAllByRole("row").slice(1);
    expect(first).toHaveTextContent("Promo code EARLY20");
    expect(second).not.toHaveTextContent("Promo code");
    // The table's and the card's.
    expect(screen.getAllByText("EARLY20")).toHaveLength(2);
  });
});
