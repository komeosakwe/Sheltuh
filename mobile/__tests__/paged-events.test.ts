import { filterQuery, NO_FILTERS, type PriceFilter } from "~/fan/filters";
import { CHECKED_PAGE_SIZE, loadEventPages, MAX_PAGES_PER_LOAD, PAGE_SIZE, START } from "~/fan/paged-events";
import { eventId, fakeApi, publicEvent, queryOf, ticket } from "./fan-fixtures";

/** Free to A$25, checked on the phone. */
const UP_TO_25: PriceFilter = { minCents: 0, maxCents: 2500 };

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = new Date("2026-11-11T01:00:00.000Z");

describe("reading the feed page by page", () => {
  it("reads one page of 20 without an on-device check, and carries on from its cursor", async () => {
    const api = fakeApi((path) => (queryOf(path).cursor ? { items: [publicEvent(3)] } : { items: [publicEvent(1), publicEvent(2)], nextCursor: "20" }));
    const first = await loadEventPages(api, { params: {} }, START);
    expect(queryOf(api.calls[0]?.path ?? "")).toEqual({ upcoming: "1", limit: String(PAGE_SIZE) });
    expect(first).toMatchObject({ done: false, capped: false });
    expect(first.events.map((event) => event.id)).toEqual([eventId(1), eventId(2)]);
    const next = await loadEventPages(api, { params: {} }, first.position);
    expect(queryOf(api.calls[1]?.path ?? "").cursor).toBe("20");
    expect(next.events.map((event) => event.id)).toEqual([eventId(3)]);
    expect(next.done).toBe(true);
  });

  it("drops an event a later page repeats (one that ended between loads shifts the offset)", async () => {
    const api = fakeApi((path) =>
      queryOf(path).cursor ? { items: [publicEvent(2), publicEvent(3)] } : { items: [publicEvent(1), publicEvent(2)], nextCursor: "2" },
    );
    const first = await loadEventPages(api, { params: {} }, START);
    const next = await loadEventPages(api, { params: {} }, first.position);
    expect([...first.events, ...next.events].map((event) => event.id)).toEqual([eventId(1), eventId(2), eventId(3)]);
  });

  it("stops at the weekend's latest end in any zone: Perth's Sunday night is in, Melbourne's Monday isn't", async () => {
    const saturday = publicEvent(1, { startsAt: "2026-11-14T06:00:00.000Z", endsAt: "2026-11-14T10:00:00.000Z" });
    // 11:30 pm Sunday in Perth: 2:30 am Monday in Melbourne, still Perth's weekend.
    const perthSunday = publicEvent(2, {
      state: "WA",
      timeZone: "Australia/Perth",
      startsAt: "2026-11-15T15:30:00.000Z",
      endsAt: "2026-11-15T17:00:00.000Z",
    });
    const monday = publicEvent(3, { startsAt: "2026-11-16T08:00:00.000Z", endsAt: "2026-11-16T10:00:00.000Z" });
    const api = fakeApi(() => ({ items: [saturday, perthSunday, monday, publicEvent(4, { startsAt: "2026-11-20T08:00:00.000Z" })], nextCursor: "50" }));
    const load = await loadEventPages(api, filterQuery({ ...NO_FILTERS, when: { kind: "weekend" } }, NOW), START);
    expect(queryOf(api.calls[0]?.path ?? "").limit).toBe(String(CHECKED_PAGE_SIZE));
    expect(load.events.map((event) => event.id)).toEqual([eventId(1), eventId(2)]);
    expect(load).toMatchObject({ done: true, capped: false });
    // The window is over: no second page, though the server had one.
    expect(api.calls).toHaveLength(1);
  });

  it("reads at most 4 pages a load, then offers Load more, which reads on from there", async () => {
    let page = 0;
    // Every ticket A$50 (A$53.50 all in): nothing is Free – A$25.
    const api = fakeApi(() => {
      page += 1;
      return { items: [publicEvent(page, { ticketTypes: [ticket({ priceCents: 5000 })] })], nextCursor: String(page * 50) };
    });
    const query = filterQuery({ ...NO_FILTERS, price: UP_TO_25 }, NOW);
    const load = await loadEventPages(api, query, START);
    expect(api.calls).toHaveLength(MAX_PAGES_PER_LOAD);
    expect(load).toMatchObject({ events: [], done: false, capped: true });
    await loadEventPages(api, query, load.position);
    expect(queryOf(api.calls[MAX_PAGES_PER_LOAD]?.path ?? "").cursor).toBe(String(MAX_PAGES_PER_LOAD * 50));
  });

  it("reads on past a page of only other dates of an event already read: the list, one card for them all, must grow", async () => {
    const date = (n: number) => publicEvent(n, { group: { id: "tour", moreDates: 9 } });
    const pages = [[date(1)], [date(2)], [date(3), publicEvent(4)], [publicEvent(5)]];
    const api = fakeApi((path) => {
      const at = Number(queryOf(path).cursor ?? 0);
      return { items: pages[at], nextCursor: String(at + 1) };
    });
    const first = await loadEventPages(api, { params: {} }, START);
    expect(api.calls).toHaveLength(1);
    const next = await loadEventPages(api, { params: {} }, first.position);
    expect(next.events.map((event) => event.id)).toEqual([eventId(2), eventId(3), eventId(4)]);
    expect(api.calls).toHaveLength(3);
    expect(next.capped).toBe(false);
  });

  it("offers Load more after 4 pages of one event's dates", async () => {
    let page = 0;
    const api = fakeApi(() => {
      page += 1;
      return { items: [publicEvent(page, { group: { id: "tour", moreDates: 9 } })], nextCursor: String(page) };
    });
    const first = await loadEventPages(api, { params: {} }, START);
    const next = await loadEventPages(api, { params: {} }, first.position);
    expect(api.calls).toHaveLength(1 + MAX_PAGES_PER_LOAD);
    expect(next).toMatchObject({ done: false, capped: true });
  });

  it("stops reading when its load is cancelled (the filters changed)", async () => {
    const controller = new AbortController();
    const api = fakeApi(() => {
      // The filters change while the first page is out.
      controller.abort();
      return { items: [publicEvent(1, { ticketTypes: [ticket({ priceCents: 5000 })] })], nextCursor: "50" };
    });
    const query = filterQuery({ ...NO_FILTERS, price: UP_TO_25 }, NOW);
    await expect(loadEventPages(api, query, START, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    // The first page came back after the cancel: no second one is asked for.
    expect(api.calls).toHaveLength(1);
  });
});
