// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesCard, SalesCrm, SalesMailStatus } from "@/lib/sales";
import { crmOf, NOW, press, replied, settle, showSales, someone, stubBrowser, tried } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({ getSalesCrm: vi.fn(), getSalesRecord: vi.fn() }));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);

const show = (people: SalesCard[], extra: Partial<SalesCrm> = {}) => {
  api.getSalesCrm.mockResolvedValue(crmOf(people, extra));
  api.getSalesRecord.mockImplementation(async (id: string) => ({ person: people.find((person) => person.id === id), log: [], moves: [], marks: [] }));
  return showSales();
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

const REPLY = someone("Art Club", { stage: "talking", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Asked about fees") } });
const LATE = someone("Late Hall", { stage: "contacted", activity: tried("2027-01-14") });
const LATER = someone("Quiet Bar", { stage: "contacted", activity: tried("2027-01-19") });
const NEW = someone("New Place", { track: "venue" });
const DONE_TODAY = someone("Fresh Co", { stage: "contacted", activity: tried("2027-01-20") });

it("shows the day's targets side by side, for the whole team", async () => {
  await show([DONE_TODAY, someone("Two", { track: "sponsor", activity: tried("2027-01-20"), stage: "contacted" })], { targets: { host: 1, venue: 2, sponsor: 3, funding: 0 } });
  const targets = within(screen.getByRole("region", { name: "First contacted today" }));
  expect(targets.getAllByRole("term").map((term) => term.textContent)).toEqual(["Hosts", "Venues", "Sponsors", "Funding"]);
  // No target: only the count.
  expect(targets.getAllByRole("definition").map((figure) => figure.textContent)).toEqual(["1 of 1target met", "0 of 2", "1 of 3", "0"]);
});

describe("the queue", () => {
  it("puts replies first, then what's late, then new people with a count of their own", async () => {
    await show([NEW, LATER, LATE, REPLY]);
    expect(screen.getByRole("heading", { name: "To do 2" })).toBeInTheDocument();
    const card = screen.getByRole("heading", { level: 3, name: "Art Club" }).parentElement!;
    expect(card).toHaveTextContent("Sam Lee · Hosts · Talking");
    expect(card).toHaveTextContent("Asked about fees");
    expect(within(card).getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Late Hall Follow up · Hosts 2 days late" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Not contacted yet 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New Place Write email · Venues" })).toBeInTheDocument();
    expect(screen.queryByText("Quiet Bar")).toBeNull();
  });

  it("shows an email scheduled for a day on that day, ready to write, and never before", async () => {
    const PLANNED = someone("Planned Co", { nextDate: "2027-01-21", nextStep: "Send email" });
    await show([PLANNED, LATE]);
    // Not even among new people: it's waiting for its day.
    expect(screen.queryByText("Planned Co")).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Not contacted yet/ })).toBeNull();
    cleanup();

    vi.setSystemTime(NOW + 86_400_000);
    await show([PLANNED, LATE]);
    expect(screen.getByRole("heading", { name: "To do 2" })).toBeInTheDocument();
    const row = screen.getByRole("button", { name: "Planned Co Send email · Hosts Today" });
    await press(row);
    const record = within(screen.getByRole("dialog", { name: "Planned Co" }));
    expect(record.getByText("Email scheduled for today.")).toBeInTheDocument();
    // The email is open, ready for Gmail.
    expect(record.getByRole("button", { name: "Open in Gmail" })).toBeInTheDocument();
    expect(record.getByLabelText<HTMLTextAreaElement>("Email").value).toMatch(/^Hi Sam,/);
  });

  it("puts someone with an event coming up ahead of what's later, after replies, and says how it's ordered", async () => {
    const SOON = someone("Summer Fair", { stage: "contacted", activity: tried("2027-01-15"), eventOn: "2027-02-01", eventName: "Fair day" });
    const HAD = someone("Old Mill", { stage: "contacted", activity: tried("2027-01-15"), eventOn: "2027-01-18" });
    await show([LATE, HAD, SOON]);
    expect(screen.getByText("Replies first, then anyone with an event in the next 3 weeks or just after one, then the longest overdue.")).toBeInTheDocument();
    const card = screen.getByRole("heading", { level: 3, name: "Summer Fair" }).parentElement!;
    expect(card).toHaveTextContent("Event soon");
    expect(card).toHaveTextContent("Fair day, Mon 1 Feb, in 12 days");
    const after = [...document.querySelectorAll<HTMLElement>("[data-sales-person]")].map((row) => row.textContent?.replace(/\s+/g, " "));
    expect(after).toEqual(["Old Mill Follow up · Hosts Just had an event 1 day late", "Late Hall Follow up · Hosts 2 days late"]);
    // A reply still comes first.
    cleanup();
    await show([SOON, REPLY]);
    expect(screen.getByRole("heading", { level: 3, name: "Art Club" })).toBeInTheDocument();
  });

  it("someone with nothing else due is there for their event alone, until they've been contacted", async () => {
    const PITCH = someone("Summer Fair", { stage: "contacted", activity: tried("2027-01-18"), eventOn: "2027-02-09", eventName: "Fair day" });
    const HAD = someone("Old Mill", { stage: "contacted", activity: tried("2027-01-17"), eventOn: "2027-01-18" });
    const PITCHED = someone("Done Hall", { stage: "contacted", activity: tried("2027-01-19"), eventOn: "2027-02-09" });
    await show([LATER, PITCHED, HAD, PITCH]);
    expect(screen.getByRole("heading", { name: "To do 2" })).toBeInTheDocument();
    const card = screen.getByRole("heading", { level: 3, name: "Summer Fair" }).parentElement!;
    expect(card).toHaveTextContent("Event soon");
    expect(card).toHaveTextContent("Pitch nowTheir event is coming up");
    expect(within(card).getByRole("button", { name: "Pitch now: Summer Fair" })).toBeInTheDocument();
    const after = [...document.querySelectorAll<HTMLElement>("[data-sales-person]")].map((row) => row.textContent?.replace(/\s+/g, " "));
    expect(after).toEqual(["Old Mill Follow up · Hosts Just had an event Today"]);
    expect(screen.queryByText("Done Hall")).toBeNull();
    // Nobody counts towards a target for it.
    expect(within(screen.getByRole("region", { name: "First contacted today" })).getAllByRole("definition")[0]).toHaveTextContent(/^0/);
  });

  it("opens the record as it is, or with the step ready", async () => {
    await show([REPLY]);
    await press("Open their record");
    expect(screen.queryByRole("button", { name: "Copy and open Gmail" })).toBeNull();
    await press("Close");
    await press("Reply: Art Club");
    await settle();
    expect(screen.getByRole("button", { name: "Copy and open Gmail" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Next" })).toHaveFocus();
  });

  it("someone with no address opens at the email field", async () => {
    await show([someone("New Place", { email: "", emailSource: "" })]);
    await press("Add email: New Place");
    await settle();
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("shows 8 due and 4 new, then 20 more of each", async () => {
    const many = (count: number, extra: Partial<SalesCard>, prefix: string) => Array.from({ length: count }, (_, i) => someone(`${prefix} ${String(i).padStart(2, "0")}`, extra as never));
    await show([...many(12, { stage: "contacted", activity: LATE.activity }, "Due"), ...many(30, {}, "New")]);
    expect(screen.getAllByRole("button", { name: /^Due \d/ })).toHaveLength(8);
    expect(screen.getAllByRole("button", { name: /^New \d/ })).toHaveLength(4);
    await press("Show 3 more");
    await settle();
    expect(screen.getAllByRole("button", { name: /^Due \d/ })).toHaveLength(11);
    expect(screen.getByRole("button", { name: /^Due 09/ })).toHaveFocus();
    await press("Show 20 more");
    expect(screen.getAllByRole("button", { name: /^New \d/ })).toHaveLength(24);
  });
});

describe("with nothing to do", () => {
  it("says so when there's nobody at all, and still shows the targets", async () => {
    await show([]);
    expect(screen.getByText("Nobody here yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add people" })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "First contacted today" })).toBeInTheDocument();
  });

  it("asks for more people while a target isn't met", async () => {
    await show([LATER]);
    expect(screen.getByText("All caught up")).toBeInTheDocument();
  });

  it("says who's next once the day is done", async () => {
    await show([DONE_TODAY, LATER], { targets: { host: 1, venue: 0, sponsor: 0, funding: 0 } });
    expect(screen.getByText("All done for today")).toBeInTheDocument();
    expect(screen.getByText("Next is Quiet Bar, Sat 23 Jan.")).toBeInTheDocument();
  });

  it("says whose list is empty, and shows everyone again", async () => {
    await show([REPLY]);
    fireEvent.change(screen.getByRole("combobox", { name: "Whose" }), { target: { value: "me" } });
    expect(screen.getByText("Nothing for you today.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Whose" }), { target: { value: "other" } });
    expect(screen.getByText("Nothing for Morgan today.")).toBeInTheDocument();
    await press("Show everyone");
    expect(screen.getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
  });
});

describe("Gmail", () => {
  const mail = (extra: Partial<SalesMailStatus> = {}): SalesMailStatus => ({ sorting: true, sortingDownSince: null, mailboxes: [], found: [], ...extra });

  it("is left out while the link is switched off", async () => {
    await show([REPLY]);
    expect(screen.queryByText(/Gmail/)).toBeNull();
  });

  it("is a line at the foot when all is well, and settings from there", async () => {
    await show([REPLY], { mail: mail({ mailboxes: [{ id: "b", email: "sales@sheltuh.test", problem: null, checkedAt: "2027-01-19T22:10:00Z", stale: false, connectedBy: null }] }) });
    expect(screen.getByText(/^Gmail last checked 9:10\s?am$/)).toBeInTheDocument();
    await press("Gmail settings");
    expect(screen.getByRole("dialog", { name: "Gmail" })).toBeInTheDocument();
  });

  it("asks to be connected", async () => {
    await show([REPLY], { mail: mail() });
    expect(screen.getByText("Connect Gmail and your emails show up here by themselves.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeInTheDocument();
  });
});
