import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryOptions } from "@/lib/server/db";
import { EVENT_GROUPS_TIMEOUT_MS } from "@/lib/server/event-groups";
import { followOrganiser, listFollowingEvents } from "@/lib/server/handlers/follows";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { getTrendingEvents } from "@/lib/server/handlers/trending";
import type { PublicEvent } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";
import { SHOW_YEAR } from "../test-utils/show-year";

/**
 * Grouping dates of the same event is optional (docs/architecture.md, "Dates of the same event"): when its own query
 * fails or is slow, every public read still answers with its events, without `group`, and the failure is reported.
 */

const reportServerError = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/server/monitoring", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/server/monitoring")>()),
  reportServerError,
}));

/** Answers the grouping query in the database's place; undefined to leave it alone. */
let grouping: ((signal: AbortSignal | undefined) => Promise<unknown[]>) | undefined;
let api: TestApi;
let reset: () => Promise<void>;
let organiser: { token: string; userId: string; organiserId: string };
let member: { token: string };
let events: { eventId: string; slug: string }[];
let logged: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi({
    query: <T>(text: string, params?: unknown[], options?: QueryOptions) =>
      grouping && text.includes("as upcoming")
        ? (grouping(options?.signal) as Promise<T[]>)
        : testDb.db.query<T>(text, params, options),
  });
});

beforeEach(async () => {
  grouping = undefined;
  await reset();
  const admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  events = [];
  for (const day of ["01", "02", "03"]) {
    events.push(
      await publishedEvent(api, organiser, admin, {
        title: "JME",
        start: { date: `${SHOW_YEAR}-03-${day}`, time: "20:00" },
        end: { date: `${SHOW_YEAR}-03-${day}`, time: "23:00" },
        ticketTypes: [{ id: "ga", name: "GA", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }],
      }),
    );
  }
  member = await api.signUp();
  await api.call(followOrganiser, { token: member.token, params: { organiserId: organiser.organiserId }, body: {} });
  await api.db.query(
    `insert into private.trending_snapshot (rank, event_id, score, computed_at)
     select row_number() over (order by starts_at), id, 1, now() from public.events`,
  );
  reportServerError.mockClear();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  logged.mockRestore();
});

/** The five public reads that add `group`, each answering its events. */
const ROUTES: Record<string, () => Promise<{ status: number; items: PublicEvent[] }>> = {
  "/api/events": async () => {
    const { status, body } = await api.call(listPublicEvents, { query: { upcoming: "1" } });
    return { status, items: body.items };
  },
  "/api/events/slug/[slug]": async () => {
    const { status, body } = await api.call(getPublicEventBySlug, { params: { slug: events[0].slug } });
    return { status, items: [body as PublicEvent] };
  },
  "/api/organisers/[id]": async () => {
    const { status, body } = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    return { status, items: body.upcomingEvents };
  },
  "/api/trending": async () => {
    const { status, body } = await api.call(getTrendingEvents);
    return { status, items: body.items?.map((item: { event: PublicEvent }) => item.event) };
  },
  "/api/me/following/events": async () => {
    const { status, body } = await api.call(listFollowingEvents, { token: member.token });
    return { status, items: body.items };
  },
};

/** Every route answers 200 with its events and no `group`, and says so once each in the log and error tracking. */
async function expectAnsweredWithoutGroups(message: RegExp) {
  const names = Object.keys(ROUTES);
  const answers = await Promise.all(names.map((name) => ROUTES[name]()));
  for (const [i, { status, items }] of answers.entries()) {
    expect(status, names[i]).toBe(200);
    expect(items.map((event) => event.eventId), names[i]).toEqual(
      (names[i].includes("slug") ? events.slice(0, 1) : events).map((event) => event.eventId),
    );
    for (const event of items) expect(event, names[i]).not.toHaveProperty("group");
  }
  expect(reportServerError).toHaveBeenCalledTimes(names.length);
  for (const call of reportServerError.mock.calls as unknown[][]) {
    expect((call[0] as Error).message).toMatch(message);
    expect(call.slice(1)).toEqual([{ method: "GET", path: expect.any(String) }, 200, expect.any(Function)]);
  }
  expect(logged).toHaveBeenCalledTimes(names.length);
}

describe("when the dates can't be grouped", () => {
  it("(the control: every one of them has a group when they can)", async () => {
    for (const [name, read] of Object.entries(ROUTES)) {
      const { status, items } = await read();
      expect(status, name).toBe(200);
      for (const event of items) expect(event.group, name).toMatchObject({ moreDates: 2 });
    }
    expect(reportServerError).not.toHaveBeenCalled();
  });

  it("every route still answers when the query fails", async () => {
    grouping = () => Promise.reject(new Error("canceling statement"));
    await expectAnsweredWithoutGroups(/canceling statement/);
  });

  it("every route still answers when the grouping itself throws", async () => {
    grouping = async () => events.map((event) => ({ id: event.eventId, organiserId: organiser.organiserId, title: null }));
    await expectAnsweredWithoutGroups(/null/);
  });

  it("every route still answers, and cancels the query, when it takes too long", { timeout: 30_000 }, async () => {
    const signals: (AbortSignal | undefined)[] = [];
    // Never settles, even once cancelled: the answer can't wait for that either.
    grouping = (signal) => {
      signals.push(signal);
      return new Promise(() => {});
    };
    await expectAnsweredWithoutGroups(new RegExp(`${EVENT_GROUPS_TIMEOUT_MS} ms`));
    expect(EVENT_GROUPS_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, true, true, true]);
  });
});
