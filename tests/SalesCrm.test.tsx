// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { SalesCard } from "@/lib/sales";
import { crmOf, logged, NOW, press, replied, settle, showSales, someone, stubBrowser, tried, type } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({
  getSalesCrm: vi.fn(), getSalesRecord: vi.fn(), addSalesPeople: vi.fn(), updateSalesPerson: vi.fn(), deleteSalesPerson: vi.fn(),
  logSales: vi.fn(), deleteSalesLog: vi.fn(), setSalesTargets: vi.fn(),
}));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink);

const REPLY = someone("Art Club", { stage: "talking", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Asked about fees") } });
const QUIET = someone("Old Hall", { track: "venue", stage: "contacted", ownerId: "other", activity: tried("2027-01-01", "2027-01-05", "2027-01-12") });
const NEW = someone("Coffee Co", { track: "sponsor", ownerId: "me" });
const PEOPLE = [REPLY, QUIET, NEW];

let people: SalesCard[];
const answer = (next: SalesCard[]) => {
  people = next;
  api.getSalesCrm.mockImplementation(async () => crmOf(people));
  api.getSalesRecord.mockImplementation(async (id: string) => ({ person: people.find((person) => person.id === id), log: [], moves: [] }));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of Object.values(api)) mock.mockReset();
  answer(PEOPLE);
  api.updateSalesPerson.mockImplementation(async (id: string, changes: Partial<SalesCard>) => ({ ...people.find((person) => person.id === id), ...changes }));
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
const next = () => document.querySelector("[data-sales-next]");
const comeBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

describe("loading", () => {
  it("says when it can't load, and tries again", async () => {
    api.getSalesCrm.mockRejectedValueOnce(new Error("offline"));
    await showSales();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load sales. Try again.");
    expect(screen.getByRole("button", { name: "Add people" })).toBeDisabled();
    await press("Try again");
    expect(screen.getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
  });

  it("says why when the database isn't updated", async () => {
    api.getSalesCrm.mockRejectedValueOnce(new ApiError(503, "x", undefined, { error: "Sales can’t be used until the database is updated." }));
    await showSales();
    expect(screen.getByRole("alert")).toHaveTextContent("Sales can’t be used until the database is updated.");
  });

  it("loads again when the tab comes back, once a minute at most, and keeps what's there when it can't", async () => {
    await showSales();
    await comeBack();
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 61_000);
    api.getSalesCrm.mockRejectedValueOnce(new Error("offline"));
    await comeBack();
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn’t refresh\. This is from 12:00\s?pm\./);
    expect(screen.getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
    await press("Try again");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't load under an open record, which may hold a half-written email", async () => {
    await showSales();
    await press("Reply: Art Club");
    vi.setSystemTime(NOW + 61_000);
    await comeBack();
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
  });
});

describe("the views", () => {
  it("are links that share one load, each with its own address", async () => {
    await showSales();
    const views = screen.getByRole("navigation", { name: "Sales views" });
    expect(within(views).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    for (const [name, search] of [["Pipeline", "?view=pipeline"], ["List", "?view=list"], ["Numbers", "?view=numbers"], ["Today", ""]]) {
      await act(async () => void fireEvent.click(within(views).getByRole("link", { name })));
      expect(window.location.search).toBe(search);
      expect(within(views).getByRole("link", { name })).toHaveAttribute("aria-current", "page");
    }
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
  });

  it("an address nobody has falls back to Today", async () => {
    await showSales("?view=nonsense");
    expect(screen.getByRole("heading", { name: /^To do/ })).toBeInTheDocument();
  });

  it("whose people to show carries between views and is remembered", async () => {
    await showSales();
    fireEvent.change(filter("Whose"), { target: { value: "other" } });
    expect(screen.queryByText("Art Club")).toBeNull();
    expect(localStorage.getItem("sheltuh-sales-whose")).toBe("other");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Pipeline" })));
    expect(filter("Whose")).toHaveValue("other");
  });
});

describe("working through Today", () => {
  it("closes the record once the step is done, and the next person has focus", async () => {
    api.logSales.mockResolvedValue(logged(REPLY, "email"));
    await showSales();
    await press("Reply: Art Club");
    await press("I called");
    await settle();
    expect(api.logSales).toHaveBeenCalledWith("Art Club", "call", "", expect.any(Function));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Saved. Next is Old Hall.")).toBeInTheDocument();
    expect(next()).toHaveFocus();
    expect(next()).toHaveAccessibleName("Mark as closed: Old Hall");
  });

  it("keeps the record open for a note, which finishes nothing", async () => {
    api.logSales.mockResolvedValue(logged(REPLY, "note", "Runs Fridays"));
    await showSales();
    await press("Reply: Art Club");
    await press("Just a note");
    expect(screen.getByLabelText("Add a note (optional)")).toHaveAccessibleDescription("Write the note first.");
    type("Add a note (optional)", "Runs Fridays");
    await press("Just a note");
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Add a note (optional)")).toHaveValue("");
  });

  it("marks someone as closed in one press, as no reply", async () => {
    answer([QUIET]);
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(api.updateSalesPerson).toHaveBeenCalledWith(
      "Old Hall",
      { stage: "closed", step: "", closeReason: "no_reply" },
      expect.any(Function),
      { stage: "contacted", step: "", closeReason: "" },
    );
    expect(screen.getByText("Saved. That’s everything for today.")).toBeInTheDocument();
  });

  it("moves a host in one press when their account is ahead", async () => {
    answer([someone("Night Market", { stage: "talking", activity: tried("2027-01-19"), account: { name: "Night Market", approved: true, liveEvents: 1, ticketsSold: 0, nextEventOn: null } })]);
    await showSales();
    expect(screen.getByText("Their event is live")).toBeInTheDocument();
    await press("Move to Listed: Night Market");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "talking", step: "listed" });
  });

  it("says when a step isn't saved, under its button, and they stay next", async () => {
    answer([QUIET]);
    api.updateSalesPerson.mockRejectedValue(new Error("offline"));
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
    expect(screen.getByRole("button", { name: "Mark as closed: Old Hall" })).toBeInTheDocument();
  });

  it("shows what someone else changed instead of saving over it", async () => {
    answer([QUIET]);
    api.updateSalesPerson.mockRejectedValue(new ApiError(409, "Someone else changed this person.", undefined, { code: "person_changed" }));
    api.getSalesRecord.mockResolvedValue({ person: { ...QUIET, activity: { ...QUIET.activity, ...replied("2027-01-20", "Yes please") } }, log: [], moves: [] });
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed them just now. Check what’s here, then try again.");
    expect(screen.getByText("Yes please")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reply: Old Hall" })).toBeInTheDocument();
  });

  it("says when someone else has deleted them", async () => {
    await showSales();
    api.getSalesRecord.mockRejectedValue(new ApiError(404, "Not found"));
    await press("Reply: Art Club");
    const record = screen.getByRole("dialog", { name: "Art Club" });
    expect(within(record).getByRole("alert")).toHaveTextContent("This person isn’t in sales any more.");
    expect(within(record).queryByRole("button", { name: "Move" })).toBeNull();
    await press("Close");
    expect(screen.queryByText("Art Club")).toBeNull();
  });
});

describe("someone who asked us to stop", () => {
  const STOP = someone("Night Market", { doNotContact: true, stage: "talking", nextDate: "2027-01-10", phone: "0400 000 000", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Please stop") } });
  const noWayToWrite = () => {
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    for (const name of ["Write email", "Reply", "Open in Gmail", "Copy and open Gmail", "I’ve sent it", "I called", "I messaged", "We met", "Set a reminder", "Change reminder"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    for (const name of ["They replied", "Just a note"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: STOP.phone })).toBeNull();
    expect(screen.queryByRole("link", { name: STOP.email })).toBeNull();
  };
  beforeEach(() => answer([STOP]));

  it("is never in Today", async () => {
    await showSales();
    expect(screen.queryByText("Night Market")).toBeNull();
    expect(next()).toBeNull();
  });

  it("can't be written to, called or messaged from the Pipeline", async () => {
    await showSales("?view=pipeline");
    const card = screen.getByRole("region", { name: /^Talking/ });
    expect(within(card).getByText("Do not contact")).toBeInTheDocument();
    await press("Night Market");
    noWayToWrite();
  });

  it("can't be written to, called or messaged from the List", async () => {
    await showSales("?view=list");
    expect(screen.getByRole("row", { name: /Night Market.*Do not contact/ })).toBeInTheDocument();
    await press("Night Market");
    noWayToWrite();
  });
});

describe("adding people", () => {
  const open = async (query = "") => {
    await showSales(query);
    await press("Add people");
  };

  it("adds a pasted list to the chosen track and says who was skipped", async () => {
    api.addSalesPeople.mockResolvedValue({ people: [someone("Fund One", { track: "funding" })], skipped: 1, stopped: 2 });
    await open();
    const form = screen.getByRole("dialog", { name: "Add people" });
    await press(within(form).getByRole("button", { name: "Funding" }));
    await press("Paste a list");
    type("How did you find them?", "met");
    type(/^One per line/, "Fund One, Sam, a@fund.test\nCoffee Co, , coffeeco@example.test");
    await press("Add 2 people");
    expect(api.addSalesPeople.mock.calls[0][0]).toEqual([
      { org: "Fund One", name: "Sam", email: "a@fund.test", link: "", track: "funding", source: "met" },
      { org: "Coffee Co", name: "", email: "coffeeco@example.test", link: "", track: "funding", source: "met" },
    ]);
    expect(screen.getByText("1 added. 1 skipped: already in sales. 2 skipped: they asked us to stop.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Fund One/ })).toBeInTheDocument();
  });

  it("adds one person, asking where an address came from, on the track that's open", async () => {
    api.addSalesPeople.mockResolvedValue({ people: [someone("Fernway Hall", { track: "venue" })], skipped: 0, stopped: 0 });
    await open("?view=pipeline&track=venue");
    const form = within(screen.getByRole("dialog", { name: "Add people" }));
    expect(form.getByRole("button", { name: "Venues" })).toHaveAttribute("aria-pressed", "true");
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByLabelText("Business")).toHaveAccessibleDescription("Enter a business, a name or an email.");
    expect(form.queryByLabelText("Where did you find their email?")).toBeNull();
    type("Business", "Fernway Hall");
    type("Email", "hi@fernway.test");
    type("Where did you find their email?", "Contact page");
    await press(form.getByRole("button", { name: "Add" }));
    expect(api.addSalesPeople.mock.calls[0][0]).toEqual([{ org: "Fernway Hall", name: "", email: "hi@fernway.test", emailSource: "Contact page", track: "venue", source: "" }]);
    expect(screen.getByText("Fernway Hall added to venues.")).toBeInTheDocument();
  });

  it("says when they're already here, or asked us to stop, and keeps what was typed", async () => {
    api.addSalesPeople.mockResolvedValueOnce({ people: [], skipped: 1, stopped: 0 });
    await open();
    const form = within(screen.getByRole("dialog", { name: "Add people" }));
    type("Email", "sam@night.test");
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByRole("alert")).toHaveTextContent("They’re already in sales.");
    const stopped = "They asked us not to contact them, so they can’t be added.";
    api.addSalesPeople.mockRejectedValueOnce(new ApiError(409, stopped, { email: stopped }));
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByLabelText("Email")).toHaveAccessibleDescription(stopped);
    expect(form.getByLabelText("Email")).toHaveValue("sam@night.test");
  });
});

it("changes the day's targets, the four of them", async () => {
  api.setSalesTargets.mockImplementation(async (targets: unknown) => targets);
  await showSales();
  await press("Change targets");
  type("Venues", "5");
  await press("Save targets");
  expect(api.setSalesTargets).toHaveBeenCalledWith({ host: 4, venue: 5, sponsor: 2, funding: 0 }, expect.any(Function));
  await waitFor(() => expect(screen.getByText("0 of 5")).toBeInTheDocument());
});
