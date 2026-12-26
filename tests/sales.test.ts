import { describe, expect, it } from "vitest";
import { hasGap, nextStep, parsePastedPeople, salesDay, trackSummary, type SalesLogEntry, type SalesLogKind, type SalesPerson } from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";

const person = (extra: Partial<SalesPerson> = {}): SalesPerson => ({
  id: "p1", name: "Sam Lee", org: "Night Market", email: "sam@night.test", link: "", track: "host", stage: "todo", nextStep: "", nextDate: null,
  emailSource: "", notes: "", doNotContact: false, createdAt: "2027-01-01T01:00:00Z", ...extra,
});
const entry = (kind: SalesLogKind, createdAt: string, personId = "p1", note = ""): SalesLogEntry => ({ id: `${personId}-${kind}-${createdAt}`, personId, kind, note, createdAt });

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

describe("emails", () => {
  it("starts with a gap to fill, the current fee and how to stop", () => {
    const email = salesEmail(person(), [], "Alex");
    expect(email.body).toMatch(/^Hi Sam,/);
    expect(email.body).toContain("6% + A$0.50");
    expect(email.body).toContain("Alex\nSheltüh");
    expect(email.body.endsWith(STOP_LINE)).toBe(true);
    expect(hasGap(email.body)).toBe(true);
    expect(salesEmail(person({ track: "funding" }), [], "Alex").body.endsWith(STOP_LINE)).toBe(true);
  });

  it("follows up without the pitch, then says it's the last one", () => {
    const one = entry("email", "2027-01-01T01:00:00Z");
    expect(salesEmail(person(), [one], "Alex")).toMatchObject({ body: expect.stringContaining("since I wrote") });
    // A call first: the email is still the first one.
    expect(salesEmail(person(), [entry("call", "2027-01-01T01:00:00Z")], "Alex").body).toContain("Nothing to pay up front");
    expect(hasGap(salesEmail(person(), [one, one], "Alex").body)).toBe(false);
  });

  it("finds the earlier emails for a follow-up or a reply", () => {
    expect(hasConversation([entry("call", "2027-01-01T01:00:00Z")])).toBe(false);
    expect(hasConversation([entry("email", "2027-01-01T01:00:00Z")])).toBe(true);
    expect(decodeURIComponent(gmailSearchUrl("sam+a@night.test"))).toBe("https://mail.google.com/mail/#search/from:sam+a@night.test OR to:sam+a@night.test");
  });

  it("opens Gmail with the email filled in", () => {
    const url = new URL(gmailComposeUrl("sam@night.test", { subject: "Hi & hello", body: "One\nTwo" }));
    expect(url.origin).toBe("https://mail.google.com");
    expect([url.searchParams.get("to"), url.searchParams.get("su"), url.searchParams.get("body")]).toEqual(["sam@night.test", "Hi & hello", "One\nTwo"]);
  });
});
