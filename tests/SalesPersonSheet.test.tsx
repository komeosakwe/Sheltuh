// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkHref, phoneHref } from "@/components/admin/sales/sales-text";
import { ApiError } from "@/lib/api/client";
import type { SalesAccount, SalesCard, SalesRecord } from "@/lib/sales";
import { fakeAuthValue } from "./test-utils/fakeAuth";
import { salesEntry } from "./test-utils/sales";
import { at, crmOf, logged, NOW, press, replied, settle, showSales, someone, stubBrowser, toast, tried, type } from "./test-utils/sales-page";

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
let history: Pick<SalesRecord, "log" | "moves" | "marks">;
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
  history = { log: [], moves: [], marks: [], ...with_ };
  api.getSalesCrm.mockImplementation(async () => crmOf([person]));
  await showSales("?view=list");
  await press(who.org);
}
const next = () => within(screen.getByRole("region", { name: "Next" }));

describe("writing to someone", () => {
  it("opens Gmail only once the gaps are filled and there's a way to stop, then records it when they say it's sent", async () => {
    await record(COFFEE);
    await press("Write email");
    expect(next().getByRole("heading")).toHaveFocus();
    await press("Open in Gmail");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Fill in or delete the parts in [brackets] first.");
    expect(screen.getByLabelText("Email")).toHaveFocus();
    expect(open).not.toHaveBeenCalled();

    type("Email", "Hi Sam,\n\nHello.\n\n[your name]");
    await press("Open in Gmail");
    expect(screen.getByLabelText("Your name, for the sign-off")).toHaveFocus();
    type("Your name, for the sign-off", "Alex");
    await press("Open in Gmail");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(/how to stop these emails/);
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
    expect(screen.getByLabelText("Where did you find their email?")).toHaveAccessibleDescription("Say where you found their email first.");
    expect(screen.getByLabelText("Where did you find their email?")).toHaveFocus();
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
    expect(screen.getByRole("button", { name: "I’ve sent it" })).toHaveFocus();
  });

  it("shows what Gmail had already logged once, not twice", async () => {
    const read = salesEntry("reply", at("2027-01-19"), { personId: "Art Club", note: "Asked about payouts", emailKey: "k1" });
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

describe("an email started before they replied", () => {
  const body = () => screen.getByLabelText("Email");
  const answered = (day: string) => ({ ...COFFEE, stage: "talking" as const, activity: { ...COFFEE.activity, ...replied(day, "Tell me more") } });
  const EARLIER = "Use your earlier draft";

  it("isn't what answers them, and is there to go back to", async () => {
    await record(COFFEE);
    await press("Write email");
    type("Email", "Our cold pitch");
    await press("Close");
    person = answered("2027-01-20");
    await press("Coffee Co");
    await press("Reply");
    expect(body()).toHaveDisplayValue(/\[your answer\]/);
    // Still offered after it's closed again, and after something else is typed.
    type("Email", "Thanks for writing");
    await press("Close");
    await press("Coffee Co");
    await press("Reply");
    expect(body()).toHaveValue("Thanks for writing");
    await press(EARLIER);
    expect(body()).toHaveValue("Our cold pitch");
    expect(body()).toHaveFocus();
    await press(EARLIER);
    expect(body()).toHaveValue("Thanks for writing");
  });

  it("makes way for the reply when that comes while it's open, with focus kept", async () => {
    await record({ ...LATER, activity: { ...LATER.activity, emails: 2 } });
    await press("Write email");
    type("Email", "Just following up");
    body().focus();
    person = { ...LATER, activity: { ...LATER.activity, ...replied("2027-01-20") } };
    person = { ...person, activity: { ...person.activity, emails: 2 } };
    await press("They replied");
    expect(body()).toHaveDisplayValue(/\[your answer\]/);
    expect(body()).toHaveFocus();
    await press(EARLIER);
    expect(body()).toHaveValue("Just following up");
  });

  it("isn't offered when nothing was typed, or once it was sent", async () => {
    await record(COFFEE);
    await press("Write email");
    person = answered("2027-01-19");
    await press("Close");
    await press("Coffee Co");
    await press("Reply");
    expect(screen.queryByRole("button", { name: EARLIER })).toBeNull();
    type("Email", "Hi. Reply stop and I won’t write.");
    type("Your name, for the sign-off", "Alex");
    await press("Copy and open Gmail");
    await press("Close");
    // Gmail has it, and they've answered.
    person = { ...person, activity: { ...person.activity, emails: 1, ...replied("2027-01-20") } };
    await press("Coffee Co");
    await press("Reply");
    expect(body()).toHaveDisplayValue(/\[your answer\]/);
    expect(screen.queryByRole("button", { name: EARLIER })).toBeNull();
  });

  it("started since then stays, whatever else is logged", async () => {
    await record(ART);
    await press("Reply");
    type("Email", "About payouts");
    await press("I called");
    expect(body()).toHaveValue("About payouts");
    await press("Close");
    await press("Art Club");
    await press("Write email");
    expect(body()).toHaveValue("About payouts");
    expect(screen.queryByRole("button", { name: EARLIER })).toBeNull();
  });
});

describe("someone with no email", () => {
  const due = { email: "", emailSource: "", stage: "contacted", activity: tried("2027-01-14") } as const;
  const say = "Then press what happened below.";

  it("is called when there's a phone", async () => {
    await record(someone("Loose Thread", { ...due, phone: "0400 000 333", link: "@loose" }));
    expect(next().getByRole("link", { name: "Call 0400 000 333" })).toHaveAttribute("href", "tel:0400000333");
    expect(next().getByText(say)).toBeInTheDocument();
    await press("Add email");
    await settle();
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("or their link is opened", async () => {
    await record(someone("Loose Thread", { ...due, phone: "ask at the bar", link: "@loose" }));
    expect(next().getByRole("link", { name: "Open their Instagram (opens in a new tab)" })).toHaveAttribute("href", "https://www.instagram.com/loose");
    expect(next().getByText(say)).toBeInTheDocument();
  });

  it("and with neither, an email is asked for", async () => {
    await record(someone("Loose Thread", due));
    expect(next().getAllByRole("button", { name: "Add email" })).toHaveLength(1);
    expect(next().queryByText(say)).toBeNull();
  });
});

describe("scheduling an email", () => {
  it("is a day instead of Gmail now: three weekdays in one press, or a date, then changed or taken off from their record", async () => {
    await record(COFFEE);
    await press("Write email");
    await press("Schedule for later");
    expect(screen.getByLabelText("Schedule for")).toHaveFocus();
    expect(screen.getByLabelText("Schedule for")).toHaveAccessibleDescription("Nothing is sent. On that day they’ll be in Today with an email ready.");
    await press("Schedule email");
    expect(screen.getByLabelText("Schedule for")).toHaveAccessibleDescription(/^Choose a day after today\./);
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
    // Wednesday: Thursday, Friday, then Monday.
    for (const [name, day] of [["Thursday, Thu 21 Jan", "2027-01-21"], ["Monday, Mon 25 Jan", "2027-01-25"], ["Friday, Fri 22 Jan", "2027-01-22"]]) {
      await press(name);
      expect(screen.getByLabelText("Schedule for")).toHaveValue(day);
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    }
    await press("Schedule email");
    expect(api.updateSalesPerson).toHaveBeenLastCalledWith("Coffee Co", { nextDate: "2027-01-22", nextStep: "Send email" }, expect.any(Function), { nextDate: null, nextStep: "" });
    expect(open).not.toHaveBeenCalled();
    expect(next().getByText("Email scheduled for Fri 22 Jan.")).toBeInTheDocument();
    expect(screen.getByText("Email scheduled for Fri 22 Jan.", { selector: "[role=status]" })).toBeInTheDocument();
    expect(next().getByRole("heading")).toHaveFocus();
    // Not due yet: no orange button, and no "Done".
    expect(screen.queryByRole("button", { name: "Done with the reminder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set a reminder" })).toBeNull();

    await press("Change day for the email");
    expect(screen.getByLabelText("Schedule for")).toHaveValue("2027-01-22");
    type("Schedule for", "2027-02-03");
    await press("Schedule email");
    expect(api.updateSalesPerson.mock.lastCall?.[1]).toEqual({ nextDate: "2027-02-03", nextStep: "Send email" });
    expect(next().getByText("Email scheduled for Wed 3 Feb.")).toBeInTheDocument();

    await press("Unschedule");
    expect(api.updateSalesPerson.mock.lastCall?.[1]).toEqual({ nextDate: null, nextStep: "" });
    expect(next().getByRole("button", { name: "Write email" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set a reminder" })).toBeInTheDocument();
  });

  it("says what typed changes and a reminder become", async () => {
    await record({ ...LATER, nextDate: "2027-01-29", nextStep: "Send the venue list" });
    await press("Write email");
    type("Email", "Hi Sam,\n\nHello.\n\nAlex\n\nReply “stop” and I won’t email again.");
    await press("Schedule for later");
    expect(screen.getByLabelText("Schedule for")).toHaveAccessibleDescription(
      "Nothing is sent. On that day they’ll be in Today with an email ready. Your changes to this one are kept only while this page is open. This replaces the reminder for Fri 29 Jan.",
    );
    await press("Cancel");
    expect(screen.getByRole("button", { name: "Schedule for later" })).toBeInTheDocument();
  });

  it("on the day, is the step, with the email ready", async () => {
    await record({ ...LATER, nextDate: "2027-01-20", nextStep: "Send email" });
    expect(next().getByText("Email scheduled for today.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done with the reminder" })).toBeNull();
    await press("Send email");
    expect(screen.getByRole("button", { name: "Copy and open Gmail" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unschedule" })).toBeInTheDocument();
  });

  it("isn't offered for someone closed, even on the day to ask again", async () => {
    await record({ ...LATER, stage: "closed", closeReason: "not_now", askAgainOn: "2027-01-20" });
    await press("Write email");
    expect(screen.getByRole("button", { name: "Copy and open Gmail" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Schedule for later" })).toBeNull();
  });
});

describe("a reminder", () => {
  it("that's due is done in one press", async () => {
    await record({ ...LATER, nextDate: "2027-01-20", nextStep: "Send the venue list" });
    expect(next().getByText("Reminder: today. Send the venue list")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove reminder" })).toBeNull();
    await press("Done with the reminder");
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Quiet Bar", { nextDate: null, nextStep: "" }, expect.any(Function), { nextDate: "2027-01-20", nextStep: "Send the venue list" });
    expect(next().getByText("Follow up, Sat 23 Jan")).toBeInTheDocument();
    expect(next().getByRole("heading")).toHaveFocus();
  });

  it("has buttons for tomorrow, a week and a month", async () => {
    await record(LATER);
    await press("Set a reminder");
    for (const [name, day] of [["Tomorrow, Thu 21 Jan", "2027-01-21"], ["In 1 month, Sat 20 Feb", "2027-02-20"], ["In 1 week, Wed 27 Jan", "2027-01-27"]]) {
      await press(name);
      expect(screen.getByLabelText("Remind us on")).toHaveValue(day);
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    }
    await press("Save reminder");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ nextDate: "2027-01-27", nextStep: "" });
  });

  it("for after a funding deadline doesn't hide it", async () => {
    await record(someone("Arts Fund", { track: "funding", stage: "talking", deadline: "2027-01-24", nextDate: "2027-02-10", nextStep: "Ask again", activity: { ...tried("2027-01-19"), reached: "talking" } }));
    expect(next().getByText("Deadline coming up")).toBeInTheDocument();
    expect(next().getByText("Reminder: Wed 10 Feb. Ask again")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove reminder" })).toBeInTheDocument();
  });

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

describe("why someone's closed", () => {
  const NOT_NOW = { ...LATER, stage: "closed", closeReason: "not_now", askAgainOn: "2027-04-06" } as const;

  it("can be put right without opening them again", async () => {
    await record(NOT_NOW);
    await press("Change why they’re closed");
    const sheet = within(screen.getByRole("dialog", { name: "Why is Quiet Bar closed?" }));
    expect(sheet.getByRole("radio", { name: "Not now" })).toBeChecked();
    expect(sheet.getByLabelText("Ask again on")).toHaveValue("2027-04-06");
    expect(sheet.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(sheet.getByRole("radio", { name: "Price" }));
    await press("Save");
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Quiet Bar", { closeReason: "price" }, expect.any(Function), { closeReason: "not_now" });
    expect(within(screen.getByRole("dialog", { name: "Quiet Bar" })).getByText("Price")).toBeInTheDocument();
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("is reached from Move too, and its day changed", async () => {
    await record(NOT_NOW);
    await press("Move");
    await press("Closed, now Change why");
    await press("In 1 month, Sat 20 Feb");
    await press("Save");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ closeReason: "not_now", askAgainOn: "2027-02-20" });
    expect(screen.getByText("Not now. Ask again Sat 20 Feb.")).toBeInTheDocument();
  });

  it("can be that they asked us to stop, which marks them too", async () => {
    await record(LATER);
    await press("Move");
    await press(/^Closed/);
    fireEvent.click(screen.getByRole("radio", { name: "They asked us to stop" }));
    await press("Mark as closed");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "closed", step: "", closeReason: "other", closeNote: "They asked us to stop", doNotContact: true });
    expect(screen.getByText("Quiet Bar marked as closed. We won’t contact them again.")).toBeInTheDocument();
    await press("Change why they’re closed");
    expect(screen.getByRole("radio", { name: "They asked us to stop" })).toBeChecked();
  });
});

describe("history", () => {
  it("shows when they were marked do not contact, and unmarked, with nothing to remove", async () => {
    const read = salesEntry("reply", at("2027-01-10"), { personId: "Art Club", emailKey: "k1" });
    await record(ART, {
      log: [read],
      marks: [
        { id: "k1", doNotContact: true, at: at("2027-01-10"), by: null },
        { id: "k2", doNotContact: false, at: at("2027-01-12"), by: "Morgan Shaw" },
        { id: "k3", doNotContact: true, at: at("2027-01-19"), by: "Kim Left" },
      ],
    });
    const list = within(screen.getByRole("region", { name: "History" })).getAllByRole("listitem");
    expect(list.map((item) => item.querySelector("p")?.textContent?.trim())).toEqual(["Marked do not contact Kim", "Can be contacted again Morgan", "Marked do not contact", "They replied Gmail"]);
    expect(within(list[0]).queryByRole("button")).toBeNull();
  });

  it("names the track when it changes, and says who only when it's known", async () => {
    const read = salesEntry("reply", at("2027-01-19"), { personId: "Art Club", emailKey: "k1" });
    const left = salesEntry("call", at("2027-01-10"), { personId: "Art Club" });
    const move = { step: "", closeReason: "", closeNote: "" } as const;
    await record(ART, {
      log: [left, read],
      moves: [
        { ...move, id: "m1", track: "venue", stage: "todo", at: at("2027-01-02"), by: "Morgan Shaw" },
        { ...move, id: "m2", track: "venue", stage: "contacted", at: at("2027-01-10"), by: null },
        { ...move, id: "m3", track: "host", stage: "contacted", at: at("2027-01-11"), by: "Kim Left" },
        { ...move, id: "m4", track: "host", stage: "talking", at: at("2027-01-19"), by: null },
        { ...move, id: "m5", track: "sponsor", stage: "talking", step: "proposal", at: at("2027-01-20"), by: "Alex Kim" },
      ],
    });
    const list = within(screen.getByRole("region", { name: "History" })).getAllByRole("listitem");
    expect(list.map((item) => item.querySelector("p")?.textContent?.trim())).toEqual([
      "Moved to Sponsors, Proposal sent Alex", "Moved to Talking Gmail", "They replied Gmail", "Moved to Hosts Kim", "Moved to Contacted", "We called", "Moved to Venues Morgan",
    ]);
  });

  it("mixes what was logged with the moves, newest first, and removes only what was logged", async () => {
    const email = salesEntry("email", at("2027-01-04"), { personId: "Art Club", by: "Alex Kim", note: "First line\nSecond line" });
    api.deleteSalesLog.mockResolvedValue(undefined);
    const read = salesEntry("reply", at("2027-01-19"), { personId: "Art Club", emailKey: "k1" });
    await record(ART, {
      log: [email, read],
      moves: [
        { id: "m1", track: "host", stage: "contacted", step: "", closeReason: "", closeNote: "", at: at("2027-01-04"), by: "Alex Kim" },
        { id: "m2", track: "host", stage: "closed", step: "", closeReason: "price", closeNote: "", at: at("2027-01-06"), by: "Morgan Shaw" },
        { id: "m3", track: "host", stage: "talking", step: "", closeReason: "", closeNote: "", at: at("2027-01-19"), by: null },
      ],
    });
    const list = () => within(screen.getByRole("region", { name: "History" })).queryAllByRole("listitem").map((item) => item.querySelector("p")?.textContent);
    expect(list()).toEqual(["Moved to Talking Gmail", "They replied Gmail", "Marked as closed: Price Morgan", "Moved to Contacted Alex", "We emailed Alex"]);
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(2);
    history = { ...history, log: [read] };
    await press("Remove: We emailed, Mon 4 Jan");
    expect(api.deleteSalesLog).not.toHaveBeenCalled();
    await press("Press again to remove: We emailed, Mon 4 Jan");
    expect(api.deleteSalesLog).toHaveBeenCalledWith(email.id, expect.any(Function));
    expect(list()).toHaveLength(4);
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

  it("says where they are around their event, and takes the day, name and link of the next one", async () => {
    await record(ART);
    const event = () => screen.getByRole("dialog").querySelector("[data-sales-event]")?.parentElement;
    expect(event()).toHaveTextContent("Their event: No date knownAdd their next event’s date in Details.");
    await press("Edit details");
    await settle();
    type("Next event date", "2027-02-01");
    type("Event name", "Summer show");
    type("Event link", "artclub.test/summer");
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledWith(
      "Art Club",
      { eventOn: "2027-02-01", eventName: "Summer show", eventLink: "artclub.test/summer" },
      expect.any(Function),
      { eventOn: null, eventName: "", eventLink: "" },
    );
    expect(event()).toHaveTextContent("Their event: Event soonSummer show, Mon 1 Feb, in 12 days");
    expect(screen.getByText("Next event").nextElementSibling).toHaveTextContent("Summer show, Mon 1 Feb");
    expect(screen.getByRole("link", { name: /artclub\.test\/summer/ })).toHaveAttribute("href", "https://artclub.test/summer");
  });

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
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed Notes just now. Check what’s here, then save again.");
    expect(screen.getByLabelText("Notes")).toHaveFocus();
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
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed Notes just now.");
    expect(screen.getByLabelText("Notes")).toHaveFocus();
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

  it("names every field someone else changed, and goes to the first", async () => {
    await record(ART);
    await press("Edit details");
    type("Notes", "Mine");
    type("Phone", "0400 000 111");
    person = { ...ART, notes: "Theirs", phone: "0400 000 000" };
    api.updateSalesPerson.mockRejectedValueOnce(new ApiError(409, "x", undefined, { code: "person_changed" }));
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed Phone and Notes just now.");
    expect(screen.getByLabelText("Phone")).toHaveFocus();
  });

  it("someone whose owner isn't an admin any more has no owner", async () => {
    await record({ ...ART, ownerId: "gone" });
    expect(screen.getByRole("dialog")).toHaveTextContent("Sam Lee · Hosts · No owner");
    await press("Edit details");
    expect(screen.getByLabelText("Owner")).toHaveDisplayValue("No owner");
    type("Owner", "me");
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Art Club", { ownerId: "me" }, expect.any(Function), { ownerId: "gone" });
  });

  it("notes the board has only the start of can't be changed until they're whole", async () => {
    let load: (value: unknown) => void = () => {};
    const loading = new Promise((done) => (load = done));
    api.getSalesRecord.mockImplementation(() => loading);
    await record({ ...ART, notes: "The start", notesCut: true });
    expect(screen.getByText("The start…")).toBeInTheDocument();
    await press("Edit details");
    expect(screen.getByLabelText("Notes")).toBeDisabled();
    // Anything else can be saved meanwhile, without touching them.
    type("Phone", "0400 000 111");
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledExactlyOnceWith("Art Club", { phone: "0400 000 111" }, expect.any(Function), { phone: "" });
    await press("Edit details");
    expect(screen.getByLabelText("Notes")).toBeDisabled();
    await act(async () => load({ person: { ...ART, phone: "0400 000 111", notes: "The start and the end" }, ...history }));
    expect(screen.getByLabelText("Notes")).toHaveValue("The start and the end");
    expect(screen.getByLabelText("Notes")).toBeEnabled();
    type("Notes", "The start and the end, and more");
    await save();
    expect(api.updateSalesPerson).toHaveBeenLastCalledWith("Art Club", { notes: "The start and the end, and more" }, expect.any(Function), { notes: "The start and the end" });
  });

  it("notes can't be changed at all when their record doesn't load", async () => {
    api.getSalesRecord.mockRejectedValueOnce(new Error("offline"));
    await record({ ...ART, notes: "The start", notesCut: true });
    await press("Edit details");
    expect(screen.getByLabelText("Notes")).toBeDisabled();
  });

  it("says on the phone field that the number asked us to stop", async () => {
    await record(ART);
    await press("Edit details");
    await settle();
    type("Phone", "0400 000 111");
    api.updateSalesPerson.mockRejectedValueOnce(new ApiError(409, "They asked us not to contact them.", { phone: "They asked us not to contact them." }));
    await save();
    expect(screen.getByLabelText("Phone")).toHaveAccessibleDescription("They asked us not to contact them.");
    expect(screen.getByLabelText("Phone")).toHaveFocus();
    expect(screen.getByLabelText("Phone")).toHaveValue("0400 000 111");
  });

  it("takes the mark off only as someone who saw it", async () => {
    await record({ ...ART, doNotContact: true });
    await press("Edit details");
    fireEvent.click(screen.getByLabelText("They asked us not to contact them"));
    await save();
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Art Club", { doNotContact: false }, expect.any(Function), { doNotContact: true });
  });

  it("deletes only on the second press", async () => {
    api.deleteSalesPerson.mockResolvedValue(undefined);
    await record(ART);
    await press("Edit details");
    await press("Delete");
    expect(api.deleteSalesPerson).not.toHaveBeenCalled();
    await press("Press again to delete them and their history");
    expect(api.deleteSalesPerson).toHaveBeenCalledWith("Art Club", expect.any(Function));
    await toast("Deleted.");
    expect(screen.queryByText("Art Club")).toBeNull();
  });

  it("for the sales role, offers marking do not contact on anyone, but unmarking and Delete only on someone it added (the API refuses the rest)", async () => {
    const SALES = fakeAuthValue({ userId: "me", isSales: true });
    const open = async (who: SalesCard) => {
      cleanup();
      person = who;
      history = { log: [], moves: [], marks: [] };
      api.getSalesCrm.mockImplementation(async () => crmOf([person]));
      await showSales("?view=list", SALES);
      await press(who.org);
    };
    /** "They asked us to stop" in What happened, the checkbox and Delete in Details, and the reason in Move. */
    const offered = async () => {
      const inWhatHappened = screen.queryByRole("button", { name: "They asked us to stop" }) !== null;
      await press("Edit details");
      const inDetails = [screen.queryByLabelText("They asked us not to contact them") !== null, screen.queryByRole("button", { name: "Delete" }) !== null];
      await press("Cancel");
      await press("Move");
      await press(/^Closed/);
      const inMove = screen.queryByRole("radio", { name: "They asked us to stop" }) !== null;
      return [inWhatHappened, ...inDetails, inMove];
    };
    /** Whether the checkbox to take the mark off, and Delete, are there for someone marked. */
    const unmarkable = async () => {
      await press("Edit details");
      return [screen.queryByLabelText("They asked us not to contact them") !== null, screen.queryByRole("button", { name: "Delete" }) !== null];
    };
    const MARKED = { ...LATER, doNotContact: true };
    for (const createdBy of ["other", null, undefined]) {
      await open({ ...LATER, createdBy });
      expect([createdBy, await offered()]).toEqual([createdBy, [true, true, false, true]]);
      await open({ ...MARKED, createdBy });
      expect([createdBy, await unmarkable()]).toEqual([createdBy, [false, false]]);
    }
    await open({ ...LATER, createdBy: "me" });
    expect(await offered()).toEqual([true, true, true, true]);
    await open({ ...MARKED, createdBy: "me" });
    expect(await unmarkable()).toEqual([true, true]);
    // An admin has them all on anyone.
    cleanup();
    await record({ ...LATER, createdBy: "other" });
    expect(await offered()).toEqual([true, true, true, true]);
    cleanup();
    await record({ ...MARKED, createdBy: "other" });
    expect(await unmarkable()).toEqual([true, true]);
  });

  it("links only what's plainly a website or a handle", () => {
    expect(linkHref("https://art.test/a?b=1")).toBe("https://art.test/a?b=1");
    expect(linkHref("art.test/events")).toBe("https://art.test/events");
    expect(linkHref("@artclub")).toBe("https://www.instagram.com/artclub");
    expect(phoneHref("+61 (0)400 000-000")).toBe("tel:+610400000000");
    expect(phoneHref("ask at the bar")).toBeNull();
    for (const text of ["javascript:alert(1)", "data:text/html,x", "ask Sam", "//evil.test", ""]) expect(linkHref(text)).toBeNull();
  });
});

describe("their Sheltüh account", () => {
  const ACCOUNT: SalesAccount = { name: "Art Club Events", approved: true, liveEvents: 2, ticketsSold: 64, nextEventOn: "2027-03-13", lastEventOn: null };
  const account = () => within(screen.getByRole("region", { name: "Sheltüh account" }));

  it("is searched for by who they are, among approved organisers, and linked in one press", async () => {
    adminListOrganisers.mockResolvedValue({ items: [{ organiserId: "o1", displayName: "Art Club Events", contactEmail: "hi@art.test" }], nextCursor: null });
    await record(ART);
    await press("Link their account");
    expect(screen.getByRole("searchbox", { name: "Find an organiser" })).toHaveValue("Art Club");
    await act(async () => void (await new Promise((done) => setTimeout(done, 350))));
    expect(adminListOrganisers).toHaveBeenCalledWith({ status: "approved", q: "Art Club", limit: 5 }, expect.any(Function));
    await press("Clear search");
    expect(screen.getByRole("searchbox", { name: "Find an organiser" })).toHaveValue("");
    expect(screen.getByRole("searchbox", { name: "Find an organiser" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    await press("Cancel");
    expect(screen.getByRole("button", { name: "Link their account" })).toHaveFocus();
    await press("Link their account");
    await act(async () => void (await new Promise((done) => setTimeout(done, 350))));
    await press("Art Club Events hi@art.test");
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Art Club", { organiserId: "o1" }, expect.any(Function), { organiserId: null });
  });

  it("shows totals and where to find them, and can be unlinked", async () => {
    await record({ ...ART, organiserId: "o1", account: ACCOUNT });
    expect(account().getByText("2 live events · 64 tickets sold")).toBeInTheDocument();
    expect(account().getByText("Next event Sat 13 Mar")).toBeInTheDocument();
    expect(account().getByRole("link", { name: "Open organiser (opens in a new tab)" })).toHaveAttribute("href", "/admin/organisers?status=approved&q=Art+Club+Events");
    // Away from what may be half-typed here.
    expect(account().getByRole("link", { name: /^Open organiser/ })).toHaveAttribute("target", "_blank");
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
