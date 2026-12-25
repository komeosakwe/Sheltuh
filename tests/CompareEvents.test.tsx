// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompareEvents, { comparableEvents, readChosenEvents } from "@/components/analytics/pro/CompareEvents";
import { ApiError } from "@/lib/api/client";
import type { AnalyticsOverviewEvent } from "@/lib/api/types";
import { comparison, PLANS } from "../e2e/pro-mocks";
import { overview } from "./test-utils/analyticsFixtures";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { fakeUrl } from "./test-utils/fakeUrl";

vi.mock("next/navigation", async () => (await import("./test-utils/fakeUrl")).fakeNavigation);
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status: "approved" }, error: null, refetch: vi.fn() }),
}));
vi.mock("@/lib/api/client", async (original) => ({ ...(await original<typeof import("@/lib/api/client")>()), isApiConfigured: true }));
const api = { getMyPlan: vi.fn(), compareEvents: vi.fn(), getAnalyticsOverview: vi.fn() };
vi.mock("@/lib/api/pro", () => ({
  getMyPlan: (...a: unknown[]) => api.getMyPlan(...a),
  compareEvents: (...a: unknown[]) => api.compareEvents(...a),
}));
vi.mock("@/lib/api/analytics", () => ({ getAnalyticsOverview: (...a: unknown[]) => api.getAnalyticsOverview(...a) }));

const event = (n: number, overrides: Partial<AnalyticsOverviewEvent> = {}): AnalyticsOverviewEvent => ({
  ...overview().events[0],
  eventId: `evt-${n}`,
  title: `Vol. ${n}`,
  ...overrides,
});
const EVENTS = [1, 2, 3, 4, 5, 6].map((n) => event(n));

beforeEach(() => {
  fakeUrl.set("");
  fakeUrl.replace.mockReset();
  for (const fn of Object.values(api)) fn.mockReset();
  api.getMyPlan.mockResolvedValue(PLANS.trial);
  api.getAnalyticsOverview.mockResolvedValue(overview({ events: EVENTS }));
  api.compareEvents.mockImplementation(async (ids: string[]) => comparison(ids));
});
afterEach(cleanup);

function show() {
  return render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <CompareEvents />
    </FakeAuthProvider>,
  );
}
const box = (n: number) => screen.findByRole("checkbox", { name: new RegExp(`^Vol\\. ${n}`) });

describe("which events", () => {
  it("reads 2 to 5 different ones from the address, otherwise none", () => {
    expect(readChosenEvents("a,b")).toEqual(["a", "b"]);
    for (const raw of [null, "", "a", "a,a", "a,b,c,d,e,f"]) expect(readChosenEvents(raw)).toEqual([]);
  });

  it("leaves out those sold on another site, and lists published ones first", () => {
    const list = [event(1, { status: "draft" }), event(2, { ticketingMode: "external" }), event(3)];
    expect(comparableEvents(list).map((e) => e.eventId)).toEqual(["evt-3", "evt-1"]);
  });
});

describe("without Pro", () => {
  it("nothing on offer: the page isn't here, and no events are loaded", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.free);
    show();
    expect(await screen.findByText("That page isn’t here.")).toBeInTheDocument();
    expect(api.getAnalyticsOverview).not.toHaveBeenCalled();
  });

  it("on offer: one line about Pro", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    show();
    expect(await screen.findByText(/Compare your events side by side with Pro, A\$35 a month\./)).toBeInTheDocument();
    expect(api.getAnalyticsOverview).not.toHaveBeenCalled();
  });
});

describe("choosing", () => {
  it("fewer than 2: says so, and asks for nothing", async () => {
    show();
    fireEvent.click(await box(1));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose at least 2 events.");
    expect(fakeUrl.replace).not.toHaveBeenCalled();
    expect(api.compareEvents).not.toHaveBeenCalled();
  });

  it("5 chosen: the rest can't be ticked until one is unticked", async () => {
    show();
    for (const n of [1, 2, 3, 4, 5]) fireEvent.click(await box(n));
    expect(await box(6)).toBeDisabled();
    expect(screen.getByText("5 of 5 chosen. Untick one to choose another.")).toBeInTheDocument();
    fireEvent.click(await box(1));
    expect(await box(6)).toBeEnabled();
  });

  it("Compare puts them in the address, in the order ticked", async () => {
    show();
    fireEvent.click(await box(3));
    fireEvent.click(await box(1));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(fakeUrl.replace).toHaveBeenCalledWith("/dashboard/analytics/compare?events=evt-3,evt-1", { scroll: false });
  });

  it("only one event sold here: says what's needed", async () => {
    api.getAnalyticsOverview.mockResolvedValue(overview({ events: [event(1), event(2, { ticketingMode: "external" })] }));
    show();
    expect(await screen.findByText("You need at least 2 events that sell their tickets on Sheltüh.")).toBeInTheDocument();
  });
});

describe("side by side", () => {
  /** The table's rows by their first cell. */
  function row(name: string) {
    const found = Array.from(document.querySelectorAll("table tbody tr")).find((tr) => tr.children[0].textContent === name);
    return found && Array.from(found.children).slice(1).map((cell) => cell.textContent);
  }

  it("shows the chosen events, and says what isn't known", async () => {
    fakeUrl.set("events=evt-4,evt-2");
    show();
    await screen.findByRole("heading", { name: "Side by side" });
    expect(api.compareEvents.mock.calls[0][0]).toEqual(["evt-4", "evt-2"]);
    expect(row("Tickets sold")).toEqual(["48", "142"]);
    expect(row("Sold in the last 7 days before it")).toEqual(["Not started yet", "73"]);
    expect(row("Checked in")).toEqual(["Not scanned yet", "Not scanned"]);
    expect(row("Conversion")?.[1]).toContain("—");
  });

  it.each([
    [400, "Choose 2 to 5 events."],
    [409, "Tickets for Vol. 2 are sold on another site, so there are no sales to report on."],
  ])("refused (%i): the API's words, with the choice", async (code, message) => {
    fakeUrl.set("events=evt-1,evt-2");
    api.compareEvents.mockRejectedValue(new ApiError(code, message));
    show();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await box(1)).toBeChecked();
    // It was about that choice: gone once it changes.
    fireEvent.click(await box(3));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("asked too often (429): the API's words, and Try again asks again", async () => {
    fakeUrl.set("events=evt-1,evt-2");
    api.compareEvents.mockRejectedValueOnce(new ApiError(429, "Too many reports at once. Try again in a minute."));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many reports at once. Try again in a minute.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.compareEvents).toHaveBeenCalledTimes(2));
  });

  it("Pro ended (402): the plan is read again and the page gives way", async () => {
    fakeUrl.set("events=evt-1,evt-2");
    api.getMyPlan.mockResolvedValueOnce(PLANS.trial).mockResolvedValue(PLANS.free);
    api.compareEvents.mockRejectedValue(new ApiError(402, "Pro only"));
    show();
    expect(await screen.findByText("That page isn’t here.")).toBeInTheDocument();
  });
});
