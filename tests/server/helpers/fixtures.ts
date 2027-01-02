import { findLocality } from "@/lib/location";
import { adminApproveEvent, adminApproveOrganiser } from "@/lib/server/handlers/admin";
import { publishEvent } from "@/lib/server/handlers/event-publish";
import { createEventDraft, submitEventForReview } from "@/lib/server/handlers/events";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { listingFieldsReady } from "@/lib/server/listing-fields";
import { generateTicketCode } from "@/lib/server/ticket-issuance";
import type { EventRecord } from "@/lib/server/types";
import type { TestApi } from "./api";
import { SHOW_YEAR } from "../../test-utils/show-year";

export const application = {
  displayName: "Static Collective",
  contactEmail: "hello@static.example",
  description: "Warehouse gigs in Collingwood.",
  categories: ["live-music"],
  websiteUrl: "https://static.example",
};

/**
 * eventInput's About: as long as a listing needs (lib/listing-requirements.ts: at least 50 words), so a draft made
 * from it can be published or submitted.
 */
export const LISTING_DESCRIPTION = [
  "Four bands, one warehouse.",
  "Static Collective brings four of Melbourne's loudest new bands to the Tote for one long night of guitars, feedback and sweat.",
  "Doors open at eight, the first band is on at half past, and the headliner closes the night just before half past eleven.",
  "Expect fuzz, big choruses and a crowd that sings along, with merch from every band at the back bar and cheap drinks until nine.",
  "Bring earplugs, comfortable shoes and your friends, and come early if you want a spot near the stage, because it fills fast.",
  "Tickets include entry to every set, all night long.",
].join(" ");

export function eventInput(overrides: Record<string, unknown> = {}) {
  return {
    title: "Neon Static",
    // Long enough to publish (lib/listing-requirements.ts: 50 words), starting "Four bands, one warehouse."
    description: LISTING_DESCRIPTION,
    category: "live-music",
    venueName: "The Tote",
    venueAddress: "71 Johnston St",
    suburb: "Collingwood",
    start: { date: `${SHOW_YEAR}-03-06`, time: "20:00" },
    end: { date: `${SHOW_YEAR}-03-06`, time: "23:30" },
    ticketTypes: [
      { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
    ],
    ...overrides,
  };
}

/**
 * What an organiser's publish or submit needs besides the event itself and its About (eventInput's is long enough;
 * lib/listing-requirements.ts): a summary, access details and an age limit. draftEvent adds whichever its overrides
 * don't set.
 */
export const LISTING_COMPLETE = {
  summary: "Four new bands, one warehouse, one long night.",
  accessDetails: "Step-free entry from the street. Accessible toilet.",
  ageRestriction: "18_plus",
} as const;

export async function signUpAdmin(api: TestApi) {
  return api.signUp({ admin: true });
}

/**
 * A signed-up user with an admin-approved organiser application. It has a
 * profile picture (giveOrganiserLogo), which publishing and submitting events
 * need (lib/server/logo-refusal.ts), unless `options.logo` is false. Sale
 * emails are off for them unless `saleEmails: true`, so the paid orders of
 * tests that aren't about those don't email the host too (as TestApi.signUp
 * does for the onboarding emails); host-sale-emails.test.ts turns them on.
 */
export async function approvedOrganiser(
  api: TestApi,
  admin: { token: string },
  overrides: Record<string, unknown> = {},
  options: { logo?: boolean; saleEmails?: boolean } = {},
) {
  const user = await api.signUp();
  const applied = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, ...overrides } });
  const organiserId = applied.body.organiserId as string;
  await api.call(adminApproveOrganiser, { token: admin.token, params: { organiserId }, method: "POST" });
  if (options.logo !== false) await giveOrganiserLogo(api, organiserId);
  if (!options.saleEmails) await api.db.query(`insert into private.host_sale_email_opt_outs (organiser_id) values ($1)`, [organiserId]);
  return { ...user, organiserId };
}

/**
 * Stores a logo for the organiser directly (placeholder bytes, not an image:
 * for tests that only need the organiser to have one; PUT /organisers/me/logo
 * is tested in organiser-logos.test.ts), without logging it, as a logo from
 * before the profile edit log would be.
 */
export async function giveOrganiserLogo(api: TestApi, organiserId: string) {
  await api.db.query(
    `insert into private.organiser_logos (organiser_id, image, thumb) values ($1, decode('00', 'hex'), decode('00', 'hex'))
     on conflict (organiser_id) do nothing`,
    [organiserId],
  );
}

/**
 * Deletes the organiser's logo directly: an organiser from before profile
 * pictures were required (or one who removed theirs), whose events are
 * already live.
 */
export async function removeOrganiserLogo(api: TestApi, organiserId: string) {
  await api.db.query(`delete from private.organiser_logos where organiser_id = $1`, [organiserId]);
}

/**
 * The organiser's manual pin at the centre of `suburb` in `state` (Victoria
 * when no state is given: what the API reads a body without one as), found as
 * the API finds it; null when the suburb isn't one in that state. A pin at the
 * suburb's own centre is always within its reach (lib/location.ts
 * isPinNearLocality).
 */
export function suburbPin(suburb: unknown, state: unknown = "VIC"): { source: "manual_pin"; pin: { lat: number; lng: number } } | null {
  if (typeof suburb !== "string" || typeof state !== "string") return null;
  for (const text of [`${suburb} ${state}`, suburb]) {
    const place = findLocality(text);
    if (place?.state === state) {
      return { source: "manual_pin", pin: { lat: Math.round(place.lat * 1e6) / 1e6, lng: Math.round(place.lng * 1e6) / 1e6 } };
    }
  }
  return null;
}

/**
 * A draft, as the organiser saved it. Publishing or submitting needs a
 * confirmed venue location (`location_required`), so unless `overrides` says
 * otherwise (`location`, null for none) it has the organiser's manual pin at
 * its suburb's centre (suburbPin; none when the suburb isn't found, e.g. a
 * validation test's placeholder).
 */
export async function draftEvent(api: TestApi, organiser: { token: string }, overrides: Record<string, unknown> = {}) {
  const body: Record<string, unknown> = eventInput(overrides);
  // Ready to publish (LISTING_COMPLETE, and eventInput's About) unless the overrides say otherwise. Before the listing fields' migration the
  // summary and access details can't be saved (a 503), and aren't needed to publish then.
  const listingFields = await listingFieldsReady(api.db);
  for (const [key, value] of Object.entries(LISTING_COMPLETE)) {
    if (key in overrides) continue;
    if (!listingFields && (key === "summary" || key === "accessDetails")) continue;
    body[key] = value;
  }
  if (!("location" in overrides)) {
    const location = suburbPin(body.suburb, body.state ?? "VIC");
    if (location) body.location = location;
  }
  const res = await api.call(createEventDraft, { token: organiser.token, body });
  if (res.status !== 201) throw new Error(`createEventDraft failed: ${JSON.stringify(res.body)}`);
  return res.body as EventRecord;
}

/**
 * Sets a published event's About directly, as an organiser's live edit or an admin's edit may after it went live
 * (publishing needs 50 words; nothing after it does): for tests about how a short or particular About is shown.
 */
export async function setLiveDescription(api: TestApi, eventId: string, description: string) {
  await api.db.query(`update public.events set description = $2 where id = $1 and status = 'published'`, [eventId, description]);
}

export async function publishedEvent(
  api: TestApi,
  organiser: { token: string },
  admin: { token: string },
  overrides: Record<string, unknown> = {},
) {
  const draft = await draftEvent(api, organiser, overrides);
  // A paid event can only be submitted once its organiser can be paid out
  // (private.submit_event), so an organiser selling paid tickets has set up
  // payouts first. Tests of an organiser whose payouts are off since then use
  // disablePayouts after this.
  if (hasPaidSheltuhTickets(draft)) await setUpPayouts(api, draft.organiserId);
  const params = { eventId: draft.eventId };
  const submitted = await api.call(submitEventForReview, { token: organiser.token, params, method: "POST" });
  if (submitted.status !== 200) throw new Error(`submitEventForReview failed: ${submitted.status} ${JSON.stringify(submitted.body)}`);
  const res = await api.call(adminApproveEvent, { token: admin.token, params, method: "POST" });
  return res.body as EventRecord;
}

/**
 * A draft the organiser published themselves (POST /api/events/{id}/publish:
 * live without review, logged `approved` by their own account), setting up
 * their payouts first if it has paid tickets, as publishedEvent does. Throws
 * unless it went live (not to review): use a fresh organiser for each one past
 * the per-account cap, and for paid Sheltüh tickets, approve a paid event of
 * the organiser's first (publishedEvent): their first one goes to review.
 */
export async function selfPublishedEvent(
  api: TestApi,
  organiser: { token: string },
  overrides: Record<string, unknown> = {},
) {
  const draft = await draftEvent(api, organiser, overrides);
  if (hasPaidSheltuhTickets(draft)) await setUpPayouts(api, draft.organiserId);
  const res = await api.call(publishEvent, { token: organiser.token, params: { eventId: draft.eventId }, method: "POST" });
  if (res.status !== 200 || res.body.status !== "published") {
    throw new Error(`publishEvent didn't publish: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body as EventRecord;
}

function hasPaidSheltuhTickets(event: EventRecord): boolean {
  return (event.ticketingMode ?? "sheltuh") === "sheltuh" && event.ticketTypes.some((t) => t.priceCents > 0);
}

/**
 * Payouts on for an organiser that doesn't have them yet, keeping any Stripe
 * account it has (or giving it one of its own: account ids are unique, so
 * unlike enablePayouts this works for any number of organisers). A paid
 * event can only be submitted or published once its organiser has them.
 */
export async function setUpPayouts(api: TestApi, organiserId: string) {
  await api.db.query(
    `update public.organisers
        set stripe_account_id = coalesce(stripe_account_id, 'acct_test_' || replace(id::text, '-', '')),
            payouts_enabled = true
      where id = $1 and not payouts_enabled`,
    [organiserId],
  );
}

/**
 * Payouts off again (Stripe restricted the account, say) for an organiser
 * whose paid event is already submitted or published.
 */
export async function disablePayouts(api: TestApi, organiserId: string) {
  await api.db.query(`update public.organisers set payouts_enabled = false where id = $1`, [organiserId]);
}

/** Marks an organiser's Stripe Connect account ready to take payments. */
export async function enablePayouts(api: TestApi, organiserId: string) {
  await api.db.query(
    `update public.organisers set stripe_account_id = 'acct_test_1', payouts_enabled = true where id = $1`,
    [organiserId],
  );
}

/**
 * Inserts an order straight into the database in any status, for tests that
 * only care that "an order with this email and status exists" (e.g. Who's
 * Going eligibility). Real checkouts go through createCheckout. A paid order
 * gets one ticket of the event's first ticket type, as a real one always has
 * tickets (holding a ticket is per ticket: private.member_held_tickets);
 * `tickets: 0` for none.
 */
export async function insertOrder(
  api: TestApi,
  event: { eventId: string; organiserId: string },
  buyerEmail: string | null,
  status: "pending" | "paid" | "failed" | "oversold_refund_required" | "refunded" = "paid",
  { tickets = status === "paid" ? 1 : 0, buyerName = null }: { tickets?: number; buyerName?: string | null } = {},
) {
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
  await api.db.query(
    `insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, line_items,
       subtotal_cents, buyer_fee_cents, total_cents, application_fee_cents, status, buyer_name)
     values ($1, $2, $3, 'Test event', $4, '[]'::jsonb, 0, 0, 0, 0, $5::public.order_status, $6)`,
    [orderId, event.eventId, event.organiserId, buyerEmail, status, buyerName],
  );
  for (let i = 0; i < tickets; i += 1) {
    await api.db.query(
      `insert into public.tickets (code, order_id, event_id, ticket_type_id, ticket_type_name)
       select $1, $2, tt.event_id, tt.id, tt.name from public.ticket_types tt
        where tt.event_id = $3 order by tt.position, tt.id limit 1`,
      [generateTicketCode(), orderId, event.eventId],
    );
  }
  return orderId;
}

/**
 * The Organiser card's extras, which only GET /events/slug/{slug} carries
 * (tests/server/organiser-socials.test.ts): an approved organiser's website,
 * social links and bio excerpt.
 */
export const HOST_CARD_KEYS = ["organiserWebsiteUrl", "organiserSocialLinks", "organiserBio"] as const;

/** A single-event payload without the Organiser card's extras: a list item's shape, to compare with the feed. */
export function withoutHostCard(event: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(event).filter(([key]) => !(HOST_CARD_KEYS as readonly string[]).includes(key)));
}

/**
 * Lapses general admission holds (private.ticket_holds, 20261230000000_ga_ticket_holds.sql), as if their 20 minutes
 * had passed: one order's, or every order's of an event. For tests of what the holds leave to the refund backstop:
 * a payment that arrives after its checkout's hold lapsed, racing another checkout for the last tickets.
 */
export async function lapseTicketHolds(api: TestApi, of: { orderId: string } | { eventId: string }) {
  await api.db.query(
    `update private.ticket_holds set expires_at = now() - interval '1 second'
      where ${"orderId" in of ? "order_id" : "event_id::text"} = $1 and expires_at > now() - interval '1 second'`,
    ["orderId" in of ? of.orderId : of.eventId],
  );
}
