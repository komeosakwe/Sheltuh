import { describe, expect, it } from "vitest";
import { calculateBookingFeeCents } from "@/lib/fees";
import {
  boardColumns,
  canScheduleEmail,
  columnLabel,
  columnOf,
  columnOnTrack,
  EMAIL_STEP,
  eventCycle,
  eventOrder,
  hasGap,
  isScheduledEmail,
  newToday,
  parsePastedPeople,
  personValueCents,
  placeOf,
  SALES_TRACKS,
  salesDay,
  salesNumbers,
  shareOf,
  stepFor,
  suggestedMove,
  todayQueue,
  TRACK_COLUMNS,
  type SalesAccount,
  type SalesCard,
} from "@/lib/sales";
import { nextWeekdays } from "@/components/admin/sales/SalesSchedule";
import { eventText, nextText, needText, reminderText } from "@/components/admin/sales/sales-text";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { salesCard, salesPerson } from "./test-utils/sales";

const person = salesPerson;

describe("pasted people", () => {
  it("reads names, emails and links from commas or a spreadsheet, dropping headings and repeats", () => {
    const text = "Business\tName\tEmail\nNight Market\tSam Lee\tSam@Night.test\tnight.test/events\nCoffee Co, hi@coffee.test\nCoffee again, hi@coffee.test\n\n@artclub\n";
    expect(parsePastedPeople(text)).toEqual([
      { org: "Night Market", name: "Sam Lee", email: "sam@night.test", link: "night.test/events" },
      { org: "Coffee Co", name: "", email: "hi@coffee.test", link: "" },
      { org: "@artclub", name: "", email: "", link: "@artclub" },
    ]);
  });
});

const history = (emails = 0, replied = false) => ({ emails, replied });

describe("emails", () => {
  it("starts with a gap to fill, the current fee and how to stop", () => {
    const email = salesEmail(person(), history(), "Alex");
    expect(email.body).toMatch(/^Hi Sam,/);
    expect(email.body).toContain("6% + A$0.50");
    expect(email.body).toContain("Alex\nSheltüh");
    expect(email.body.endsWith(STOP_LINE)).toBe(true);
    expect(hasGap(email.body)).toBe(true);
    for (const track of SALES_TRACKS) expect(salesEmail(person({ track }), history(), "Alex").body.endsWith(STOP_LINE)).toBe(true);
  });

  it("follows up without the pitch, then says it's the last one", () => {
    expect(salesEmail(person(), history(1), "Alex").body).toContain("since I wrote");
    expect(hasGap(salesEmail(person(), history(2), "Alex").body)).toBe(false);
    // Asking again on the day they said isn't the last email.
    expect(salesEmail(person({ stage: "closed", closeReason: "not_now" }), history(3), "Alex").body).toContain("since I wrote");
    expect(salesEmail(person(), history(3, true), "Alex").body).toContain("[your answer]");
  });

  it("finds the earlier emails for a follow-up or a reply", () => {
    expect(hasConversation(history())).toBe(false);
    expect(hasConversation(history(1))).toBe(true);
    expect(hasConversation(history(0, true))).toBe(true);
    expect(decodeURIComponent(gmailSearchUrl("sam+a@night.test"))).toBe("https://mail.google.com/mail/#search/from:sam+a@night.test OR to:sam+a@night.test");
  });

  it("opens Gmail with the email filled in", () => {
    const url = new URL(gmailComposeUrl("sam@night.test", { subject: "Hi & hello", body: "One\nTwo" }));
    expect(url.origin).toBe("https://mail.google.com");
    expect([url.searchParams.get("to"), url.searchParams.get("su"), url.searchParams.get("body")]).toEqual(["sam@night.test", "Hi & hello", "One\nTwo"]);
  });
});

const TODAY = "2027-01-20";
const day = (date: string) => `${date}T01:00:00.000Z`;
/** Someone contacted on these days and quiet since. */
const tried = (...days: string[]) => ({ tries: days.length, emails: days.length, contactedAt: day(days[0]), lastTryAt: day(days[days.length - 1]), reached: "contacted" as const });
const replied = (date: string, note = "") => ({ replied: true, latest: { kind: "reply" as const, note, at: day(date) } });
const account = (extra: Partial<SalesAccount> = {}): SalesAccount => ({ name: "Night Market", approved: true, liveEvents: 0, ticketsSold: 0, nextEventOn: null, lastEventOn: null, ...extra });

describe("eventCycle", () => {
  const cycle = (extra: Parameters<typeof salesCard>[0]) => eventCycle(salesCard(extra), TODAY);

  it.each([
    ["2027-01-20", "on", 0],
    ["2027-01-26", "on", 6],
    ["2027-01-27", "soon", 7],
    ["2027-02-10", "soon", 21],
    ["2027-02-11", "later", 22],
    ["2027-01-19", "recent", -1],
    ["2027-01-06", "recent", -14],
    ["2027-01-05", "none", null],
  ] as const)("a day we were told, %s, is %s", (eventOn, timing, days) => {
    expect(cycle({ eventOn, eventName: "Summer market" })).toMatchObject(
      timing === "none" ? { timing, on: null, days, from: null, name: "" } : { timing, on: eventOn, days, from: "record", name: "Summer market" },
    );
  });

  it("is unknown with no day and no account", () => {
    expect(cycle({})).toEqual({ timing: "none", on: null, days: null, from: null, name: "" });
    expect(eventOrder(salesCard(), TODAY)).toBe(1000);
  });

  it("reads their account's published events, and one that's started and is still live is on now", () => {
    expect(cycle({ account: account({ nextEventOn: "2027-02-01" }) })).toMatchObject({ timing: "soon", days: 12, from: "account" });
    expect(cycle({ account: account({ nextEventOn: "2027-01-18" }) })).toMatchObject({ timing: "on", days: 0, on: "2027-01-18" });
    expect(cycle({ account: account({ lastEventOn: "2027-01-17" }) })).toMatchObject({ timing: "recent", days: -3, from: "account" });
    // One that ended earlier today.
    expect(cycle({ account: account({ lastEventOn: TODAY }) })).toMatchObject({ timing: "recent", days: 0 });
    expect(cycle({ account: account({ lastEventOn: "2026-11-01" }) }).timing).toBe("none");
  });

  it("goes by whichever is nearer, and by one coming up before one just been", () => {
    expect(cycle({ eventOn: "2027-03-01", account: account({ nextEventOn: "2027-01-25" }) })).toMatchObject({ timing: "on", from: "account" });
    expect(cycle({ eventOn: "2027-01-23", eventName: "Pop-up", account: account({ nextEventOn: "2027-01-25" }) })).toMatchObject({ timing: "on", from: "record", name: "Pop-up" });
    expect(cycle({ eventOn: "2027-01-18", account: account({ nextEventOn: "2027-02-08" }) })).toMatchObject({ timing: "soon", from: "account" });
    // One further off doesn't hide the one they've just had.
    expect(cycle({ eventOn: "2027-01-18", account: account({ nextEventOn: "2027-05-01" }) })).toMatchObject({ timing: "recent", from: "record" });
    expect(cycle({ eventOn: "2027-01-02", account: account({ nextEventOn: "2027-05-01" }) })).toMatchObject({ timing: "later", on: "2027-05-01" });
  });

  it("a closed account's events don't count", () => {
    expect(cycle({ account: account({ approved: false, nextEventOn: "2027-01-25" }) }).timing).toBe("none");
  });

  it("orders the soonest coming up first, then the latest just been, then everyone else", () => {
    const order = (eventOn: string | null) => eventOrder(salesCard({ eventOn }), TODAY);
    const days = ["2027-01-20", "2027-01-27", "2027-02-10", "2027-01-19", "2027-01-06", "2027-02-11", null];
    expect(days.map(order)).toEqual([0, 7, 21, 101, 114, 1000, 1000]);
  });

  it("is said in words", () => {
    const said = (extra: Parameters<typeof salesCard>[0]) => eventText(cycle(extra), TODAY);
    expect(said({ eventOn: "2027-02-01", eventName: "Summer market" })).toBe("Summer market, Mon 1 Feb, in 12 days");
    expect(said({ eventOn: "2027-01-21" })).toBe("Thu 21 Jan, tomorrow");
    expect(said({ eventOn: TODAY })).toBe("Wed 20 Jan, today");
    expect(said({ eventOn: "2027-01-19" })).toBe("Tue 19 Jan, yesterday");
    expect(said({ eventOn: "2027-01-10" })).toBe("Sun 10 Jan, 10 days ago");
    expect(said({ account: account({ nextEventOn: "2027-01-18" }) })).toBe("Started Mon 18 Jan, on now");
    expect(said({})).toBe("");
  });
});

describe("columns", () => {
  it("every column goes to a stage and step, and back", () => {
    for (const track of SALES_TRACKS) {
      for (const { key } of TRACK_COLUMNS[track]) {
        expect(columnOf(placeOf(key))).toBe(key);
        expect(columnOnTrack(key, track)).toBe(key);
      }
      expect(TRACK_COLUMNS[track].map(({ key }) => key)).toContain("talking");
    }
    expect(columnOf(placeOf("closed"))).toBe("closed");
  });

  it("keeps someone's column on another track, or puts them in Talking", () => {
    expect([columnOnTrack("contacted", "venue"), columnOnTrack("listed", "venue"), columnOnTrack("won", "funding"), columnOnTrack("closed", "sponsor")]).toEqual([
      "contacted", "talking", "won", "closed",
    ]);
    expect([columnLabel("host", "won"), columnLabel("funding", "won"), columnLabel("venue", "closed")]).toEqual(["Selling", "Funded", "Closed"]);
  });
});

describe("personValueCents", () => {
  it("works a host out from the booking fee, and reads the rest", () => {
    const host = { expectedTickets: 120, ticketPriceCents: 5000, valueCents: 1 };
    expect(personValueCents(person(host))).toBe(120 * calculateBookingFeeCents(5000));
    expect(personValueCents(person({ ...host, ticketPriceCents: 0 }))).toBe(0);
    expect(personValueCents(person({ ...host, expectedTickets: null }))).toBeNull();
    expect(personValueCents(person({ ...host, ticketPriceCents: null }))).toBeNull();
    expect(personValueCents(person({ ...host, track: "venue" }))).toBe(1);
    expect(personValueCents(person({ track: "funding" }))).toBeNull();
  });
});

describe("stepFor", () => {
  const step = (extra: Parameters<typeof salesCard>[0], today = TODAY) => stepFor(salesCard(extra), today);

  it("starts with a first email, which is never late", () => {
    expect(step({})).toEqual({ action: "write", what: "Write email", why: "Not contacted yet", from: "2027-01-01", day: TODAY });
    expect(step({ email: "" })).toMatchObject({ action: "add-email", what: "Add email" });
    expect(step({ stage: "contacted" })).toMatchObject({ action: "write", why: "Nothing logged yet" });
  });

  it("follows up on day 4 and day 11, then stops", () => {
    const contacted = (...days: string[]) => step({ stage: "contacted", activity: tried(...days) });
    expect(contacted("2027-01-01")).toMatchObject({ action: "write", what: "Follow up", from: "2027-01-05", day: "2027-01-05" });
    expect(contacted("2027-01-01", "2027-01-05")).toMatchObject({ what: "Last follow-up", day: "2027-01-12" });
    // A late second try still leaves three days before the last.
    expect(contacted("2027-01-01", "2027-01-11")).toMatchObject({ day: "2027-01-14" });
    expect(contacted("2027-01-01", "2027-01-05", "2027-01-12")).toMatchObject({ action: "close", what: "Mark as closed", day: "2027-01-19" });
    // Someone we only call has no email to write.
    expect(step({ stage: "contacted", email: "", activity: tried("2027-01-01") })).toMatchObject({ action: "step", what: "Follow up" });
  });

  it("checks in after 7 days, 14 for Listed and Trial event, 28 for Applied", () => {
    const quiet = (extra: Partial<SalesCard>) => step({ stage: "talking", ...extra, activity: { ...tried("2027-01-01"), replied: true } });
    expect(quiet({})).toMatchObject({ what: "Check in", why: "Quiet 19 days", day: "2027-01-08" });
    expect(quiet({ step: "agreed" })!.day).toBe("2027-01-08");
    expect(quiet({ step: "listed" })!.day).toBe("2027-01-15");
    expect(quiet({ track: "venue", step: "visit" })!.day).toBe("2027-01-08");
    expect(quiet({ track: "venue", step: "trial" })!.day).toBe("2027-01-15");
    expect(quiet({ track: "sponsor", step: "proposal" })!.day).toBe("2027-01-08");
    expect(quiet({ track: "funding", step: "applied" })).toMatchObject({ day: "2027-01-29", why: "Quiet 28 days" });
  });

  it("counts a check-in from the later of the last contact and the last move", () => {
    const moved = (stageAt: string | null) => step({ stage: "talking", step: "agreed", activity: { ...tried("2027-01-04"), replied: true, stageAt } });
    expect(moved(null)).toMatchObject({ day: "2027-01-11", why: "Quiet 16 days" });
    expect(moved(day("2027-01-02"))).toMatchObject({ day: "2027-01-11" });
    expect(moved(day("2027-01-12"))).toMatchObject({ day: "2027-01-19", why: "Quiet 8 days" });
  });

  it("goes by the first that applies", () => {
    const host = {
      stage: "contacted" as const,
      nextDate: "2027-02-01",
      nextStep: "Call Sam",
      account: account({ liveEvents: 1 }),
      activity: { ...tried("2027-01-01"), ...replied("2027-01-02", "Asked about fees") },
    };
    expect(step({ ...host, doNotContact: true })).toBeNull();
    expect(step({ ...host, stage: "closed", closeReason: "price" })).toBeNull();
    // A date someone set, even for someone won and even over a reply.
    expect(step({ ...host, stage: "won" })).toMatchObject({ action: "step", what: "Open", why: "Call Sam", day: "2027-02-01" });
    expect(step(host)).toMatchObject({ why: "Call Sam" });
    expect(step({ ...host, nextStep: "" })).toMatchObject({ why: "Reminder" });
    expect(step({ ...host, nextDate: null, stage: "won" })).toBeNull();
    expect(step({ ...host, nextDate: null })).toMatchObject({ action: "reply", why: "Asked about fees", day: "2027-01-02" });
    expect(step({ ...host, nextDate: null, activity: tried("2027-01-01") })).toMatchObject({ action: "move", what: "Move to Listed", to: "listed", day: TODAY });
  });

  it("someone who said not now comes back on the day they said, not before", () => {
    const closed = { stage: "closed", closeReason: "not_now", askAgainOn: "2027-01-20", activity: { ...tried("2027-01-01"), ...replied("2027-01-02") } } as const;
    expect(step(closed)).toEqual({ action: "write", what: "Write email", why: "You said to ask again now", from: "2027-01-20", day: "2027-01-20" });
    expect(step({ ...closed, email: "" })).toMatchObject({ action: "step", what: "Open" });
    expect(step({ ...closed, closeReason: "no_fit", askAgainOn: null })).toBeNull();
  });

  it("a funding deadline shows a week early without being late, until they've applied", () => {
    const funding = { track: "funding", stage: "talking", deadline: "2027-01-27", activity: { ...tried("2027-01-19"), replied: true } } as const;
    expect(step(funding)).toMatchObject({ action: "step", why: "Deadline coming up", from: "2027-01-20", day: "2027-01-27" });
    expect(step(funding, "2027-01-19")).toMatchObject({ what: "Check in" });
    expect(step(funding, "2027-01-28")).toMatchObject({ why: "Deadline passed", day: "2027-01-27" });
    expect(step({ ...funding, step: "applied" })).toMatchObject({ what: "Check in" });
  });

  it("a deadline coming up comes before a reminder for after it, not one for before it", () => {
    const funding = { track: "funding", stage: "talking", deadline: "2027-01-25", nextStep: "Call them", activity: { ...tried("2027-01-19"), replied: true } } as const;
    expect(step({ ...funding, nextDate: "2027-02-10" })).toMatchObject({ about: "deadline", day: "2027-01-25" });
    expect(step({ ...funding, nextDate: "2027-01-22" })).toMatchObject({ about: "reminder", why: "Call them" });
    expect(step({ ...funding, nextDate: "2027-02-10" }, "2027-01-17")).toMatchObject({ about: "reminder" });
    // Once it has passed, a reminder is what they chose to do about it.
    expect(step({ ...funding, nextDate: "2027-02-10" }, "2027-01-26")).toMatchObject({ about: "reminder" });
    expect(step({ ...funding, step: "applied", nextDate: "2027-02-10" })).toMatchObject({ about: "reminder" });
    expect(step({ ...funding, track: "sponsor", nextDate: "2027-02-10" })).toMatchObject({ about: "reminder" });
  });
});

describe("needText", () => {
  const need = (extra: Parameters<typeof salesCard>[0], today = TODAY) => {
    const card = salesCard({ stage: "contacted", ...extra });
    return needText({ person: card, task: stepFor(card, today)! }, today);
  };

  it("only a funding deadline says so; someone with no email is late or due like anyone", () => {
    const funding = { track: "funding", stage: "talking", deadline: "2027-01-25", activity: { ...tried("2027-01-19"), replied: true } } as const;
    expect(need(funding)).toBe("Deadline Mon 25 Jan");
    expect(need(funding, "2027-01-26")).toBe("Deadline passed");
    expect(need({ email: "", activity: tried("2027-01-14") })).toBe("2 days late");
    expect(need({ email: "", activity: tried("2027-01-16") })).toBe("Follow up today");
    expect(need({ nextDate: TODAY, nextStep: "Call Sam" })).toBe("Reminder today");
  });
});

describe("suggestedMove", () => {
  it("goes by the host's own account, only forward", () => {
    const at = (extra: Parameters<typeof salesCard>[0]) => suggestedMove(salesCard(extra));
    expect(at({ account: account({ liveEvents: 1 }) })).toBe("listed");
    expect(at({ account: account({ liveEvents: 1 }), stage: "talking", step: "listed" })).toBeNull();
    expect(at({ account: account({ ticketsSold: 1 }), stage: "talking", step: "listed" })).toBe("won");
    for (const nothing of [
      { account: null },
      { account: account() },
      { account: account({ liveEvents: 1, ticketsSold: 1, approved: false }) },
      { account: account({ ticketsSold: 1 }), stage: "won" },
      { account: account({ ticketsSold: 1 }), stage: "closed" },
      { account: account({ ticketsSold: 1 }), track: "venue" },
    ] as const) {
      expect(at(nothing)).toBeNull();
    }
  });
});

describe("todayQueue", () => {
  const targets = { host: 1, venue: 1, sponsor: 0, funding: 0 };
  const admins = [{ id: "a", name: "Alex Kim" }];
  const people = [
    salesCard({ id: "new-host", org: "New host", ownerId: "a" }),
    salesCard({ id: "new-venue", org: "New venue", track: "venue", createdAt: day("2027-01-02") }),
    salesCard({ id: "today", org: "Today", stage: "contacted", ownerId: "a", activity: tried(TODAY) }),
    salesCard({ id: "late", org: "Late", stage: "contacted", ownerId: "a", activity: tried("2027-01-02") }),
    salesCard({ id: "later", org: "Later", stage: "contacted", activity: tried("2027-01-10") }),
    salesCard({ id: "old-reply", org: "Old reply", stage: "talking", activity: { ...tried("2027-01-10"), ...replied("2027-01-18") } }),
    salesCard({ id: "reply", org: "Reply", stage: "talking", activity: { ...tried("2027-01-10"), ...replied("2027-01-19") } }),
    salesCard({ id: "stop", org: "Stop", doNotContact: true }),
  ];
  const ids = (todos: { person: SalesCard }[]) => todos.map(({ person: { id } }) => id);

  it("puts replies first, then the longest overdue, then new people on tracks still short of today's target", () => {
    const queue = todayQueue({ people, targets, admins }, TODAY);
    expect(ids(queue.due)).toEqual(["old-reply", "reply", "late", "later"]);
    expect(ids(queue.fresh)).toEqual(["new-venue", "new-host"]);
    expect(queue.next).toMatchObject({ person: { id: "today" }, task: { day: "2027-01-24" } });
    expect(newToday(people, TODAY)).toEqual({ host: 1, venue: 0, sponsor: 0, funding: 0 });
  });

  it("puts anyone with an event coming up, then one just been, ahead of the rest, but never ahead of a reply", () => {
    const withEvents = [
      ...people,
      salesCard({ id: "just-had", org: "Just had", stage: "contacted", activity: tried("2027-01-12"), eventOn: "2027-01-15" }),
      salesCard({ id: "soon", org: "Soon", stage: "contacted", activity: tried("2027-01-15"), eventOn: "2027-02-05" }),
      salesCard({ id: "this-week", org: "This week", stage: "contacted", activity: tried("2027-01-16"), account: account({ nextEventOn: "2027-01-22" }) }),
      salesCard({ id: "far-off", org: "Far off", stage: "contacted", activity: tried("2027-01-01"), eventOn: "2027-06-01" }),
      salesCard({ id: "new-soon", org: "New soon", createdAt: day("2027-01-19"), eventOn: "2027-01-30" }),
    ];
    const queue = todayQueue({ people: withEvents, targets, admins }, TODAY);
    expect(ids(queue.due)).toEqual(["old-reply", "reply", "this-week", "soon", "just-had", "far-off", "late", "later"]);
    // Before a track that's still short of its target, too.
    expect(ids(queue.fresh)).toEqual(["new-soon", "new-venue", "new-host"]);
  });

  it("an event coming up, or just been, puts someone in what's due by itself, once, and counts towards no target", () => {
    const quiet = { stage: "contacted" as const, activity: tried("2026-12-20", "2026-12-25", "2026-12-28") };
    const event = [
      // Follow-up not due until the 24th.
      salesCard({ id: "soon", org: "Soon", stage: "contacted", activity: tried(TODAY), eventOn: "2027-03-01" }),
      salesCard({ id: "pitch", org: "Pitch", stage: "talking", activity: { ...tried("2027-01-18"), reached: "talking" }, eventOn: "2027-02-09" }),
      salesCard({ id: "had", org: "Had", stage: "contacted", activity: tried("2027-01-17"), account: account({ lastEventOn: "2027-01-18" }) }),
      // In touch since the event came within three weeks, or since it was: done.
      salesCard({ id: "pitched", org: "Pitched", stage: "contacted", activity: tried("2027-01-19"), eventOn: "2027-02-05" }),
      salesCard({ id: "followed", org: "Followed", stage: "contacted", activity: tried("2027-01-19"), eventOn: "2027-01-18" }),
      salesCard({ id: "today", org: "Handled today", stage: "contacted", activity: tried(TODAY), eventOn: "2027-01-22" }),
      // Someone chose a day; and nobody won, closed or who asked us to stop.
      salesCard({ id: "reminder", org: "Reminder", ...quiet, nextDate: "2027-01-25", eventOn: "2027-01-22" }),
      salesCard({ id: "won", org: "Won", stage: "won", activity: tried("2026-12-01"), eventOn: "2027-01-22" }),
      salesCard({ id: "closed", org: "Closed", stage: "closed", closeReason: "price", activity: tried("2026-12-01"), eventOn: "2027-01-22" }),
      salesCard({ id: "stopped", org: "Stopped", doNotContact: true, stage: "contacted", activity: tried("2026-12-01"), eventOn: "2027-01-22" }),
    ];
    const queue = todayQueue({ people: [...people, ...event], targets, admins }, TODAY);
    expect(ids(queue.due)).toEqual(["old-reply", "reply", "pitch", "had", "late", "later"]);
    expect(ids(queue.fresh)).toEqual(["new-venue", "new-host"]);
    const [pitch, had] = [stepFor(event[1], TODAY), stepFor(event[2], TODAY)];
    expect(pitch).toEqual({ action: "write", what: "Pitch now", why: "Their event is coming up", about: "event", from: "2027-01-19", day: TODAY });
    expect(had).toEqual({ action: "write", what: "Follow up", why: "They’ve just had an event", about: "event", from: "2027-01-19", day: TODAY });
    expect(needText({ person: event[1], task: pitch! }, TODAY)).toBe("Their event is coming up");
    // Someone we only call has no email to write.
    expect(stepFor({ ...event[1], email: "" }, TODAY)).toMatchObject({ action: "step", what: "Pitch now" });
    // What was already due stays what it is: nobody is there twice.
    expect(stepFor(salesCard({ stage: "contacted", activity: tried("2027-01-02"), eventOn: "2027-01-22" }), TODAY)).toMatchObject({ what: "Follow up", why: "No reply yet" });
    expect(stepFor(event[0], TODAY)).toMatchObject({ what: "Follow up", from: "2027-01-24" });
    expect(stepFor(event[3], TODAY)).toMatchObject({ what: "Follow up", from: "2027-01-23" });
    expect(newToday([...people, ...event], TODAY)).toEqual({ host: 3, venue: 0, sponsor: 0, funding: 0 });
  });

  it("an email scheduled for a day is a step on that day and never before, first email or not, and counts towards no target until it's sent", () => {
    const scheduled = { nextDate: "2027-01-22", nextStep: EMAIL_STEP };
    const fresh = salesCard({ id: "fresh", org: "Fresh", ...scheduled });
    const quiet = salesCard({ id: "quiet", org: "Quiet", stage: "contacted", activity: tried("2027-01-02"), eventOn: "2027-01-25", ...scheduled });
    const everyone = [...people, fresh, quiet];
    const before = todayQueue({ people: everyone, targets, admins }, TODAY);
    expect(ids(before.due)).toEqual(["old-reply", "reply", "late", "later"]);
    expect(ids(before.fresh)).toEqual(["new-venue", "new-host"]);
    expect(stepFor(fresh, TODAY)).toEqual({ action: "write", what: "Send email", why: EMAIL_STEP, about: "reminder", from: "2027-01-22", day: "2027-01-22" });
    // Not late follow-ups, nor their event: they're waiting for the day chosen.
    expect(stepFor(quiet, TODAY)).toMatchObject({ what: "Send email", from: "2027-01-22" });
    expect(nextText(fresh, stepFor(fresh, TODAY), TODAY)).toEqual({ text: "Send email,", when: "Fri 22 Jan", needsYou: false });

    const onTheDay = todayQueue({ people: everyone, targets, admins }, "2027-01-22");
    // Their event comes first, as anyone's does; then the longest overdue.
    expect(ids(onTheDay.due)).toEqual(["old-reply", "reply", "quiet", "late", "later", "fresh"]);
    expect(ids(onTheDay.fresh)).toEqual(["new-host", "new-venue"]);
    expect(needText({ person: fresh, task: stepFor(fresh, "2027-01-22")! }, "2027-01-22")).toBe("Send email today");
    expect(needText({ person: fresh, task: stepFor(fresh, "2027-01-23")! }, "2027-01-23")).toBe("1 day late");
    expect(reminderText(fresh, "2027-01-22")).toBe("Email scheduled for today.");
    expect(reminderText(fresh, TODAY)).toBe("Email scheduled for Fri 22 Jan.");
    expect(newToday(everyone, "2027-01-22")).toEqual(newToday(people, "2027-01-22"));
  });

  it("an email is only scheduled for someone with an address, open and not marked do not contact", () => {
    const scheduled = { nextDate: "2027-01-22", nextStep: EMAIL_STEP };
    expect(isScheduledEmail(salesCard(scheduled))).toBe(true);
    // Without an address it's a reminder in those words.
    expect(isScheduledEmail(salesCard({ ...scheduled, email: "" }))).toBe(false);
    expect(stepFor(salesCard({ ...scheduled, email: "" }), "2027-01-22")).toMatchObject({ action: "step", what: "Open", why: EMAIL_STEP });
    expect(isScheduledEmail(salesCard({ ...scheduled, nextStep: "Send the deck" }))).toBe(false);
    expect(canScheduleEmail(salesCard({}))).toBe(true);
    for (const cant of [{ email: "" }, { stage: "closed", closeReason: "price" }, { doNotContact: true }] as const) expect(canScheduleEmail(salesCard(cant))).toBe(false);
    expect(stepFor(salesCard({ ...scheduled, doNotContact: true }), "2027-01-22")).toBeNull();
  });

  it("offers the next three weekdays to schedule for", () => {
    // Wednesday, then Friday: the weekend is skipped.
    expect(nextWeekdays(TODAY, 3)).toEqual(["2027-01-21", "2027-01-22", "2027-01-25"]);
    expect(nextWeekdays("2027-01-22", 3)).toEqual(["2027-01-25", "2027-01-26", "2027-01-27"]);
  });

  it("a day is Melbourne's: 13:30 UTC is already the next one", () => {
    expect(salesDay("2027-01-09T13:30:00Z")).toBe("2027-01-10");
    const late = salesCard({ activity: { tries: 1, contactedAt: "2027-01-09T13:30:00Z", lastTryAt: "2027-01-09T13:30:00Z" } });
    expect(newToday([late], "2027-01-10").host).toBe(1);
    expect(newToday([late], "2027-01-09").host).toBe(0);
  });

  it("can be one admin's, or nobody's", () => {
    expect(ids(todayQueue({ people, targets, admins }, TODAY, "a").due)).toEqual(["late"]);
    expect(ids(todayQueue({ people, targets, admins }, TODAY, "none").fresh)).toEqual(["new-venue"]);
    // An owner who isn't an admin any more is no owner.
    const left = todayQueue({ people, targets, admins: [] }, TODAY, "none");
    expect([ids(left.due), ids(left.fresh)]).toEqual([["old-reply", "reply", "late", "later"], ["new-venue", "new-host"]]);
  });
});

describe("boardColumns", () => {
  it("puts who needs you first, then the soonest, then do not contact, and totals what's known", () => {
    const at = (id: string, extra: Parameters<typeof salesCard>[0]) => salesCard({ id, org: id, track: "venue", stage: "contacted", ...extra });
    const { columns, closed } = boardColumns(
      [
        at("stop", { doNotContact: true, valueCents: 500 }),
        at("soon", { activity: tried("2027-01-18") }),
        at("late", { activity: tried("2027-01-02"), valueCents: 1000 }),
        at("replied", { activity: { ...tried("2027-01-02"), ...replied("2027-01-19") } }),
        at("won before", { stage: "won", activity: { stageAt: day("2027-01-02") } }),
        at("won after", { stage: "won", activity: { stageAt: day("2027-01-09") } }),
        at("gone", { stage: "closed" }),
        salesCard({ track: "host" }),
      ],
      "venue",
      TODAY,
    );
    const names = Object.fromEntries(columns.map((column) => [column.key, column.cards.map(({ person: { id } }) => id)]));
    expect(names).toEqual({ todo: [], contacted: ["replied", "late", "soon", "stop"], talking: [], visit: [], trial: [], won: ["won after", "won before"] });
    expect(columns.map(({ valueCents }) => valueCents)).toEqual([null, 1500, null, null, null, null]);
    expect(columns[1].cards.map((card) => card.needsYou)).toEqual([true, true, false, false]);
    expect(closed).toBe(1);
  });
});

describe("salesNumbers", () => {
  it("counts weeks and months against weekdays, how far people got, and where wins came from", () => {
    // Wednesday 20 January: the week began on the 18th. January 2027 has 21 weekdays.
    const people = [
      salesCard({ stage: "contacted", source: "cold", activity: tried("2027-01-18") }),
      salesCard({ stage: "talking", step: "listed", source: "met", expectedTickets: 10, ticketPriceCents: 0, activity: { ...tried("2027-01-17"), reached: "listed" } }),
      salesCard({ stage: "closed", source: "cold", activity: { ...tried("2026-12-31"), reached: "talking" } }),
      salesCard({ stage: "won", source: "met", expectedTickets: 10, ticketPriceCents: 1000, activity: { ...tried("2027-01-04"), reached: "won" } }),
      salesCard({ source: "cold" }),
    ];
    const { host, venue } = salesNumbers({ people, targets: { host: 6, venue: 0, sponsor: 2, funding: 1 } }, TODAY);
    expect(host.week).toEqual({ count: 1, target: 30 });
    expect(host.month).toEqual({ count: 3, target: 126 });
    expect(host.open).toEqual({ cents: 0, unknown: 2 });
    expect(host.won).toEqual({ cents: 10 * calculateBookingFeeCents(1000), unknown: 0 });
    expect(host.stages.map(({ from, count, total }) => [from.key, count, total])).toEqual([
      ["todo", 4, 5], ["contacted", 3, 4], ["talking", 2, 3], ["agreed", 2, 2], ["listed", 1, 2],
    ]);
    expect(host.sources).toEqual([{ source: "met", count: 1, total: 2 }, { source: "cold", count: 0, total: 2 }]);
    expect(venue).toMatchObject({ week: { count: 0, target: 0 }, sources: [], open: { cents: null, unknown: 0 } });
  });

  it("gives no percentage for a handful of people", () => {
    expect([shareOf(10, 19), shareOf(5, 20), shareOf(0, 0)]).toEqual([null, 25, null]);
  });
});
