import type { ApiClient, RequestOptions } from "~/api/client";
import type { PublicEvent, PublicTicketType } from "~/shared";

/** A uuid for the nth event (the API's ids are uuids; the wrappers refuse anything else). */
export const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const HOST_ID = "11111111-1111-4111-8111-111111111111";

export function ticket(overrides: Partial<PublicTicketType> = {}): PublicTicketType {
  return { id: "t1", name: "General admission", priceCents: 2300, feePolicy: "buyer-pays", quantityAvailable: 100, soldOut: false, ...overrides };
}

/** A published event as GET /api/events sends it: Sat 14 Nov 2026, 5pm to 9pm in Melbourne, A$23 buyer-pays. */
export function publicEvent(n = 1, overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    organiserId: HOST_ID,
    eventId: eventId(n),
    slug: `event-${n}`,
    title: `Event ${n}`,
    description: "",
    category: "live-music",
    venueName: "Interconnect Studio",
    venueAddress: "1 Test St",
    suburb: "Coburg North",
    state: "VIC",
    timeZone: "Australia/Melbourne",
    startsAt: "2026-11-14T06:00:00.000Z",
    endsAt: "2026-11-14T10:00:00.000Z",
    organiserName: "Here & Now Collective",
    imageUrl: `/api/events/${eventId(n)}/image?v=1`,
    ticketTypes: [ticket()],
    soldOut: false,
    ticketingMode: "sheltuh",
    externalProvider: null,
    ...overrides,
  };
}

export interface Call {
  path: string;
  options: RequestOptions;
}

/**
 * An ApiClient whose `request` answers from `route` (throw to fail), recording each call. Absolute asset URLs as
 * the real client makes them.
 */
export function fakeApi(route: (path: string, options: RequestOptions) => unknown | Promise<unknown>): ApiClient & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    origin: "https://sheltuh.example",
    assetUrl: (path) => (path && path.startsWith("/") && !path.startsWith("//") ? `https://sheltuh.example${path}` : undefined),
    request: async <T,>(path: string, options: RequestOptions = {}) => {
      calls.push({ path, options });
      if (options.signal?.aborted) throw Object.assign(new Error("The request was cancelled."), { name: "AbortError" });
      return (await route(path, options)) as T;
    },
  };
}

/** The query of a recorded `/events?…` call, as an object. */
export function queryOf(path: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(path.split("?")[1] ?? ""));
}
