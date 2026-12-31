// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesCard } from "@/lib/sales";
import { crmOf, NOW, press, replied, settle, showSales, someone, stubBrowser, tried, type } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({ getSalesCrm: vi.fn(), getSalesRecord: vi.fn() }));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink);

const PEOPLE = [
  someone("Gone Cafe", { stage: "closed", closeReason: "not_now", askAgainOn: "2027-04-06" }),
  someone("Price Bar", { stage: "closed", closeReason: "price" }),
  someone("New Place", { source: "met", notes: "Rooftop" }),
  someone("Later Hall", { stage: "contacted", ownerId: "other", activity: tried("2027-01-18") }),
  someone("Art Club", { stage: "talking", step: "agreed", ownerId: "me", expectedTickets: 100, ticketPriceCents: 5000, activity: { ...tried("2027-01-10"), ...replied("2027-01-19") } }),
  someone("Brew Co", { track: "sponsor", stage: "talking", valueCents: 500_000, activity: { ...tried("2027-01-09"), reached: "talking" } }),
];
const show = (query = "?view=list", people: SalesCard[] = PEOPLE) => {
  api.getSalesCrm.mockResolvedValue(crmOf(people));
  return showSales(query);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  localStorage.clear();
  stubBrowser();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const filter = (name: string) => screen.getByRole("combobox", { name });
const names = () => [...document.querySelectorAll<HTMLElement>("[data-sales-person]")].map((button) => button.dataset.salesPerson);

describe("the table", () => {
  it("starts with what's next, closed people last", async () => {
    await show();
    expect(screen.getByRole("heading", { name: "6 people" })).toBeInTheDocument();
    expect(names()).toEqual(["Brew Co", "Art Club", "New Place", "Later Hall", "Gone Cafe", "Price Bar"]);
    expect(screen.getByRole("columnheader", { name: "Next" })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("row", { name: /Brew Co/ })).toHaveTextContent("Check in, quiet 11 days");
    expect(screen.getByRole("row", { name: /Later Hall/ })).toHaveTextContent("Follow up, Fri 22 Jan");
    expect(screen.getByRole("row", { name: /Gone Cafe/ })).toHaveTextContent("Ask again Tue 6 Apr");
    expect(screen.getByRole("row", { name: /Price Bar/ })).toHaveTextContent("Price");
  });

  it("sorts by a heading, the other way on a second press, in the address", async () => {
    await show();
    const value = () => screen.getByRole("columnheader", { name: "Value" });
    await press(within(value()).getByRole("button"));
    expect(value()).toHaveAttribute("aria-sort", "descending");
    expect(names().slice(0, 2)).toEqual(["Brew Co", "Art Club"]);
    expect(window.location.search).toBe("?view=list&sort=-value");
    await press(within(value()).getByRole("button"));
    expect(value()).toHaveAttribute("aria-sort", "ascending");
    expect(names().slice(0, 2)).toEqual(["Art Club", "Brew Co"]);
  });

  it("opens someone from anywhere on their row", async () => {
    api.getSalesRecord.mockResolvedValue({ person: PEOPLE[4], log: [], moves: [], marks: [] });
    await show();
    await press(screen.getByRole("row", { name: /Art Club/ }));
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
  });

  it("shows 50, then 50 more", async () => {
    await show("?view=list", Array.from({ length: 60 }, (_, i) => someone(`Place ${String(i).padStart(2, "0")}`)));
    expect(names()).toHaveLength(50);
    await press("Show 10 more");
    await settle();
    expect(names()).toHaveLength(60);
    expect(screen.getByRole("button", { name: "Place 50" })).toHaveFocus();
  });
});

describe("finding people", () => {
  it("searches names, notes and addresses as it's typed, and says when there's nobody", async () => {
    await show();
    type("Find a person or business", "rooftop");
    expect(names()).toEqual(["New Place"]);
    expect(screen.getByRole("heading", { name: "1 of 6 people" })).toBeInTheDocument();
    type("Find a person or business", "zzz");
    expect(screen.getByText("Nobody found")).toBeInTheDocument();
    await press("Clear filters");
    expect(names()).toHaveLength(6);
  });

  it("reads its filters from the address, and drops a stage the next track hasn't got", async () => {
    await show("?view=list&track=host&stage=agreed");
    expect(names()).toEqual(["Art Club"]);
    fireEvent.change(filter("Track"), { target: { value: "sponsor" } });
    expect(filter("Stage")).toHaveValue("any");
    expect(window.location.search).toBe("?view=list&track=sponsor");
    expect(names()).toEqual(["Brew Co"]);
  });

  it("In progress is anyone past contacted, on any track", async () => {
    await show();
    fireEvent.change(filter("Stage"), { target: { value: "talking" } });
    expect(names()).toEqual(["Brew Co", "Art Club"]);
    fireEvent.change(filter("Source"), { target: { value: "met" } });
    expect(screen.getByText("Nobody found")).toBeInTheDocument();
  });
});

describe("where they are around their own event", () => {
  const EVENTS = [
    someone("This Week", { eventOn: "2027-01-22" }),
    someone("Soon Co", { eventOn: "2027-02-05", eventName: "Autumn fair" }),
    someone("Just Had", { eventOn: "2027-01-15" }),
    someone("Far Off", { eventOn: "2027-06-01" }),
    someone("No Date"),
    someone("Stopped", { eventOn: "2027-01-22", doNotContact: true }),
  ];
  const tags = () => [...document.querySelectorAll<HTMLElement>("[data-sales-event]")].map((tag) => `${tag.closest("tr")?.querySelector<HTMLElement>("[data-sales-person]")?.dataset.salesPerson}: ${tag.textContent}`);

  it("is a tag on anyone with an event close or just been, and nobody else", async () => {
    await show("?view=list&sort=name", EVENTS);
    expect(tags()).toEqual(["Just Had: Just had an event", "Soon Co: Event soon", "This Week: Event this week"]);
  });

  it("is a filter kept in the address, and an event's name is searched", async () => {
    await show("?view=list&event=soon", EVENTS);
    expect(names()).toEqual(["Soon Co"]);
    expect(filter("Event")).toHaveValue("soon");
    fireEvent.change(filter("Event"), { target: { value: "none" } });
    expect(window.location.search).toBe("?view=list&event=none");
    expect(names()).toEqual(["No Date"]);
    fireEvent.change(filter("Event"), { target: { value: "on" } });
    expect(names()).toEqual(["This Week", "Stopped"]);
    await press("Clear filters");
    expect(names()).toHaveLength(6);
    type("Find a person or business", "autumn");
    expect(names()).toEqual(["Soon Co"]);
  });
});

it("on a phone the filters and the order are in one sheet, counted on its button", async () => {
  stubBrowser({ width: 390 });
  await show();
  expect(screen.queryByRole("table")).toBeNull();
  await press("Filter and sort");
  const sheet = within(screen.getByRole("dialog", { name: "Filter and sort" }));
  fireEvent.change(sheet.getByLabelText("Track"), { target: { value: "sponsor" } });
  expect(sheet.getByText("1 person")).toBeInTheDocument();
  fireEvent.change(sheet.getByLabelText("Sort by"), { target: { value: "-value" } });
  expect(window.location.search).toBe("?view=list&track=sponsor&sort=-value");
  expect(screen.getByText("Filter and sort · 1")).toBeInTheDocument();
});
