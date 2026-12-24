// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProInsights, { ProInsightsJump } from "@/components/analytics/pro/ProInsights";
import { ApiError } from "@/lib/api/client";
import type { AnalyticsEventSummary } from "@/lib/api/types";
import { earlierEvents, finishedInsights, insights, PLANS } from "../e2e/pro-mocks";
import { eventReport, stubMatchMedia } from "./test-utils/analyticsFixtures";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (original) => ({ ...(await original<typeof import("@/lib/api/client")>()), isApiConfigured: true }));
const api = { getMyPlan: vi.fn(), getEventInsights: vi.fn() };
vi.mock("@/lib/api/pro", () => ({
  getMyPlan: (...a: unknown[]) => api.getMyPlan(...a),
  getEventInsights: (...a: unknown[]) => api.getEventInsights(...a),
}));

const getToken = async () => "token";

beforeEach(() => {
  stubMatchMedia();
  for (const fn of Object.values(api)) fn.mockReset();
  api.getMyPlan.mockResolvedValue(PLANS.trial);
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "matchMedia");
});

function show(event: Partial<AnalyticsEventSummary> = {}) {
  const summary = { ...eventReport().event, ...event };
  return render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <ProInsightsJump event={summary} />
      <ProInsights event={summary} getToken={getToken} />
    </FakeAuthProvider>,
  );
}

async function panel(name: string) {
  const heading = await screen.findByRole("heading", { level: 3, name });
  const section = heading.closest("section");
  if (!section) throw new Error(`no ${name} section`);
  return within(section as HTMLElement);
}

/** A table's rows as text, by caption. DataTable has it twice (table and lists): the table is read. */
function tableRows(caption: string): (string | null)[][] {
  const table = Array.from(document.querySelectorAll("table")).find((t) => t.querySelector("caption")?.textContent?.startsWith(caption));
  if (!table) throw new Error(`no table: ${caption}`);
  return Array.from(table.querySelectorAll("tbody tr")).map((row) => Array.from(row.children).map((cell) => cell.textContent));
}

describe("Pro insights — who sees them", () => {
  it.each([
    ["Free with nothing on offer", () => api.getMyPlan.mockResolvedValue(PLANS.free)],
    ["the API has no plans (404)", () => api.getMyPlan.mockRejectedValue(new ApiError(404, "Not found"))],
    ["the plan couldn't be read (500)", () => api.getMyPlan.mockRejectedValue(new ApiError(500, "Oops"))],
    ["an answer that isn't a plan", () => api.getMyPlan.mockResolvedValue({})],
  ])("%s: renders nothing and never asks for the reports", async (_, answer) => {
    answer();
    const { container } = show();
    await waitFor(() => expect(api.getMyPlan).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
    expect(api.getEventInsights).not.toHaveBeenCalled();
  });

  it("while the plan loads: nothing", () => {
    api.getMyPlan.mockImplementation(() => new Promise(() => {}));
    expect(show().container).toBeEmptyDOMElement();
  });

  it("they could buy it: one line with the price, and no request for the reports", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    show();
    expect(await screen.findByText(/with Pro, A\$19 a month\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "About Pro" })).toHaveAttribute("href", "/dashboard/pro");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(api.getEventInsights).not.toHaveBeenCalled();
  });

  it("tickets sold on another site: nothing, even with Pro", async () => {
    const { container } = show({ ticketingMode: "external" });
    await waitFor(() => expect(api.getMyPlan).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(api.getEventInsights).not.toHaveBeenCalled();
  });
});

describe("Pro insights — loading and failures", () => {
  it("has a link down to them, a loading state, and all four reports", async () => {
    let answer: (value: unknown) => void = () => {};
    api.getEventInsights.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    show();
    expect(await screen.findByRole("link", { name: "Pro insights" })).toHaveAttribute("href", "#pro-insights");
    expect(await screen.findByRole("progressbar", { name: "Loading Pro insights" })).toBeInTheDocument();
    answer(insights());
    await panel("Sales pace");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Pro insights");
    expect(screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toContain("Orders by hour");
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Sales pace",
      "When tickets sell",
      "Arrivals",
      "Ticket releases",
    ]);
    expect(api.getEventInsights).toHaveBeenCalledWith("evt-1", getToken);
  });

  it("failed: says so, and Try again asks again", async () => {
    api.getEventInsights.mockRejectedValueOnce(new ApiError(500, "Oops")).mockResolvedValue(insights());
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your Pro insights.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await panel("Sales pace");
  });

  it("asked too often (429): the API's own words", async () => {
    api.getEventInsights.mockRejectedValue(new ApiError(429, "Too many reports at once. Try again in a minute.", undefined, { code: "rate_limited" }));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many reports at once. Try again in a minute.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("another event's report starts afresh: never the last one's numbers under its name", async () => {
    api.getEventInsights.mockResolvedValueOnce(insights()).mockImplementation(() => new Promise(() => {}));
    const page = (eventId: string) => (
      <FakeAuthProvider value={fakeAuthValue()}>
        <ProInsights event={{ ...eventReport().event, eventId }} getToken={getToken} />
      </FakeAuthProvider>
    );
    const { rerender } = render(page("evt-1"));
    await panel("Sales pace");
    rerender(page("evt-2"));
    expect(await screen.findByRole("progressbar", { name: "Loading Pro insights" })).toBeInTheDocument();
    expect(screen.queryByText(/48 of 200/)).not.toBeInTheDocument();
  });

  it("Pro ended since the page opened (402): the plan is read again and the section goes", async () => {
    api.getMyPlan.mockResolvedValueOnce(PLANS.trial).mockResolvedValue(PLANS.free);
    api.getEventInsights.mockRejectedValue(new ApiError(402, "Pro only", undefined, { code: "pro_required" }));
    const { container } = show();
    await waitFor(() => expect(api.getMyPlan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("Sales pace", () => {
  it("against the usual, with a table of the same numbers", async () => {
    api.getEventInsights.mockResolvedValue(insights());
    show();
    const pace = await panel("Sales pace");
    expect(pace.getByText("48 of 200 tickets sold, 12 days to go")).toBeInTheDocument();
    expect(pace.getByText("Ahead of your usual pace.")).toBeInTheDocument();
    expect(tableRows("This event beside")[1]).toEqual([expect.stringContaining("Night Market Vol. 3"), "35", "160", "180"]);
    const byDay = tableRows("Tickets sold by days before");
    expect(byDay.find((row) => row[0]?.startsWith("14 days"))?.[1]).toBe("48");
    expect(byDay.find((row) => row[0]?.startsWith("7 days"))?.[1]).toBe("Still to come");
    expect(byDay[0].slice(0, 2)).toEqual(["28 days before", "No sales yet"]);
    // Today, the earlier events are read at this point, as in the table above.
    expect(byDay.find((row) => row[0]?.includes("today, so far"))).toEqual(["12 days before (today, so far)", "48", "35", "20", "41"]);
  });

  it("an earlier event that wasn't on sale this far ahead: Not on sale yet, never 0", async () => {
    const base = insights();
    api.getEventInsights.mockResolvedValue({
      ...base,
      salesPace: {
        ...base.salesPace,
        usual: null,
        earlierEvents: earlierEvents().map((e, i) =>
          i === 0 ? { ...e, atThisPoint: null, points: [{ daysBefore: 5, tickets: 160, total: 160 }] } : e,
        ),
      },
    });
    show();
    const pace = await panel("Sales pace");
    expect(pace.getByText(/We can’t say what’s usual for you yet/)).toBeInTheDocument();
    expect(tableRows("This event beside")[1][1]).toBe("Not on sale yet");
    const row = tableRows("Tickets sold by days before").find((r) => r[0]?.startsWith("14 days"));
    expect(row?.[2]).toBe("Not on sale yet");
  });

  /** Points at a day on the chart: jsdom has no layout, so the plot is given a width of 10 a day. */
  function pointAt(day: number, type = "mouse") {
    const plot = screen.getByRole("img", { name: /^Tickets sold by days before the event/ }).parentElement as HTMLElement;
    plot.getBoundingClientRect = () => ({ left: 0, width: 290, top: 0, height: 120, right: 290, bottom: 120, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent(plot, new MouseEvent("pointerdown", { bubbles: true, clientX: (28 - day) * 10 + 5 }));
    // jsdom's PointerEvent support varies; pointerleave reaches React as pointerout.
    const leave = new MouseEvent("pointerout", { bubbles: true });
    Object.assign(leave, { pointerType: type });
    return () => fireEvent(plot, leave);
  }

  it("pointing at today reads the earlier events at this point, leaving out one not on sale yet", async () => {
    const base = insights();
    api.getEventInsights.mockResolvedValue({
      ...base,
      salesPace: {
        ...base.salesPace,
        earlierEvents: earlierEvents().map((e, i) => (i === 2 ? { ...e, atThisPoint: null } : { ...e, points: [{ daysBefore: 12, tickets: 90, total: 90 }] })),
      },
    });
    show();
    await panel("Sales pace");
    pointAt(12);
    expect(screen.getByText("12 days before: 48 sold (earlier events 20 to 35)")).toBeInTheDocument();
    pointAt(25);
    expect(screen.getByText(/^25 days before: no sales yet/)).toBeInTheDocument();
  });

  it("a tapped reading stays once the finger lifts; a mouse moving off clears it", async () => {
    api.getEventInsights.mockResolvedValue(insights());
    show();
    await panel("Sales pace");
    pointAt(12, "touch")();
    expect(screen.getByText(/^12 days before: 48 sold/)).toBeInTheDocument();
    pointAt(12, "mouse")();
    expect(screen.queryByText(/^12 days before: 48 sold/)).not.toBeInTheDocument();
  });

  it("a real 0 at this point is 0", async () => {
    const base = insights();
    api.getEventInsights.mockResolvedValue({
      ...base,
      salesPace: { ...base.salesPace, earlierEvents: earlierEvents().map((e) => ({ ...e, atThisPoint: 0 })) },
    });
    show();
    await panel("Sales pace");
    expect(tableRows("This event beside")[1][1]).toBe("0");
  });

  it("a first event with nothing sold: words, and no empty chart", async () => {
    const base = insights();
    api.getEventInsights.mockResolvedValue({
      ...base,
      salesPace: { ...base.salesPace, ticketsSold: 0, points: [], earlierEvents: [], usual: null },
    });
    show();
    const pace = await panel("Sales pace");
    expect(pace.getByText("No tickets sold yet, 12 days to go")).toBeInTheDocument();
    expect(pace.getByText(/There’s no earlier event to compare with yet/)).toBeInTheDocument();
    expect(document.querySelector("#sales-pace")?.closest("section")?.querySelector("svg, table")).toBeNull();
  });
});

describe("When tickets sell", () => {
  it("too few orders: the counts, and no best time", async () => {
    api.getEventInsights.mockResolvedValue(insights());
    show();
    const times = await panel("When tickets sell");
    expect(times.getByText("31 orders so far.")).toBeInTheDocument();
    expect(times.getByText(/too few to say when people tend to buy: it takes 100/)).toBeInTheDocument();
    expect(times.queryByText(/busiest/)).not.toBeInTheDocument();
    expect(tableRows("Orders and tickets by weekday").map((row) => row[1])).toEqual(["4", "3", "5", "9", "6", "1", "3"]);
  });

  it("enough: names the busiest day and hour", async () => {
    api.getEventInsights.mockResolvedValue(finishedInsights());
    show();
    const times = await panel("When tickets sell");
    expect(times.getByText(/is the busiest day/)).toHaveTextContent(
      "Thursday is the busiest day (41 of 131 orders). 7 pm to 8 pm is the busiest hour (34 of 131 orders).",
    );
    expect(tableRows("Busiest hours of the week")[0]).toEqual(["Thursday, 7 pm to 8 pm", "19", "38"]);
  });

  it("nothing sold", async () => {
    api.getEventInsights.mockResolvedValue(insights({ salesTimes: { ...insights().salesTimes, orders: 0, ticketsSold: 0, cells: [] } }));
    show();
    expect((await panel("When tickets sell")).getByText("Nothing sold yet. Your sales show here by hour and day.")).toBeInTheDocument();
  });
});

describe("Arrivals", () => {
  const none = { checkedIn: 0, ticketsSold: 48, enough: false, minutes: 15, buckets: [] };

  it.each([
    [{ ...none, door: "not-yet" }, "Nothing scanned yet. Arrivals show here once you scan tickets at the door."],
    [{ ...none, door: "not-scanned" }, "Tickets weren’t scanned at the door, so we can’t say when people arrived."],
    [{ ...none, door: "deleted" }, "Check-ins are deleted 25 months after an event ends, so there’s no record left."],
    [{ ...none, door: "not-yet", ticketsSold: 0 }, "There are no sold tickets to check in."],
  ])("no picture: %j", async (arrivals, text) => {
    api.getEventInsights.mockResolvedValue(insights({ arrivals }));
    show();
    const door = await panel("Arrivals");
    expect(door.getByText(text)).toBeInTheDocument();
    expect(door.queryByText(/nobody|no one/i)).not.toBeInTheDocument();
  });

  it("scanned: the busiest quarter hour, when half were in, and the numbers", async () => {
    api.getEventInsights.mockResolvedValue(finishedInsights());
    show();
    const door = await panel("Arrivals");
    expect(door.getByText("131 of 178 tickets scanned.")).toBeInTheDocument();
    expect(door.getByText(/The busiest 15 minutes were 8:15 pm to 8:30 pm \(41 people\)\. Half of them were in by 8:45 pm\./)).toBeInTheDocument();
    expect(tableRows("People let in")[0]).toEqual(["8:00 pm to 8:15 pm", "12"]);
  });

  it("only a few scanned: the counts with no conclusion", async () => {
    const buckets = [{ at: "2027-02-20T09:00:00.000Z", people: 14 }];
    api.getEventInsights.mockResolvedValue(finishedInsights({ arrivals: { ...none, door: "few", checkedIn: 14, ticketsSold: 178, buckets } }));
    show();
    const door = await panel("Arrivals");
    expect(door.getByText(/Most tickets weren’t scanned, so this doesn’t show when people arrived overall/)).toBeInTheDocument();
    expect(door.queryByText(/busiest/)).not.toBeInTheDocument();
  });
});

describe("Ticket releases", () => {
  const [early] = insights().releases;
  const release = (overrides: Record<string, unknown>) => ({ ...early, ...overrides });
  const open = { soldOut: false, everSoldOut: false, soldOutAt: null };

  async function rowFor(overrides: Record<string, unknown>) {
    api.getEventInsights.mockResolvedValue(insights({ releases: [release(overrides)] }));
    show();
    await panel("Ticket releases");
    const [, , onSale, first, soldOut, took] = tableRows("When each ticket")[0];
    return { onSale, first, soldOut, took };
  }

  it("sold out: when, and how long it took", async () => {
    const row = await rowFor({});
    expect(row.took).toBe("3 days 11 hours");
    expect(row.soldOut).toContain("4 Feb");
  });

  it("opened by the host before the one above sold out", async () => {
    expect((await rowFor({ onSale: "opened_by_host" })).onSale).toContain("Opened by you");
  });

  it("waiting, never on sale", async () => {
    const row = await rowFor({ ...open, onSale: "waiting", onSaleFrom: null, waitingFor: "General", firstSaleAt: null, ticketsSold: 0 });
    expect(row.onSale).toBe("Not open yetOpens when General sells out");
    expect(row.first).toBe("No sales yet");
  });

  it("waiting again after it had sold some: doesn't say it never opened", async () => {
    expect((await rowFor({ ...open, onSale: "waiting", onSaleFrom: null, waitingFor: "General" })).onSale).toBe(
      "Closed for nowOpens again when General sells out",
    );
  });

  it("what wasn't recorded is said, not guessed", async () => {
    expect(await rowFor({ onSale: "unknown", onSaleFrom: null, soldOutAt: null })).toMatchObject({
      onSale: "Not recorded",
      soldOut: "Time not recorded",
      took: "Not known",
    });
  });

  it("sold out once, and some available again", async () => {
    expect((await rowFor({ soldOut: false })).soldOut).toContain("More tickets became available later");
  });

  it("an event that never went live", async () => {
    expect((await rowFor({ ...open, onSale: "not_published", onSaleFrom: null, firstSaleAt: null })).onSale).toBe("Not published yet");
  });

  it("no ticket types", async () => {
    api.getEventInsights.mockResolvedValue(insights({ releases: [] }));
    show();
    expect((await panel("Ticket releases")).getByText("This event has no ticket types.")).toBeInTheDocument();
  });
});
