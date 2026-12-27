import type { Page } from "@playwright/test";
import { orderFingerprint } from "@/lib/order-fingerprint";
import { sampleEvents } from "@/lib/sample-events";

/**
 * An order's page (/checkout/success) with Who's Going behind it, for e2e/easier-going-opt-in.spec.ts: /api and
 * Supabase Auth are answered here, and the answers keep up with what's sent (a profile made, an opt-in, an undo).
 */

export const ORDER_ID = `ord_${"5a4e".repeat(8)}`;
export const SUCCESS = `/checkout/success?session_id=${ORDER_ID}`;
export const TICKET_CODE = "7KQM-2HXD";

/** The account the order was bought with. */
const BUYER = "alex@example.com";
const HOUR = 3_600_000;
const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");

export interface GoingWorld {
  profile: string | null;
  going: boolean;
  eligible: boolean;
  /** Adding yourself needs a ticket (GOING_NEEDS_TICKET=1): an account that isn't eligible hasn't got one. */
  needsTicket: boolean;
  closed: boolean;
  /** Others going: over two, the count shows. */
  others: string[];
  /** The status for GET …/going/me, or for PUT / DELETE, while it's failing. */
  failLookup: number | null;
  failChange: number | null;
  /** Who's Going requests that change something, in order: "PUT going", "PUT profile {…}", "DELETE going". */
  changes: string[];
}

function session(email: string) {
  const at = Math.floor(Date.now() / 1000);
  return {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: at + 31_536_000,
    refresh_token: "r",
    user: {
      id: `u-${email}`,
      aud: "authenticated",
      role: "authenticated",
      email,
      email_confirmed_at: new Date((at - 86_400) * 1000).toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      identities: [],
      created_at: new Date((at - 86_400) * 1000).toISOString(),
    },
  };
}

export async function mockBookedGoing(
  page: Page,
  {
    signedIn = true,
    justBought = true,
    ...start
  }: Partial<Omit<GoingWorld, "changes">> & { signedIn?: boolean; /** This tab checked the order out, so its page opens on "You’re in." */ justBought?: boolean } = {},
): Promise<GoingWorld> {
  const world: GoingWorld = { profile: "Alex D", going: false, eligible: true, needsTicket: false, closed: false, others: ["Kai A", "Ana B", "Jo C"], failLookup: null, failChange: null, changes: [], ...start };
  const sample = sampleEvents.find((e) => e.slug === "neon-static");
  if (!sample) throw new Error("no sample neon-static");
  const startsAt = new Date(Date.now() + 7 * 24 * HOUR).toISOString();
  const endsAt = new Date(Date.now() + (7 * 24 + 4) * HOUR).toISOString();
  const event = {
    organiserId: "org-demo",
    eventId: sample.id,
    slug: sample.slug,
    title: sample.title,
    description: sample.description,
    category: sample.category,
    venueName: sample.venueName,
    venueAddress: sample.venueAddress,
    suburb: sample.suburb,
    startsAt,
    endsAt,
    organiserName: sample.organiserName,
    imageUrl: "/events/street-market.jpg",
    ticketTypes: sample.ticketTypes,
    soldOut: false,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
  const order = {
    status: "paid",
    reference: "#7C1F2E0A",
    eventTitle: sample.title,
    eventSlug: sample.slug,
    eventListed: true,
    eventStartsAt: startsAt,
    eventEndsAt: endsAt,
    venueName: sample.venueName,
    suburb: sample.suburb,
    maskedEmail: "a***@example.com",
    buyerName: "Alex Doe",
    subtotalCents: 0,
    buyerFeeCents: 0,
    totalCents: 0,
    tickets: [{ ticketCode: TICKET_CODE, ticketTypeName: "General admission", checkedInAt: null }],
  };
  const profile = () => ({ displayName: world.profile, suspended: false, createdAt: startsAt, updatedAt: startsAt });
  const me = () => ({ going: world.going, eligible: world.eligible, hasProfile: world.profile !== null, ...(world.needsTicket && !world.eligible ? { needs: "ticket" } : {}) });

  const summary = () => {
    const count = world.closed ? 0 : world.others.length + (world.going ? 1 : 0);
    return { closed: world.closed, countHidden: !world.closed && count < 3, count: count < 3 ? 0 : count, ...(world.needsTicket ? { needsTicket: true } : {}) };
  };

  await page.route(/arcgisonline/, (route) => route.abort());
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith("/auth/v1/token") ? session((route.request().postDataJSON() as { email?: string } | null)?.email ?? BUYER) : {} }));
  await page.route("**/story-card?**", (route) => route.fulfill({ contentType: "image/jpeg", body: JPEG }));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (path === `/api/events/slug/${event.slug}`) return route.fulfill({ json: event });
    if (path === `/api/orders/by-session/${ORDER_ID}`) return route.fulfill({ json: order });
    if (path === `/api/events/${event.eventId}/going`) return route.fulfill({ json: summary() });
    if (path === `/api/events/${event.eventId}/going/attendees`) {
      return world.profile === null
        ? route.fulfill({ status: 403, json: { error: "Create a profile to see who's going." } })
        : route.fulfill({ json: { items: world.others.map((displayName, i) => ({ attendeeId: `a${i}`, displayName, isYou: false })) } });
    }
    if (path === `/api/events/${event.eventId}/going/me`) {
      if (method === "GET") return world.failLookup ? route.fulfill({ status: world.failLookup, json: { error: "no" } }) : route.fulfill({ json: me() });
      world.changes.push(`${method} going`);
      if (world.failChange) return route.fulfill({ status: world.failChange, json: { error: "no" } });
      world.going = method === "PUT";
      return route.fulfill({ json: me() });
    }
    if (path === "/api/profiles/me") {
      if (method === "PUT") {
        const body = request.postDataJSON() as { displayName: string };
        world.changes.push(`PUT profile ${JSON.stringify(body)}`);
        world.profile = body.displayName;
      }
      return world.profile === null ? route.fulfill({ status: 404, json: { error: "No profile." } }) : route.fulfill({ json: profile() });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  if (signedIn) await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session(BUYER));
  if (justBought) {
    // The note the checkout leaves in this tab (lib/share-prompt.ts), once.
    await page.addInitScript((f) => {
      const key = "sheltuh:share-prompt:v1";
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify([{ f, asked: false }]));
    }, orderFingerprint(ORDER_ID));
  }
  return world;
}
