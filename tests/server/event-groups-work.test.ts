import { describe, expect, it, vi } from "vitest";
import * as auto from "@/lib/auto-event-groups";
import { withEventGroups } from "@/lib/server/event-groups";
import type { PublicEvent } from "@/lib/server/types";

/** An organiser with hundreds of dates mustn't cost the square of them: counts work done, not time. */

vi.mock("@/lib/auto-event-groups", async (importActual) => {
  const actual = await importActual<typeof auto>();
  return { ...actual, sharedTitle: vi.fn(actual.sharedTitle) };
});

const req = new Request("https://sheltuh.test/api/events");

/** `count` dates of one event, counting every read of a row's field. */
function longRun(count: number) {
  const work = { reads: 0 };
  const rows = Array.from({ length: count }, (_, i) => {
    const perth = i % 2 === 1;
    const row = {
      id: `evt-${i}`,
      organiserId: "org",
      title: perth ? "Fest Perth" : "Fest Melbourne",
      suburb: perth ? "Claremont" : "Fitzroy",
      state: perth ? "WA" : "VIC",
      upcoming: i >= 10,
    };
    return new Proxy(row, {
      get(target, field, receiver) {
        work.reads += 1;
        return Reflect.get(target, field, receiver);
      },
    });
  });
  return { rows, work };
}

async function grouped(count: number, onPage: number[]) {
  const { rows, work } = longRun(count);
  vi.mocked(auto.sharedTitle).mockClear();
  const events = onPage.map((i) => ({ eventId: `evt-${i}`, organiserId: "org" }) as PublicEvent);
  const deps = { db: { query: async <T>() => rows as unknown as T[] }, defer: () => {} };
  const answer = await withEventGroups(events, req, deps);
  return { groups: answer.map((event) => event.group), names: vi.mocked(auto.sharedTitle).mock.calls.length, reads: work.reads };
}

describe("a very long run", () => {
  it("works its name and counts out once, whatever is on the page", async () => {
    const all = Array.from({ length: 1000 }, (_, i) => i);
    const { groups, names, reads } = await grouped(1000, all);
    expect(names).toBe(1);
    // An ended date counts every one to come; one to come doesn't count itself.
    expect(groups[0]).toMatchObject({ moreDates: 990, title: "Fest" });
    expect(groups[999]).toMatchObject({ moreDates: 989, title: "Fest" });
    expect(new Set(groups.map((group) => group?.id)).size).toBe(1);
    // In step with the number of dates: ten times as many is about ten times the reads, not a hundred.
    const tenth = await grouped(100, all.slice(0, 100));
    expect(reads).toBeLessThan(tenth.reads * 11);
  });

  it("does nothing for a group with no date on the page", async () => {
    const { groups, names } = await grouped(1000, [5000]);
    expect(groups).toEqual([undefined]);
    expect(names).toBe(0);
  });
});
