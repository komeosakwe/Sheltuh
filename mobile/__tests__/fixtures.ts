import type { AdminEventRecord, OrganiserEventSummary } from "~/shared";

/** One of the organiser's own events (lib/api/types.ts OrganiserEventSummary), Melbourne by default. */
export function summaryItem(overrides: Partial<OrganiserEventSummary> = {}): OrganiserEventSummary {
  return {
    eventId: "ev-own",
    title: "Basement jazz",
    slug: "basement-jazz",
    stage: "live",
    startsAt: "2026-11-28T08:00:00.000Z",
    endsAt: "2026-11-28T12:00:00.000Z",
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "The Jazzlab",
    suburb: "Brunswick",
    ticketingMode: "sheltuh",
    free: false,
    ticketsSold: 10,
    capacity: 100,
    grossCents: 0,
    netCents: 0,
    ...overrides,
  };
}

/** A platform-managed organiser's published event, as the admin list sends it. */
export function adminRecord(overrides: Partial<AdminEventRecord> = {}): AdminEventRecord {
  return {
    organiserId: "org-platform",
    eventId: "ev-admin",
    slug: "street-party",
    title: "Street party",
    description: "",
    category: "pop-up",
    venueName: "Hosier Lane",
    venueAddress: "Hosier Lane",
    suburb: "Melbourne",
    state: "VIC",
    timeZone: "Australia/Melbourne",
    startsAt: "2026-11-28T09:30:00.000Z",
    endsAt: "2026-11-28T13:00:00.000Z",
    organiserName: "Sheltüh",
    ticketTypes: [],
    ticketingMode: "sheltuh",
    status: "published",
    moderationLog: [],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    organiserPlatformManaged: true,
    curation: { boost: 1, excluded: false },
    ...overrides,
  };
}
