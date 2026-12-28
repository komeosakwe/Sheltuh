// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SalesNumbers from "@/components/admin/sales/SalesNumbers";
import type { SalesCard, SalesTrack } from "@/lib/sales";
import { crmOf, someone, stubBrowser, TODAY, tried } from "./test-utils/sales-page";

vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("@/lib/api/sales", () => ({}));

const onTrack = vi.fn();
const show = (people: SalesCard[], track: SalesTrack = "host") => render(<SalesNumbers crm={crmOf(people)} today={TODAY} track={track} onTrack={onTrack} />);
beforeEach(() => stubBrowser());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const cells = (row: string | RegExp) => within(screen.getByRole("row", { name: row })).getAllByRole("cell").map((cell) => cell.textContent);
const contacted = (count: number, extra: Parameters<typeof someone>[1] = {}, prefix = "Host") => Array.from({ length: count }, (_, i) => someone(`${prefix} ${i}`, { stage: "contacted", activity: tried("2027-01-19"), ...extra }));

describe("numbers", () => {
  it("puts the week and the month against weekday targets, a track a column", () => {
    show([...contacted(3), ...contacted(1, { activity: tried("2027-01-04") }, "Earlier")]);
    expect(screen.getAllByRole("columnheader").slice(0, 4).map((head) => head.textContent)).toEqual(["Hosts", "Venues", "Sponsors", "Funding"]);
    // Four a day over five weekdays; funding has no target.
    expect(cells(/^This week/)).toEqual(["3 of 20", "0 of 10", "0 of 10", "0"]);
    expect(cells(/^This month/)[0]).toBe("4 of 84");
    expect(screen.getByText("3 emails and 1 reply this week.")).toBeInTheDocument();
  });

  it("totals what's open and won, and says how many have no value", () => {
    show([...contacted(2), ...contacted(1, { expectedTickets: 100, ticketPriceCents: 5000 }, "Worth"), someone("Brew Co", { track: "sponsor", stage: "won", valueCents: 500_000, activity: tried("2027-01-04") })]);
    expect(cells(/^Still open/)[0]).toBe("A$3502 without a value");
    expect(cells(/^Won/)).toEqual(["A$0", "A$0", "A$5,000", "A$0"]);
  });

  it("gives a percentage and a bar from 20 people, and only the count for fewer", () => {
    const { rerender } = show([...contacted(19)]);
    expect(screen.getByText("0 of 19")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
    // Nothing but its label and its figures in a row of the list.
    for (const term of screen.getAllByRole("term")) expect(term.parentElement!.parentElement!.tagName).toBe("DL");
    rerender(<SalesNumbers crm={crmOf([...contacted(20, { source: "met" }), someone("New")])} today={TODAY} track="host" onTrack={onTrack} />);
    expect(screen.getByText("20 of 21 (95%)")).toBeInTheDocument();
    expect(screen.getByText("0 of 20 won (0%)")).toBeInTheDocument();
  });

  it("changes track, and says when nothing has moved or been won", () => {
    show(contacted(1), "venue");
    expect(screen.getByText("Nobody has moved yet.")).toBeInTheDocument();
    expect(screen.getByText("No wins yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sponsors" }));
    expect(onTrack).toHaveBeenCalledWith("sponsor");
  });

  it("waits until someone has been contacted", () => {
    show([someone("New")]);
    expect(screen.getByText("No numbers yet")).toBeInTheDocument();
  });

  it("turns the tables around on a phone: a track a row", () => {
    stubBrowser({ width: 390 });
    show(contacted(3));
    expect(cells(/^Hosts 3 of 20/)).toEqual(["3 of 20", "3 of 84"]);
  });
});
