import { adaptPublicEvent } from "~/shared";
import { EventCache, REVALIDATE_AFTER_MS } from "~/fan/event-cache";
import { publicEvent } from "./fan-fixtures";

describe("the event cache", () => {
  let now = 1_000_000;
  const cache = new EventCache(() => now);
  beforeEach(() => {
    cache.clear();
    now = 1_000_000;
  });

  it("is seeded from lists, by slug, and a list's copy always wants reading again", () => {
    cache.seedFromList([adaptPublicEvent(publicEvent(1)), adaptPublicEvent(publicEvent(2))], now);
    const entry = cache.get("event-2");
    expect(entry).toMatchObject({ detail: false, fetchedAt: now, event: { title: "Event 2" } });
    expect(entry && cache.isStale(entry)).toBe(true);
    expect(cache.get("event-3")).toBeUndefined();
  });

  it("keeps a detail fresh for 15 seconds, the endpoint's s-maxage", () => {
    cache.setDetail(adaptPublicEvent(publicEvent(1)), now);
    const entry = cache.get("event-1");
    if (!entry) throw new Error("not cached");
    now += REVALIDATE_AFTER_MS - 1;
    expect(cache.isStale(entry)).toBe(false);
    now += 1;
    expect(REVALIDATE_AFTER_MS).toBe(15_000);
    expect(cache.isStale(entry)).toBe(true);
  });

  it("never lets a list read that started earlier replace a newer detail", () => {
    const detail = adaptPublicEvent(publicEvent(1, { title: "Fresh", organiserBio: "From the event's own page." }));
    cache.setDetail(detail, now);
    cache.seedFromList([adaptPublicEvent(publicEvent(1, { title: "Old" }))], now - 5_000);
    expect(cache.get("event-1")).toMatchObject({ detail: true, event: { title: "Fresh" } });
  });

  it("lets a newer list update an older detail's prices, keeping its extras until it's read again", () => {
    cache.setDetail(adaptPublicEvent(publicEvent(1, { organiserBio: "From the event's own page." })), now);
    cache.seedFromList([adaptPublicEvent(publicEvent(1, { soldOut: true }))], now + 60_000);
    expect(cache.get("event-1")).toMatchObject({ detail: false, event: { soldOut: true, organiserBio: "From the event's own page." } });
  });

  it("keeps an older detail's sections and extra photos, which a list never sends", () => {
    const sections = [{ type: "custom" as const, title: "The room", body: "Two floors." }];
    const extraPhotos = [{ photoId: "p1", url: "/api/event-photos/p1" }];
    cache.setDetail(adaptPublicEvent(publicEvent(1, { sections, extraPhotos })), now);
    cache.seedFromList([adaptPublicEvent(publicEvent(1))], now + 60_000);
    expect(cache.get("event-1")).toMatchObject({ detail: false, event: { sections, extraPhotos } });
  });

  it("lets a newer list replace an older detail's other fields, even ones the list leaves out", () => {
    cache.setDetail(
      adaptPublicEvent(
        publicEvent(1, {
          soldOut: true,
          seating: { version: 1 },
          lastEntryAt: "2026-11-14T09:00:00.000Z",
          organiserWebsiteUrl: "https://here-and-now.example",
          organiserSocialLinks: { instagram: "herenow" },
        }),
      ),
      now,
    );
    expect(cache.get("event-1")?.event.soldOut).toBe(true);
    cache.seedFromList([adaptPublicEvent(publicEvent(1, { soldOut: false }))], now + 60_000);
    const event = cache.get("event-1")?.event;
    expect(event?.soldOut).toBeFalsy();
    expect(event?.seating).toBeUndefined();
    expect(event?.lastEntryAt).toBeUndefined();
    expect(event).toMatchObject({ organiserWebsiteUrl: "https://here-and-now.example", organiserSocialLinks: { instagram: "herenow" } });
  });

  it("never lets an older detail replace a newer one", () => {
    cache.setDetail(adaptPublicEvent(publicEvent(1, { title: "Newer" })), now);
    cache.setDetail(adaptPublicEvent(publicEvent(1, { title: "Older" })), now - 1);
    expect(cache.get("event-1")?.event.title).toBe("Newer");
  });
});
