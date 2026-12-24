import {
  doorGroupOf,
  doorWhen,
  doorWhere,
  fromAdminEvent,
  fromOrganiserSummary,
  groupDoorEvents,
  isDoorOpen,
  mayHaveMoreOpen,
  mergeDoorEvents,
  type DoorEvent,
} from "~/door/picker";
import { ADMIN_ID, adminRecord, OWN_ID, summaryItem } from "./fixtures";

/** Sat 28 Nov 2026, 8:00 pm in Melbourne (AEDT, UTC+11) and 5:00 pm in Perth (AWST, UTC+8). */
const NOW = Date.parse("2026-11-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

function event(id: string, startsAt: number, endsAt: number, timeZone = "Australia/Melbourne", state: DoorEvent["state"] = "VIC"): DoorEvent {
  return {
    eventId: id,
    title: id,
    startsAt: iso(startsAt),
    endsAt: iso(endsAt),
    timeZone,
    state,
    venueName: "Venue",
    suburb: "Suburb",
    runBy: "organiser",
  };
}

describe("which events the door picker offers", () => {
  it("opens the door 12 hours before the start and closes it at the end", () => {
    const opensAtNow = event("opens", NOW + 12 * HOUR, NOW + 14 * HOUR);
    const notYet = event("not-yet", NOW + 12 * HOUR + 1, NOW + 14 * HOUR);
    const endsNow = event("ended", NOW - 3 * HOUR, NOW);
    const endsSoon = event("ending", NOW - 3 * HOUR, NOW + 1);
    expect(isDoorOpen(opensAtNow, NOW)).toBe(true);
    expect(isDoorOpen(notYet, NOW)).toBe(false);
    expect(isDoorOpen(endsNow, NOW)).toBe(false);
    expect(isDoorOpen(endsSoon, NOW)).toBe(true);
    expect(isDoorOpen({ ...opensAtNow, startsAt: "not a date" }, NOW)).toBe(false);
  });

  it("takes Sheltüh-ticketed events only, from either list", () => {
    expect(fromOrganiserSummary(summaryItem())).toMatchObject({ eventId: OWN_ID, runBy: "organiser", timeZone: "Australia/Melbourne" });
    expect(fromOrganiserSummary(summaryItem({ ticketingMode: "external" }))).toBeNull();
    expect(fromAdminEvent(adminRecord())).toMatchObject({ eventId: ADMIN_ID, runBy: "sheltuh" });
    expect(fromAdminEvent(adminRecord({ ticketingMode: "external" }))).toBeNull();
    // An id that isn't a uuid never becomes a route.
    expect(fromOrganiserSummary(summaryItem({ eventId: "abc/../../x" }))).toBeNull();
    expect(fromAdminEvent(adminRecord({ eventId: "" }))).toBeNull();
    // An older record without a mode is Sheltüh-ticketed, and one without a zone is Melbourne's.
    expect(fromAdminEvent(adminRecord({ ticketingMode: undefined, timeZone: undefined }))).toMatchObject({ timeZone: "Australia/Melbourne" });
  });

  it("lists an event in both lists once, as the account's own", () => {
    const own = [event("a", NOW, NOW + HOUR), event("b", NOW, NOW + HOUR)];
    const platform = [{ ...event("b", NOW, NOW + HOUR), runBy: "sheltuh" as const }, { ...event("c", NOW, NOW + HOUR), runBy: "sheltuh" as const }];
    const merged = mergeDoorEvents(own, platform);
    expect(merged.map((e) => [e.eventId, e.runBy])).toEqual([
      ["a", "organiser"],
      ["b", "organiser"],
      ["c", "sheltuh"],
    ]);
  });
});

describe("On now / Today / Later", () => {
  it("groups by whether it has started, then by the event's own calendar day", () => {
    const events = [
      // Started at 7:00 pm Melbourne time.
      event("on-now", NOW - HOUR, NOW + 3 * HOUR),
      // 10:00 pm tonight in Melbourne.
      event("tonight", NOW + 2 * HOUR, NOW + 5 * HOUR),
      // 1:00 am tomorrow in Melbourne: a later day, though only 5 hours away.
      event("after-midnight", NOW + 5 * HOUR, NOW + 8 * HOUR),
      // 11:30 pm tonight in Perth, which is 2:30 am tomorrow in Melbourne: today, in its own zone.
      event("perth-late", NOW + 6.5 * HOUR, NOW + 9 * HOUR, "Australia/Perth", "WA"),
      // Out of the window (13 hours away), and over.
      event("too-soon-to-show", NOW + 13 * HOUR, NOW + 15 * HOUR),
      event("over", NOW - 5 * HOUR, NOW - HOUR),
    ];
    const groups = groupDoorEvents(events, NOW);
    expect(groups.map((g) => [g.title, g.data.map((e) => e.eventId)])).toEqual([
      ["On now", ["on-now"]],
      ["Today", ["tonight", "perth-late"]],
      ["Later", ["after-midnight"]],
    ]);
    expect(doorGroupOf(event("perth-late-in-melbourne", NOW + 6.5 * HOUR, NOW + 9 * HOUR), NOW)).toBe("later");
  });

  it("uses the event's zone for today even when the phone's clock is past midnight UTC", () => {
    // 11:30 pm Sat in Melbourne is 12:30 pm Sat UTC; an event at 11:45 pm Melbourne is still today.
    const lateNow = Date.parse("2026-11-28T12:30:00.000Z");
    expect(doorGroupOf(event("late", lateNow + 15 * 60 * 1000, lateNow + HOUR), lateNow)).toBe("today");
    // 12:15 am Sun in Melbourne: tomorrow.
    expect(doorGroupOf(event("tomorrow", lateNow + 45 * 60 * 1000, lateNow + 2 * HOUR), lateNow)).toBe("later");
  });

  it("sorts each group soonest first and leaves out empty groups", () => {
    const groups = groupDoorEvents([event("second", NOW + 2 * HOUR, NOW + 3 * HOUR), event("first", NOW + HOUR, NOW + 3 * HOUR)], NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.data.map((e) => e.eventId)).toEqual(["first", "second"]);
    expect(groupDoorEvents([], NOW)).toEqual([]);
  });
});

describe("the row's words", () => {
  it("says when in the event's zone, naming a zone that isn't on Melbourne's clock", () => {
    expect(doorWhen(event("m", Date.parse("2026-11-28T08:00:00Z"), Date.parse("2026-11-28T12:00:00Z")))).toBe(
      "Sat 28 Nov, 7:00 pm – 11:00 pm",
    );
    expect(doorWhen(event("p", Date.parse("2026-11-28T11:00:00Z"), Date.parse("2026-11-28T14:00:00Z"), "Australia/Perth", "WA"))).toBe(
      "Sat 28 Nov, 7:00 pm – 10:00 pm Perth time",
    );
  });

  it("says where, with whichever parts it has", () => {
    expect(doorWhere({ ...event("x", NOW, NOW + 1), venueName: "The Corner Hotel", suburb: "Richmond" })).toBe("The Corner Hotel, Richmond");
    expect(doorWhere({ ...event("x", NOW, NOW + 1), venueName: "The Corner Hotel", suburb: " " })).toBe("The Corner Hotel");
  });
});

describe("paging", () => {
  it("reads on only while the last item could still be in the window", () => {
    expect(mayHaveMoreOpen(iso(NOW + 11 * HOUR), NOW)).toBe(true);
    expect(mayHaveMoreOpen(iso(NOW + 13 * HOUR), NOW)).toBe(false);
    expect(mayHaveMoreOpen(undefined, NOW)).toBe(false);
  });
});
