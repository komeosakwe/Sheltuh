import { describe, expect, it } from "vitest";
import { autoGroups, sharedTitle, titleKey, titleWithoutPlace, type GroupableEvent } from "@/lib/auto-event-groups";
import type { StateCode } from "@/lib/time-zones";

const ev = (title: string, suburb = "Fitzroy", state: StateCode = "VIC", organiserId = "org-1"): GroupableEvent => ({
  organiserId,
  title,
  suburb,
  state,
});
/** The groups as lists of titles. */
const titles = (events: GroupableEvent[]) => autoGroups(events).map((group) => group.members.map((event) => event.title));

describe("the same title", () => {
  it("ignores case, spaces and trailing punctuation, and nothing else", () => {
    for (const same of ["Kofi Stone", "KOFI STONE", "  kofi   stone ", "Kofi Stone!", "Kofi Stone...", "Kofi Stone -"]) {
      expect(titleKey(same), same).toBe("kofi stone");
    }
    for (const other of ["Kofi Stones", "Kofi-Stone", "Kofi Stone (18+)", "Kofi Stone 2", "The Kofi Stone", "Köfi Stone"]) {
      expect(titleKey(other), other).not.toBe("kofi stone");
    }
    // Nothing but punctuation is still a title.
    expect(titleKey("???")).not.toBe(titleKey("!!!"));
    // Composed and decomposed accents are one letter; an unseen direction mark isn't a difference.
    expect(titleKey("Cafe\u0301 Night")).toBe(titleKey("Caf\u00e9 Night"));
    expect(titleKey("Kofi\u200e Stone")).toBe("kofi stone");
  });

  it("groups one organiser's, at one place or several", () => {
    expect(titles([ev("JME"), ev("Other"), ev("jme", "Sydney", "NSW"), ev("JME!")])).toEqual([["JME", "jme", "JME!"]]);
  });

  it("never groups two organisers' events", () => {
    expect(titles([ev("JME"), ev("JME", "Fitzroy", "VIC", "org-2")])).toEqual([]);
    const both = autoGroups([ev("JME"), ev("JME", "Fitzroy", "VIC", "org-2"), ev("JME"), ev("JME", "Fitzroy", "VIC", "org-2")]);
    expect(both.map((group) => group.members.map((event) => event.organiserId))).toEqual([["org-1", "org-1"], ["org-2", "org-2"]]);
  });

  it("keeps numbered and merely similar titles apart", () => {
    expect(
      titles(["Block Party Night 1", "Block Party Night 2", "Block Party Volume 2", "Block Party", "Block Party: After Dark", "Block Partys"].map((t) => ev(t))),
    ).toEqual([]);
  });
});

describe("a place at the end", () => {
  it("is left off when it's the event's own suburb, capital or state", () => {
    const cases: [string, string, StateCode][] = [
      ["Fest Fitzroy", "Fitzroy", "VIC"],
      ["Fest Melbourne", "Albert Park", "VIC"],
      ["FEST MELBOURNE!", "Albert Park", "VIC"],
      ["Fest Perth WA", "Claremont", "WA"],
      ["Fest, Perth, WA", "Claremont", "WA"],
      ["Fest WA", "Claremont", "WA"],
      ["Fest - Western Australia", "Claremont", "WA"],
      ["Fest (Canberra)", "Mitchell", "ACT"],
      ["Fest [Canberra]", "Mitchell", "ACT"],
      ["Fest | New South Wales", "Newtown", "NSW"],
      ["Fest North Melbourne", "North Melbourne", "VIC"],
      ["Fest Newstead", "Newstead QLD", "QLD"],
    ];
    for (const [title, suburb, state] of cases) {
      expect(titleKey(titleWithoutPlace({ title, suburb, state }) ?? ""), title).toBe("fest");
    }
  });

  it("stays when it isn't the event's own, isn't a whole word, or is the whole title", () => {
    const cases: [string, string, StateCode][] = [
      ["Fest Perth", "Fitzroy", "VIC"],
      ["Fest Richmond", "Fitzroy", "VIC"],
      ["Fest NSW", "Fitzroy", "VIC"],
      ["Newmelbourne", "Fitzroy", "VIC"],
      ["Trans-Melbourne", "Fitzroy", "VIC"],
      ["Melbourne", "Fitzroy", "VIC"],
      ["Melbourne Fest", "Fitzroy", "VIC"],
      ["Fest Melbourne Night 1", "Fitzroy", "VIC"],
      // Not a name with a place after it.
      ["Taste of Melbourne", "Fitzroy", "VIC"],
      ["Made in Melbourne", "Fitzroy", "VIC"],
      ["Fest North Melbourne", "Fitzroy", "VIC"],
      // A word, not a state.
      ["The Final Act", "Mitchell", "ACT"],
      ["THE FINAL ACT", "Mitchell", "ACT"],
    ];
    for (const [title, suburb, state] of cases) expect(titleWithoutPlace({ title, suburb, state }), title).toBeNull();
  });

  it("takes \"live in\" with it, leaving the name", () => {
    expect(titleWithoutPlace(ev("Kendrick Lamar live in Melbourne"))).toBe("Kendrick Lamar live");
  });

  it("groups a tour's cities under the name they share, with the bare name too", () => {
    const tour = [
      ev("Fashion Thrift Society Canberra", "Mitchell", "ACT"),
      ev("Fashion Thrift Society Perth", "Claremont", "WA"),
      ev("Fashion Thrift Society", "Newtown", "NSW"),
      ev("Fashion Thrift Society Perth", "Fitzroy", "VIC"),
    ];
    const [group, ...more] = autoGroups(tour);
    expect(more).toEqual([]);
    // The last says Perth but is in Melbourne: it joins only because it has the very same title as the Perth one.
    expect(group.members).toHaveLength(4);
    expect(sharedTitle(group.members)).toBe("Fashion Thrift Society");
    expect(titles([tour[0], tour[3]])).toEqual([]);
  });

  it("keeps numbered nights of a tour apart", () => {
    expect(titles([ev("Fest Night 1 Melbourne"), ev("Fest Night 2 Melbourne"), ev("Fest Night 1 Sydney", "Newtown", "NSW")])).toEqual([
      ["Fest Night 1 Melbourne", "Fest Night 1 Sydney"],
    ]);
  });
});

describe("the group", () => {
  it("has the same key whatever order its events come in", () => {
    const events = [ev("Fest Perth", "Claremont", "WA"), ev("Fest"), ev("Fest Fitzroy"), ev("fest perth", "Perth", "WA")];
    const keys = [events, [...events].reverse(), [events[2], events[0], events[3], events[1]]].map((list) =>
      autoGroups(list).map((group) => [group.key, group.members.length]),
    );
    expect(keys).toEqual([[["fest", 4]], [["fest", 4]], [["fest", 4]]]);
  });

  it("has a name of its own only when the titles differ", () => {
    expect(sharedTitle([ev("JME"), ev("jme!")])).toBeUndefined();
    expect(sharedTitle([ev("Fest Melbourne"), ev("Fest Sydney", "Newtown", "NSW")])).toBe("Fest");
  });

  it("isn't named after a place by one wrongly located date, wherever that one comes", () => {
    const wrong = ev("Fest Perth");
    const right = [ev("Fest Perth", "Claremont", "WA"), ev("Fest Canberra", "Mitchell", "ACT")];
    for (const list of [[wrong, ...right], [right[0], wrong, right[1]], [...right, wrong]]) {
      expect(autoGroups(list)).toHaveLength(1);
      expect(sharedTitle(list)).toBe("Fest");
    }
  });

  it("has no name when leaving the place off leaves half a sentence, and is still one group", () => {
    const pairs = [
      ["We Love Melbourne", "We Love Sydney"],
      ["This Is Melbourne", "This Is Sydney"],
      ["THIS IS MELBOURNE", "THIS IS SYDNEY"],
      ["I \u2764 Melbourne", "I \u2764 Sydney"],
      ["Hello, Melbourne!", "Hello, Sydney!"],
      ["Let\u2019s Go Melbourne", "Let\u2019s Go Sydney"],
      ["Discover Melbourne", "Discover Sydney"],
    ];
    for (const [melbourne, sydney] of pairs) {
      const tour = [ev(melbourne), ev(sydney, "Newtown", "NSW")];
      expect(titles(tour), melbourne).toEqual([[melbourne, sydney]]);
      expect(sharedTitle(tour), melbourne).toBeUndefined();
    }
    for (const name of ["Fashion Thrift Society", "Kendrick Lamar live", "Laneway", "Love", "Summer of Love", "Fest 2027"]) {
      expect(sharedTitle([ev(`${name} Melbourne`), ev(`${name} Sydney`, "Newtown", "NSW")]), name).toBe(name);
    }
  });
});
