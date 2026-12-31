// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesCard } from "@/lib/sales";
import { crmOf, NOW, press, replied, settle, showSales, someone, stubBrowser, toast, tried, type } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({ getSalesCrm: vi.fn(), getSalesRecord: vi.fn(), updateSalesPerson: vi.fn() }));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink);

const PEOPLE = [
  someone("Art Club", { stage: "talking", ownerId: "me", expectedTickets: 100, ticketPriceCents: 5000, activity: { ...tried("2027-01-10"), ...replied("2027-01-19") } }),
  someone("Late Hall", { stage: "contacted", activity: tried("2027-01-14") }),
  someone("Quiet Bar", { stage: "contacted", activity: tried("2027-01-19") }),
  someone("New Place"),
  someone("Gone Cafe", { stage: "closed", closeReason: "price" }),
  someone("Brew Co", { track: "sponsor", valueCents: 12_000_000 }),
];
const show = (people: SalesCard[] = PEOPLE, query = "?view=pipeline") => {
  api.getSalesCrm.mockResolvedValue(crmOf(people));
  api.updateSalesPerson.mockImplementation(async (id: string, changes: Partial<SalesCard>) => ({ ...people.find((person) => person.id === id), ...changes }));
  return showSales(query);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of Object.values(api)) mock.mockReset();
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
const column = (name: string | RegExp) => screen.getByRole("region", { name });
const names = (region: HTMLElement) => [...region.querySelectorAll("[data-card-link]")].map((button) => button.textContent);

describe("the board", () => {
  it("has a column a stage, read with its people and value, whoever needs you first", async () => {
    await show();
    expect(screen.getAllByRole("region").map((region) => region.dataset.salesColumn).filter(Boolean)).toEqual(["todo", "contacted", "talking", "agreed", "listed", "won"]);
    expect(names(column("Contacted, 2 people"))).toEqual(["Late Hall", "Quiet Bar"]);
    expect(within(column("Contacted, 2 people")).getByText("2 days late")).toBeInTheDocument();
    expect(within(column("Talking, 1 person, A$350")).getByText("They replied")).toBeInTheDocument();
    expect(within(column("Talking, 1 person, A$350")).getByText("Owner: Alex Kim")).toBeInTheDocument();
    expect(within(column("Listed, 0 people")).getByText("Nobody here")).toBeInTheDocument();
  });

  it("changes track, remembers it, and leads to the closed ones in the List", async () => {
    await show();
    await press("Sponsors");
    expect(window.location.search).toBe("?view=pipeline&track=sponsor");
    expect(localStorage.getItem("sheltuh-sales-track")).toBe("sponsor");
    expect(within(column("To contact, 1 person, A$120,000")).getByText("A$120k")).toBeInTheDocument();
    await press("Hosts");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "See them in the list" })));
    expect(window.location.search).toBe("?view=list&track=host&stage=closed");
    expect(screen.getByRole("heading", { name: "1 of 6 people" })).toBeInTheDocument();
  });

  it("says when a track or a filter has nobody", async () => {
    await show();
    await press("Funding");
    expect(screen.getByText("No funders yet")).toBeInTheDocument();
    await press("Hosts");
    fireEvent.change(filter("Whose"), { target: { value: "other" } });
    expect(screen.getByText("Morgan has nobody in hosts.")).toBeInTheDocument();
    await press("Show everyone");
    expect(filter("Whose")).toHaveValue("all");
  });

  it("shows 20 cards a column, then 20 more, while the count covers everyone", async () => {
    await show(Array.from({ length: 45 }, (_, i) => someone(`Place ${String(i).padStart(2, "0")}`)));
    const todo = column("To contact, 45 people");
    expect(names(todo)).toHaveLength(20);
    await press("Show 20 more in To contact");
    await settle();
    expect(names(todo)).toHaveLength(40);
    expect(within(todo).getByRole("button", { name: "Place 20" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Show 5 more in To contact" })).toBeInTheDocument();
  });

  it("arrow keys go between cards and stop at the ends", async () => {
    await show();
    const go = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    screen.getByRole("button", { name: "New Place" }).focus();
    for (const [key, name] of [["ArrowLeft", "New Place"], ["ArrowRight", "Late Hall"], ["ArrowDown", "Quiet Bar"], ["ArrowDown", "Quiet Bar"], ["ArrowRight", "Art Club"], ["ArrowRight", "Art Club"], ["ArrowLeft", "Late Hall"], ["End", "Quiet Bar"], ["Home", "Late Hall"]]) {
      go(key);
      expect(document.activeElement).toHaveTextContent(name);
    }
  });
});

describe("moving with Move", () => {
  it("lists the track's stages, saves, and keeps focus with them", async () => {
    await show();
    await press("Move Late Hall");
    const sheet = within(screen.getByRole("dialog", { name: "Move Late Hall to" }));
    expect(sheet.getByText("Contacted, now")).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /^Contacted/ })).toBeNull();
    await press(sheet.getByRole("button", { name: "Event agreed" }));
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Late Hall", { stage: "talking", step: "agreed" }, expect.any(Function), { stage: "contacted", step: "" });
    await toast("Late Hall moved to Event agreed.");
    expect(names(column(/^Event agreed/))).toEqual(["Late Hall"]);
    expect(screen.getByRole("button", { name: "Move Late Hall" })).toHaveFocus();
  });

  it("stays open and says so when it isn't saved", async () => {
    await show();
    api.updateSalesPerson.mockRejectedValue(new Error("offline"));
    await press("Move Late Hall");
    screen.getByRole("button", { name: "Talking" }).focus();
    await press("Talking");
    expect(screen.getByRole("button", { name: "Talking" })).toHaveFocus();
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
    expect(names(column(/^Contacted/))).toContain("Late Hall");
  });
});

describe("closing", () => {
  const start = async () => {
    await show();
    await press("Move Late Hall");
    await press(/^Closed/);
  };
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

  it("asks why in the same sheet, with the question in focus and nothing chosen", async () => {
    await start();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Why are you closing Late Hall?" })).toHaveFocus();
    expect(screen.getAllByRole("radio").filter((radio) => (radio as HTMLInputElement).checked)).toEqual([]);
    await press("Mark as closed");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a reason.");
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
  });

  it.each([["No reply", "no_reply"], ["Uses someone else", "other_provider"], ["Price", "price"], ["Not a fit", "no_fit"]])("%s", async (label, closeReason) => {
    await start();
    choose(label);
    await press("Mark as closed");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "closed", step: "", closeReason });
    await toast("Late Hall marked as closed.");
    expect(names(column(/^Contacted/))).toEqual(["Quiet Bar"]);
    expect(screen.getByRole("button", { name: "Quiet Bar" })).toHaveFocus();
  });

  it("Not now needs a day after today, and says when we'll be reminded", async () => {
    await start();
    choose("Not now");
    await press("Mark as closed");
    expect(screen.getByLabelText("Ask again on")).toHaveAccessibleDescription("Choose a date after today.");
    type("Ask again on", "2027-01-20");
    await press("Mark as closed");
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
    await press("In 1 month, Sat 20 Feb");
    expect(screen.getByLabelText("Ask again on")).toHaveValue("2027-02-20");
    await press("Mark as closed");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "closed", step: "", closeReason: "not_now", askAgainOn: "2027-02-20" });
    await toast("Marked as closed. We’ll remind you on Sat 20 Feb.");
  });

  it("Other needs a few words", async () => {
    await start();
    choose("Other");
    await press("Mark as closed");
    expect(screen.getByLabelText("What happened?")).toHaveAccessibleDescription("Say what happened.");
    type("What happened?", "Moved to Perth");
    await press("Mark as closed");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "closed", step: "", closeReason: "other", closeNote: "Moved to Perth" });
  });
});

describe("moving by drag", () => {
  /** jsdom lays nothing out: each column is 200 wide, side by side. */
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(this: Element) {
      const key = (this as HTMLElement).dataset.salesColumn;
      const index = ["todo", "contacted", "talking", "agreed", "listed", "won"].indexOf(key ?? "");
      return index < 0 ? new DOMRect(0, 0, 1200, 800) : new DOMRect(index * 200, 0, 200, 800);
    });
  });
  const pointer = (type_: string, target: Element | Window, clientX: number, extra = {}) =>
    act(async () => void fireEvent(target, new PointerEvent(type_, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY: 300, ...extra })));
  const card = () => screen.getByRole("button", { name: "Late Hall" });

  it("saves the column it's dropped on, and doesn't open the record", async () => {
    await show();
    await pointer("pointerdown", card(), 300);
    await pointer("pointermove", window, 500);
    expect(document.querySelector("[data-sales-dragged]")).toBeInTheDocument();
    await settle();
    expect(document.querySelector("[data-sales-dragged]")).toHaveTextContent("Move to Talking");
    await pointer("pointerup", window, 500);
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Late Hall", { stage: "talking", step: "" }, expect.any(Function), { stage: "contacted", step: "" });
    expect(names(column(/^Talking/))).toContain("Late Hall");
    expect(screen.getByText("Late Hall moved to Talking.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape puts it back, and so does its own column", async () => {
    await show();
    await pointer("pointerdown", card(), 300);
    await pointer("pointermove", window, 500);
    await act(async () => void fireEvent.keyDown(window, { key: "Escape" }));
    await pointer("pointerup", window, 500);
    await pointer("pointerdown", card(), 300);
    await pointer("pointermove", window, 320);
    await pointer("pointerup", window, 320);
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
    expect(names(column(/^Contacted/))).toContain("Late Hall");
  });

  it("goes back and says so when it isn't saved", async () => {
    await show();
    api.updateSalesPerson.mockRejectedValue(new Error("offline"));
    await pointer("pointerdown", card(), 300);
    await pointer("pointermove", window, 500);
    await pointer("pointerup", window, 500);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t move Late Hall. It’s still in Contacted. Try again.");
    expect(names(column(/^Contacted/))).toContain("Late Hall");
  });

  it("leaves touch to scrolling, and a small slip to clicking", async () => {
    await show();
    await pointer("pointerdown", card(), 300, { pointerType: "touch" });
    await pointer("pointermove", window, 500, { pointerType: "touch" });
    expect(document.querySelector("[data-sales-dragged]")).toBeNull();
    await pointer("pointerdown", card(), 300);
    await pointer("pointermove", window, 304);
    expect(document.querySelector("[data-sales-dragged]")).toBeNull();
  });
});

describe("on a phone", () => {
  beforeEach(() => stubBrowser({ width: 390 }));

  it("lists the stages to open, starting with the first that needs you", async () => {
    await show();
    expect(screen.getByRole("button", { name: "Contacted, 2 people" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "To contact, 1 person" })).toHaveAttribute("aria-expanded", "false");
    await press("To contact, 1 person");
    expect(screen.getByRole("button", { name: "New Place" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Listed, 0 people" })).toBeNull();
    expect(filter("Track")).toHaveValue("host");
  });

  it("focus goes to the next card when the stage someone moved to is closed up", async () => {
    await show();
    await press("Move Late Hall");
    await press("Talking");
    expect(screen.getByRole("button", { name: "Quiet Bar" })).toHaveFocus();
  });
});
