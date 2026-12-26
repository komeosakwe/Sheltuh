// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkHref } from "@/components/admin/sales/SalesDetails";
import { ApiError } from "@/lib/api/client";
import type { SalesAccount, SalesCard, SalesRecord } from "@/lib/sales";
import { salesEntry } from "./test-utils/sales";
import { at, crmOf, logged, NOW, press, replied, settle, showSales, someone, stubBrowser, tried, type } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({
  getSalesCrm: vi.fn(), getSalesRecord: vi.fn(), updateSalesPerson: vi.fn(), deleteSalesPerson: vi.fn(), logSales: vi.fn(), deleteSalesLog: vi.fn(),
}));
const adminListOrganisers = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("@/lib/api/admin", () => ({ adminListOrganisers }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);

const COFFEE = someone("Coffee Co", { track: "sponsor" });
const ART = someone("Art Club", { stage: "talking", ownerId: "me", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Asked about payouts") } });
const LATER = someone("Quiet Bar", { stage: "contacted", activity: tried("2027-01-19") });

let open: ReturnType<typeof vi.fn>;
let person: SalesCard;
let history: Pick<SalesRecord, "log" | "moves">;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of [...Object.values(api), adminListOrganisers]) mock.mockReset();
  api.getSalesRecord.mockImplementation(async () => ({ person, ...history }));
  api.updateSalesPerson.mockImplementation(async (_id: string, changes: Partial<SalesCard>) => (person = { ...person, ...changes }));
  api.logSales.mockImplementation(async (_id: string, kind: "email", note: string) => {
    const answer = logged(person, kind, note);
    ({ person } = answer);
    history = { ...history, log: [...history.log, answer.entry] };
    return answer;
  });
  localStorage.clear();
  stubBrowser();
  open = vi.fn();
  vi.stubGlobal("open", open);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Their record, opened from the List. */
async function record(who: SalesCard, with_: Partial<typeof history> = {}) {
  person = who;
  history = { log: [], moves: [], ...with_ };
  api.getSalesCrm.mockImplementation(async () => crmOf([person]));
  await showSales("?view=list");
  await press(who.org);
}
const next = () => within(screen.getByRole("region", { name: "Next" }));

describe("writing to someone", () => {
  it("opens Gmail only once the gaps are filled and there's a way to stop, then records it when they say it's sent", async () => {
    await record(COFFEE);
    await press("Write email");
    await press("Open in Gmail");
    expect(screen.getByRole("alert")).toHaveTextContent("[brackets]");
    expect(open).not.toHaveBeenCalled();

    type("Email", "Hi Sam,\n\nHello.\n\n[your name]");
    type("Your name, for the sign-off", "Alex");
    await press("Open in Gmail");
    expect(screen.getByRole("alert")).toHaveTextContent("how to stop these emails");
    expect(open).not.toHaveBeenCalled();

    type("Email", "Hi Sam,\n\nHello.\n\n[your name]\n\nReply “stop” and I won’t email again.");
    await press("Open in Gmail");
    const url = new URL(open.mock.calls[0][0]);
    expect(url.searchParams.get("to")).toBe("coffeeco@example.test");
    expect(url.searchParams.get("body")).toContain("Alex");
    expect(api.logSales).not.toHaveBeenCalled();

    await press("I’ve sent it");
    expect(api.logSales).toHaveBeenCalledExactlyOnceWith("Coffee Co", "email", "", expect.any(Function));
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(next().getByText("Follow up, Sun 24 Jan")).toBeInTheDocument();
  });

  it("asks where the address came from when nobody has said, and saves it", async () => {
    await record({ ...COFFEE, emailSource: "" });
    await press("Write email");
    type("Email", "Hi. Reply stop and I won’t email again.");
    await press("Open in Gmail");
    expect(screen.getByRole("alert")).toHaveTextContent("Say where you found their email first.");
    expect(open).not.toHaveBeenCalled();
    type("Where did you find their email?", "Contact page");
    await press("Open in Gmail");
    expect(open).toHaveBeenCalledTimes(1);
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Coffee Co", { emailSource: "Contact page" }, expect.any(Function), { emailSource: "" });
    expect(screen.getByRole("button", { name: "I’ve sent it" })).toBeInTheDocument();
  });

  it("copies an answer and opens the emails with them, rather than starting a new one", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await record(ART);
    await press("Reply");
    expect(screen.queryByLabelText("Subject")).toBeNull();
    type("Email", "Within a week. Reply stop and I won’t email again.");
    await press("Copy and open Gmail");
    expect(writeText).toHaveBeenCalledWith("Within a week. Reply stop and I won’t email again.");
    expect(open.mock.calls[0][0]).toContain("#search/");
    expect(screen.getByRole("button", { name: "I’ve sent it" })).toBeInTheDocument();
  });

  it("shows what Gmail had already logged once, not twice", async () => {
    const read = salesEntry("reply", at("2027-01-19"), { personId: "Art Club", note: "Asked about payouts" });
    await record(ART, { log: [read] });
    api.logSales.mockResolvedValue({ entry: read, person: ART });
    await press("They replied");
    expect(screen.getAllByRole("button", { name: /^Remove: They replied/ })).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: "History" })).getByText("Gmail")).toBeInTheDocument();
  });

  it("never makes a link of the address: writing goes through the checks", async () => {
    await record(COFFEE);
    expect(screen.getByText(COFFEE.email)).toBeInTheDocument();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});

describe("a reminder", () => {
  it("is set, shown, and taken off", async () => {
    await record(LATER);
    await press("Set a reminder");
    expect(screen.getByLabelText("Remind us on")).toHaveFocus();
    await press("Save reminder");
    expect(screen.getByLabelText("Remind us on")).toHaveAccessibleDescription("Choose today or a later date.");
    type("Remind us on", "2027-01-29");
    type("To do what (optional)", "Send the venue list.");
    await press("Save reminder");
    expect(api.updateSalesPerson).toHaveBeenLastCalledWith("Quiet Bar", { nextDate: "2027-01-29", nextStep: "Send the venue list." }, expect.any(Function), { nextDate: null, nextStep: "" });
    expect(next().getByText("Reminder: Fri 29 Jan. Send the venue list.")).toBeInTheDocument();
    expect(next().getByRole("heading")).toHaveFocus();
    await press("Remove reminder");
    expect(api.updateSalesPerson.mock.lastCall?.[1]).toEqual({ nextDate: null, nextStep: "" });
    expect(screen.getByRole("button", { name: "Set a reminder" })).toBeInTheDocument();
  });

  it("isn't offered for someone closed, who says why instead", async () => {
    await record({ ...LATER, stage: "closed", closeReason: "not_now", askAgainOn: "2027-04-06" });
    expect(screen.getByText("Not now. Ask again Tue 6 Apr.")).toBeInTheDocument();
    expect(next().getByText("Nothing to do next.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set a reminder" })).toBeNull();
  });
});

describe("history", () => {
  it("mixes what was logged with the moves, newest first, and removes only what was logged", async () => {
    const email = salesEntry("email", at("2027-01-04"), { personId: "Art Club", by: "Alex Kim", note: "First line\nSecond line" });
    api.deleteSalesLog.mockResolvedValue(undefined);
    await record(ART, {
      log: [email],
      moves: [
        { id: "m1", track: "host", stage: "contacted", step: "", closeReason: "", closeNote: "", at: at("2027-01-04"), by: "Alex Kim" },
        { id: "m2", track: "host", stage: "closed", step: "", closeReason: "price", closeNote: "", at: at("2027-01-06"), by: "Morgan Shaw" },
        { id: "m3", track: "host", stage: "talking", step: "", closeReason: "", closeNote: "", at: at("2027-01-19"), by: null },
      ],
    });
    const list = () => within(screen.getByRole("region", { name: "History" })).queryAllByRole("listitem").map((item) => item.querySelector("p")?.textContent);
    expect(list()).toEqual(["Moved to Talking Gmail", "Marked as closed: Price Morgan Shaw", "Moved to Contacted Alex Kim", "We emailed Alex Kim"]);
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(1);
    history = { ...history, log: [] };
    await press("Remove: We emailed, Mon 4 Jan");
    expect(api.deleteSalesLog).toHaveBeenCalledWith(email.id, expect.any(Function));
    expect(list()).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "History" })).toHaveFocus();
  });

  it("can't load without taking the rest of the record with it", async () => {
    api.getSalesRecord.mockRejectedValueOnce(new Error("offline"));
    await record(ART);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load their history. Try again.");
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    await press("Try again");
    expect(screen.getByText("Nothing yet.")).toBeInTheDocument();
  });
});

describe("details", () => {
  const save = () => press("Save");

  it("sends only what was changed, with what it said before", async () => {
    await record(ART);
    await press("Edit details");
    await settle();
    expect(screen.getByLabelText("Business")).toHaveFocus();
    type("Expected tickets", "120");
    type("Usual ticket price", "50");
    expect(screen.getByText("Worth A$420 to us in booking fees.")).toBeInTheDocument();
    type("Usual ticket price", "0");
    expect(screen.getByText("Free tickets have no booking fee.")).toBeInTheDocument();
    type("Usual ticket price", "1,200.50");
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledWith(
      "Art Club",
      { expectedTickets: 120, ticketPriceCents: 120_050 },
      expect.any(Function),
      { expectedTickets: null, ticketPriceCents: null },
    );
    expect(screen.getByRole("button", { name: "Edit details" })).toHaveFocus();
    expect(screen.getByText("120 tickets at A$1,200.50")).toBeInTheDocument();
  });

  it("checks amounts here, and keeps what was typed", async () => {
    await record(ART);
    await press("Edit details");
    await settle();
    type("Expected tickets", "lots");
    await save();
    expect(screen.getByLabelText("Expected tickets")).toHaveAccessibleDescription("Enter a whole number, like 120.");
    expect(screen.getByLabelText("Expected tickets")).toHaveFocus();
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
  });

  it("shows a refused address beside the field, with what was typed", async () => {
    api.updateSalesPerson.mockRejectedValue(new ApiError(409, "Taken", { email: "Someone with this email is already in the tracker." }));
    await record(ART);
    await press("Edit details");
    type("Email", "x@example.test");
    await save();
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Someone with this email is already in the tracker.");
    expect(screen.getByLabelText("Email")).toHaveValue("x@example.test");
  });

  it("says where they'll go on another track, and changes its fields", async () => {
    await record({ ...ART, step: "listed" });
    await press("Edit details");
    type("Track", "venue");
    expect(screen.getByText("They’ll move to Talking in Venues.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Expected tickets")).toBeNull();
    type("Value", "2,500");
    await save();
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ track: "venue", valueCents: 250_000 });
  });

  it("shows someone else's change, and saves over it only on a second press", async () => {
    await record(ART);
    await press("Edit details");
    type("Notes", "Mine");
    person = { ...ART, notes: "Theirs", phone: "0400 000 000" };
    api.updateSalesPerson.mockRejectedValueOnce(new ApiError(409, "x", undefined, { code: "person_changed" }));
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed them just now. Check what’s here, then save again.");
    expect(screen.getByText("Someone else changed this to “Theirs” just now. Save again to keep yours.")).toBeInTheDocument();
    expect(screen.getByLabelText("Notes")).toHaveValue("Mine");
    // What wasn't touched is up to date.
    expect(screen.getByLabelText("Phone")).toHaveValue("0400 000 000");
    await save();
    expect(api.updateSalesPerson).toHaveBeenLastCalledWith("Art Club", { notes: "Mine" }, expect.any(Function), { notes: "Theirs" });
  });

  it("says so before saving over a change that came in while typing", async () => {
    await record(ART);
    await press("Edit details");
    type("Notes", "Mine");
    // A note logged here loads their record again, with someone else's change in it.
    person = { ...ART, notes: "Theirs" };
    type("Add a note (optional)", "Runs Fridays");
    await press("Just a note");
    await save();
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed them just now.");
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Art Club", { notes: "Mine" }, expect.any(Function), { notes: "Theirs" });
  });

  it("marks someone who asked us to stop, and every way to write to them goes", async () => {
    await record(ART);
    await press("Edit details");
    fireEvent.click(screen.getByLabelText("They asked us not to contact them"));
    await save();
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ doNotContact: true });
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    for (const name of ["Reply", "Write email", "I called", "I messaged", "We met"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("deletes only on the second press", async () => {
    api.deleteSalesPerson.mockResolvedValue(undefined);
    await record(ART);
    await press("Edit details");
    await press("Delete");
    expect(api.deleteSalesPerson).not.toHaveBeenCalled();
    await press("Press again to delete them and their history");
    expect(api.deleteSalesPerson).toHaveBeenCalledWith("Art Club", expect.any(Function));
    expect(screen.getByText("Deleted.")).toBeInTheDocument();
    expect(screen.queryByText("Art Club")).toBeNull();
  });

  it("links only what's plainly a website or a handle", () => {
    expect(linkHref("https://art.test/a?b=1")).toBe("https://art.test/a?b=1");
    expect(linkHref("art.test/events")).toBe("https://art.test/events");
    expect(linkHref("@artclub")).toBe("https://www.instagram.com/artclub");
    for (const text of ["javascript:alert(1)", "data:text/html,x", "ask Sam", "//evil.test", ""]) expect(linkHref(text)).toBeNull();
  });
});

describe("their Sheltüh account", () => {
  const ACCOUNT: SalesAccount = { name: "Art Club Events", approved: true, liveEvents: 2, ticketsSold: 64, nextEventOn: "2027-03-13" };
  const account = () => within(screen.getByRole("region", { name: "Sheltüh account" }));

  it("is searched for by who they are, among approved organisers, and linked in one press", async () => {
    adminListOrganisers.mockResolvedValue({ items: [{ organiserId: "o1", displayName: "Art Club Events", contactEmail: "hi@art.test" }], nextCursor: null });
    await record(ART);
    await press("Link their account");
    expect(screen.getByRole("searchbox", { name: "Find an organiser" })).toHaveValue("Art Club");
    await act(async () => void (await new Promise((done) => setTimeout(done, 350))));
    expect(adminListOrganisers).toHaveBeenCalledWith({ status: "approved", q: "Art Club", limit: 5 }, expect.any(Function));
    await press("Art Club Events hi@art.test");
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Art Club", { organiserId: "o1" }, expect.any(Function), { organiserId: null });
  });

  it("shows totals and where to find them, and can be unlinked", async () => {
    await record({ ...ART, organiserId: "o1", account: ACCOUNT });
    expect(account().getByText("2 live events · 64 tickets sold")).toBeInTheDocument();
    expect(account().getByText("Next event Sat 13 Mar")).toBeInTheDocument();
    expect(account().getByRole("link", { name: "Open organiser" })).toHaveAttribute("href", "/admin/organisers?status=approved&q=Art+Club+Events");
    await press("Unlink");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ organiserId: null });
  });

  it("says when it's closed, and isn't there for sponsors or funding", async () => {
    await record({ ...ART, organiserId: "o1", account: { ...ACCOUNT, approved: false } });
    expect(account().getByText("This account is closed.")).toBeInTheDocument();
    cleanup();
    await record(COFFEE);
    expect(screen.queryByRole("region", { name: "Sheltüh account" })).toBeNull();
  });
});
