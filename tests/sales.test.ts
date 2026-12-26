import { describe, expect, it } from "vitest";
import { calculateBookingFeeCents } from "@/lib/fees";
import {
  boardColumns,
  columnLabel,
  columnOf,
  columnOnTrack,
  hasGap,
  newToday,
  nextStep,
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
  trackSummary,
  type SalesAccount,
  type SalesCard,
  type SalesLogKind,
} from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { salesCard, salesEntry, salesPerson } from "./test-utils/sales";

const person = salesPerson;
const entry = (kind: SalesLogKind, createdAt: string, personId = "p1", note = "") => salesEntry(kind, createdAt, { personId, note });

describe("nextStep", () => {
  it("starts with a first email, or finding the address", () => {
    expect(nextStep(person(), [])).toMatchObject({ action: "write", what: "Write email", day: "2027-01-01" });
    expect(nextStep(person({ email: "" }), [entry("note", "2027-01-02T01:00:00Z")])).toMatchObject({ action: "add-email" });
  });

  it("follows up on day 4 and day 11, then stops", () => {
    const first = entry("email", "2027-01-01T01:00:00Z");
    const second = entry("email", "2027-01-05T01:00:00Z");
    const third = entry("email", "2027-01-12T01:00:00Z");
    const contacted = person({ stage: "contacted" });
    expect(nextStep(contacted, [first])).toMatchObject({ what: "Follow up", day: "2027-01-05" });
    expect(nextStep(contacted, [first, second])).toMatchObject({ what: "Last follow-up", day: "2027-01-12" });
    // A late second try still leaves three days before the last.
    expect(nextStep(contacted, [first, entry("email", "2027-01-11T01:00:00Z")])).toMatchObject({ day: "2027-01-14" });
    expect(nextStep(contacted, [first, second, third])).toMatchObject({ action: "close", day: "2027-01-19" });
  });

  it("puts a reply first, then checks in after a quiet week", () => {
    const talking = person({ stage: "talking" });
    const log = [entry("email", "2027-01-01T01:00:00Z"), entry("reply", "2027-01-02T01:00:00Z", "p1", "Asked about fees")];
    expect(nextStep(talking, log)).toMatchObject({ action: "reply", why: "Asked about fees", day: "2027-01-02" });
    expect(nextStep(talking, [...log, entry("email", "2027-01-03T01:00:00Z")])).toMatchObject({ what: "Check in", day: "2027-01-10" });
  });

  it("keeps a date someone set, and leaves finished people alone", () => {
    expect(nextStep(person({ nextDate: "2027-02-01", nextStep: "Call Sam" }), [])).toMatchObject({ action: "step", day: "2027-02-01", why: "Call Sam" });
    for (const done of [{ stage: "won" }, { stage: "closed" }, { doNotContact: true }] as const) expect(nextStep(person(done), [])).toBeNull();
  });
});

describe("trackSummary", () => {
  it("counts people first contacted today in Melbourne, each once, and puts replies first", () => {
    // 13:30 UTC on 9 January is already the 10th in Melbourne.
    const now = "2027-01-09T13:30:00Z";
    const people = [
      person({ id: "new", org: "New" }),
      person({ id: "today", org: "Today", stage: "contacted" }),
      person({ id: "old", org: "Old", stage: "contacted" }),
      person({ id: "keen", org: "Keen", stage: "talking" }),
      person({ id: "won", org: "Won", stage: "won" }),
      person({ id: "other", org: "Other", track: "sponsor" }),
    ];
    const log = [
      entry("email", now, "today"),
      entry("call", now, "today"),
      entry("email", "2027-01-02T01:00:00Z", "old"),
      entry("email", "2027-01-02T01:00:00Z", "keen"),
      entry("reply", now, "keen"),
    ];
    const summary = trackSummary({ people, log }, "host", salesDay(now));
    expect(summary.contactedToday).toBe(1);
    expect(summary.due.map((d) => d.person.org)).toEqual(["Keen", "Old", "New"]);
    expect(summary.later.map((d) => d.person.org)).toEqual(["Today"]);
    expect(summary.won).toBe(1);
  });
});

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
const account = (extra: Partial<SalesAccount> = {}): SalesAccount => ({ name: "Night Market", approved: true, liveEvents: 0, ticketsSold: 0, nextEventOn: null, ...extra });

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
    const queue = todayQueue({ people, targets }, TODAY);
    expect(ids(queue.due)).toEqual(["old-reply", "reply", "late", "later"]);
    expect(ids(queue.fresh)).toEqual(["new-venue", "new-host"]);
    expect(queue.next).toMatchObject({ person: { id: "today" }, task: { day: "2027-01-24" } });
    expect(newToday(people, TODAY)).toEqual({ host: 1, venue: 0, sponsor: 0, funding: 0 });
  });

  it("can be one admin's, or nobody's", () => {
    expect(ids(todayQueue({ people, targets }, TODAY, "a").due)).toEqual(["late"]);
    expect(ids(todayQueue({ people, targets }, TODAY, "none").fresh)).toEqual(["new-venue"]);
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
