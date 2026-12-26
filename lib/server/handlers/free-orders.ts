import { createHash, randomBytes } from "node:crypto";
import { MAX_FREE_TICKETS_PER_ORDER } from "@/lib/api/types";
import { AuthUnavailableError, type Caller } from "../auth";
import {
  CHECKOUT_ATTEMPT,
  peekCheckoutAttempt,
  replayAccessSecret,
  settledAttemptResponse,
  type PeekedAttempt,
  type RequestClient,
} from "../checkout-attempts";
import { pgConstraint, pgErrorCode, PG_UNDEFINED_FUNCTION, PG_UNIQUE_VIOLATION, type Db } from "../db";
import { overClientLimits, reachedClientLimit } from "../client-limits";
import type { Deps } from "../deps";
import type { EmailMessage } from "../email";
import { redactForLog } from "../email-address";
import { sendOrderEmailsSoon } from "../email-outbox";
import { buildFreeConfirmationEmail, freeOrderConfirmLink } from "../free-confirmation-email";
import { HttpError, PRIVATE_NO_STORE, readJson, tooManyRequests, windowSeconds } from "../http";
import { recordOrderAccountSoon } from "../order-account";
import { raiseOpsNotice } from "../ops-notice";
import { orderReference } from "../order-reference";
import { promoCodeBusyAtConfirm } from "../promo-codes";
import type { Handler } from "../route";
import { issueTickets } from "../ticket-issuance";
import type { CheckoutResult, EventRecord, IssuedTicket, OrderLineItem, SeatErrorDetails, TicketSeat } from "../types";
import { fail } from "../validation";
import { EVENT_ENDED } from "./event-queries";

/**
 * Free tickets (docs/architecture.md, "Free tickets"). A signed-in member
 * booking with their own verified email gets them straight away; anyone
 * else confirms by an emailed link first. See
 * supabase/migrations/20261014000100_free_order_protection.sql.
 */
export const FREE_LIMITS = {
  perOrder: MAX_FREE_TICKETS_PER_ORDER,
  perPersonPerEvent: 4,
  memberDaily: { hits: 10, window: "24 hours" },
  addressHourly: { hits: 3, window: "1 hour" },
  /**
   * Guest confirmation emails, platform-wide. They share the Workspace SMTP
   * quota (about 2,000 a day) with ticket emails, so these keep most of it for
   * those (docs/architecture.md, "Accepted risks (free tickets)"). Change the
   * daily one together with the delegating request_free_order in
   * supabase/migrations/20261017000000_free_order_caps.sql.
   */
  platformHourly: { hits: 60, window: "1 hour" },
  platformDaily: { hits: 400, window: "24 hours" },
  /**
   * Guest bookings per visitor (their keyed IP address, ../client-limits.ts),
   * so one can't use up the platform's whole day. A door is the case it must
   * never stop: a queue on the venue's Wi-Fi, or on one phone network, is one
   * address. So there's no hourly limit (the platform's own hour, everyone's,
   * is reached first), and a day's is five of those hours in a row, more
   * than one evening can use. Only bookings sent a link count. Members
   * booking with their own email aren't counted.
   */
  perClient: [{ bucket: "free_guest_bookings:day", hits: 300, window: "24 hours" }],
  /**
   * Guest bookings with an Idempotency-Key by one visitor for one address,
   * counted alike whether a link was sent or the address had used up its own
   * (addressHourly). Each is recorded under its key, and the second kind
   * counts towards nothing else, so this is what bounds those records
   * (private.request_free_order_once counts it, with the booking). By
   * address too, so nobody else on a shared connection is held up.
   */
  perClientAddress: { hits: 10, window: "1 hour" },
  confirmHours: 24,
} as const;

/** 32 random bytes, base64url: 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const newLinkToken = () => randomBytes(32).toString("base64url");

const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

function successUrl(deps: Deps, orderId: string) {
  return `${deps.siteUrl()}/checkout/success?session_id=${orderId}`;
}

/**
 * Runs a fulfilment with freshly issued ticket codes, once more with new
 * ones if a code clashed with an existing ticket (40 random bits: rare, but
 * a clash would otherwise fail the whole order).
 */
export async function withTicketCodes<T>(lineItems: OrderLineItem[], fulfil: (tickets: IssuedTicket[]) => Promise<T>) {
  try {
    return await fulfil(issueTickets(lineItems));
  } catch (err) {
    if (pgErrorCode(err) !== PG_UNIQUE_VIOLATION || pgConstraint(err) !== "tickets_pkey") throw err;
    return fulfil(issueTickets(lineItems));
  }
}

async function recordRefusal(deps: Deps, reason: string) {
  await deps.db.query(`select private.record_free_order_refusal($1)`, [reason]);
}

/** The caller, if the request carries a valid token; a bad or missing one just means "guest". */
export async function optionalCaller(req: Request, deps: Deps): Promise<Caller | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  return token ? deps.verifyAccessToken(token) : null;
}

/**
 * As optionalCaller, for a free checkout: 503 `auth_unavailable` when a token
 * was sent but couldn't be checked (Supabase Auth is failing). Taken for a
 * guest, a member would be refused their own order, or sent a link for a
 * second one; a 503 keeps the client's key, so it can simply try again.
 */
async function checkoutCaller(req: Request, deps: Deps): Promise<Caller | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  try {
    return await deps.checkAccessToken(token);
  } catch (err) {
    if (!(err instanceof AuthUnavailableError)) throw err;
    throw new HttpError(
      503,
      "We couldn't check that you're signed in. Try again in a moment.",
      undefined,
      { code: "auth_unavailable" },
      { "retry-after": String(CHECKOUT_ATTEMPT.retryAfterSeconds) },
    );
  }
}

export const FREE_PER_ORDER_LIMIT = `You can book up to ${FREE_LIMITS.perOrder} free tickets at a time.`;

/**
 * At most FREE_LIMITS.perOrder free (A$0) tickets in any order, paid or free:
 * 400 with fieldErrors.lineItems otherwise. Paid orders are bound by their
 * Stripe payment, so this is their only free-ticket limit; the per-person
 * allowance and the emailed confirmation are for wholly free orders.
 */
export async function assertFreeTicketsPerOrder(deps: Deps, lineItems: OrderLineItem[]): Promise<void> {
  const free = lineItems.reduce((n, l) => (l.unitPriceCents === 0 ? n + l.quantity : n), 0);
  if (free > FREE_LIMITS.perOrder) {
    await recordRefusal(deps, "order_too_large");
    fail({ lineItems: FREE_PER_ORDER_LIMIT });
  }
}

const SOLD_OUT = "Those tickets just ran out.";
/** A guest's link while other people's checkouts hold the tickets: the booking is kept, as they may come back. */
const TICKETS_HELD_AT_CONFIRM =
  "The last of these tickets are in other people's baskets right now, so nothing was booked. Try this link again in a few minutes: any they don't buy come back.";
const LINK_NOT_FOUND = "This link isn't valid. Check it's the whole link from your email.";
const PERSON_LIMIT = `You can have up to ${FREE_LIMITS.perPersonPerEvent} free tickets for this event, and this email address already has them.`;

/** A checkout's Idempotency-Key, with what its attempt is matched on (../checkout-attempts.ts). */
export interface CheckoutKey {
  key: string;
  fingerprint: string;
  client: RequestClient;
}

const OTHER_ACCOUNT = "This booking was started from another account. Start a new booking.";
/** Signed out since: their tickets are in My tickets (and their inbox), so booking again would be a second order. */
const SIGNED_OUT = "This booking was started while signed in. Sign in, then look in My tickets before booking again.";
const BOOKING_CANCELLED = "This booking was cancelled, so it has no tickets. Book again if you still want tickets.";

const REPLAYED = { ...PRIVATE_NO_STORE, "idempotent-replayed": "true" };

/** A guest's 202, the same whether a link was sent or the address already had its links for the hour. */
const CONFIRMATION_SENT: CheckoutResult = { status: "confirmation_sent", expiresInHours: FREE_LIMITS.confirmHours };

/**
 * The answer to a checkout whose key already has an attempt, free or paid
 * (whichever the basket is now: a ticket's price may have changed between two
 * tries), or undefined to go ahead (a paid attempt that may be retried).
 *
 * A free attempt answers as it did the first time (the same status and body,
 * `Idempotent-Replayed: true`), booking and counting nothing:
 * - a member's order only to the account that placed it: its URL holds the
 *   order id, which opens the order. Bound to the account, not the connection
 *   as a paid attempt is, so a phone moving from wifi to mobile data still
 *   gets its order. Anyone else: 409 `checkout_other_client`, nothing given
 *   out; 503 when their token couldn't be checked (checkoutCaller).
 * - a guest's "check your email" to whoever sends the same key and basket
 *   (the email included): it names no order and says nothing about one. If
 *   the link was never sent (the first request lost the database's answer, or
 *   stopped), this one sends it (renewLink); the answer is the same.
 * Another basket is a 422 `idempotency_key_reused`; an order since refunded,
 * or gone, or a link since lapsed, is a 409 as for a paid checkout.
 */
export async function answerFromAttempt(
  req: Request,
  deps: Deps,
  event: EventRecord,
  attempt: PeekedAttempt,
  { key, client }: CheckoutKey,
): Promise<Response | undefined> {
  const settled = (state: string) => settledAttemptResponse(deps.db, { ...attempt, state }, replayAccessSecret(deps, client));
  if (!attempt.free_answer) return settled(attempt.state);
  if (!attempt.same_basket) return settled("mismatch");
  if (attempt.free_answer === "confirmation_sent") {
    if (attempt.lapsed) return settled("expired");
    // Fingerprints cover the event, so `event` is the booking's own.
    if (attempt.link_unsent) await renewLink(deps, event, key);
    return Response.json(CONFIRMATION_SENT, { status: 202, headers: REPLAYED });
  }
  const caller = await checkoutCaller(req, deps);
  if (!caller || caller.userId !== attempt.member_id) {
    throw new HttpError(409, caller ? OTHER_ACCOUNT : SIGNED_OUT, undefined, { code: "checkout_other_client" });
  }
  if (attempt.order_status === "paid" && attempt.order_id) {
    return Response.json({ url: successUrl(deps, attempt.order_id) } satisfies CheckoutResult, { status: 201, headers: REPLAYED });
  }
  if (attempt.order_status === "refunded") throw new HttpError(409, BOOKING_CANCELLED, undefined, { code: "checkout_completed" });
  return settled("expired");
}

/** Sends a guest's link that was never sent, with a new token (nothing when another request got there first). */
async function renewLink(deps: Deps, event: EventRecord, key: string) {
  const token = newLinkToken();
  const [order] = await deps.db.query<{ order_id: string | null; line_items: OrderLineItem[]; buyer_email: string; seat_ids: string[] | null }>(
    `select order_id, line_items, buyer_email, seat_ids from private.renew_free_order_link($1::uuid, $2, $3::interval)`,
    [key, hashToken(token), `${FREE_LIMITS.confirmHours} hours`],
  );
  if (!order?.order_id) return;
  const labels = order.seat_ids
    ? await deps.db.query<TicketSeat>(
        `select s.section_label as section, s.row_label as "row", s.seat_label as seat, s.kind
           from public.event_seats s where s.event_id = $1 and s.id = any($2::text[]) order by s.position`,
        [event.eventId, order.seat_ids],
      )
    : undefined;
  sendLinkSoon(deps, { orderId: order.order_id, event, lineItems: order.line_items, buyerEmail: order.buyer_email, labels, token, key });
}

/**
 * Runs a free checkout's checks and booking. A request refused (409) because
 * its own twin just took the last tickets, or the seats, gets the twin's
 * answer instead.
 */
export async function orTwinsAnswer(
  req: Request,
  deps: Deps,
  event: EventRecord,
  attempt: CheckoutKey | null,
  work: () => Promise<Response>,
): Promise<Response> {
  try {
    return await work();
  } catch (err) {
    if (!attempt || !(err instanceof HttpError) || err.statusCode !== 409) throw err;
    const twin = await peekCheckoutAttempt(deps.db, attempt.key, attempt.fingerprint, attempt.client.key);
    const answer = twin && (await answerFromAttempt(req, deps, event, twin, attempt));
    if (answer) return answer;
    throw err;
  }
}

/** The answer when the database found the key used already (`existing`). */
async function existingAttemptAnswer(req: Request, deps: Deps, event: EventRecord, key: CheckoutKey): Promise<Response> {
  const attempt = await peekCheckoutAttempt(deps.db, key.key, key.fingerprint, key.client.key);
  const answer = attempt && (await answerFromAttempt(req, deps, event, attempt, key));
  if (answer) return answer;
  // A paid checkout that failed while its tickets became free: this key is done with.
  throw new HttpError(409, "This checkout has ended. Start a new checkout.", undefined, { code: "checkout_expired" });
}

/** The functions the once-per-key calls below need, as 20261225000000_free_order_keys.sql makes them. Exported for its test. */
export const FREE_KEY_FUNCTIONS = [
  `private.place_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, uuid, jsonb,
     integer, integer, interval, text[], text)`,
  `private.request_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, text, interval,
     integer, interval, integer, interval, integer, interval, text[], text, text, integer, interval)`,
];

/** Logged once per process while the database lacks the migration. */
let keysMissingWarned = false;

/** True when `err` is an undefined function and the catalogue confirms 20261225000000_free_order_keys.sql isn't applied. */
async function freeKeysMissing(db: Db, err: unknown): Promise<boolean> {
  if (pgErrorCode(err) !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select to_regprocedure($1::text) is null or to_regprocedure($2::text) is null as missing`,
      FREE_KEY_FUNCTIONS,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!keysMissingWarned) {
    keysMissingWarned = true;
    console.warn("Free orders: migration 20261225000000_free_order_keys.sql isn't applied; the Idempotency-Key is ignored until it is.");
  }
  return true;
}

/**
 * Books through `once` (the database's once-per-key form) when the request
 * has a key, or through `plain`: without one, and, as before keys were
 * honoured, on a database without the migration (`once` then did nothing).
 */
async function oncePerKey<T>(
  db: Db,
  attempt: CheckoutKey | null,
  once: (keyParams: [key: string, fingerprint: string]) => Promise<T>,
  plain: () => Promise<T>,
): Promise<T> {
  if (!attempt) return plain();
  try {
    return await once([attempt.key, attempt.fingerprint]);
  } catch (err) {
    if (!(await freeKeysMissing(db, err))) throw err;
    return plain();
  }
}

const CLIENT_LIMIT = "There have been a lot of free bookings from your connection. Sign in and book with your account's email, or try again later.";

const CLIENT_ADDRESS_LIMIT =
  "There have been a lot of bookings with this email address from your connection. Check its inbox and spam folder, or try again in an hour.";

/** A platform cap is spent (either one). A member booking with their own email needs no confirmation email, so isn't limited by it. */
const FREE_BUSY = "Free bookings are busy right now. Sign in to book now, or try again later.";

/** Tells the admins that guests everywhere are being turned away: at most one email per cap's own window. */
async function raiseCapReached(deps: Deps, cap: "hour" | "day"): Promise<void> {
  const { hits, window } = cap === "hour" ? FREE_LIMITS.platformHourly : FREE_LIMITS.platformDaily;
  await raiseOpsNotice(deps, `free-bookings-${cap}`, window, {
    title: "Guests can't book free tickets right now",
    lead: `The site has reached its limit of confirmation emails for free bookings: ${hits} in ${cap === "hour" ? "an hour" : "24 hours"}, across all events.`,
    facts: ["Affects: guests booking free tickets", "Not affected: people signed in and booking with their own email, and paid tickets"],
    todo: [
      `It clears by itself within ${cap === "hour" ? "the hour" : "24 hours"}. If an event is on now, tell its organiser that guests can sign in to book.`,
      "If it's a busy event rather than something odd, the limits can be raised (FREE_LIMITS in the code), within what the email provider allows a day.",
    ],
    raisedAt: new Date(),
  });
}

interface FreeOrderInput {
  event: EventRecord;
  lineItems: OrderLineItem[];
  buyerEmail: string;
  /** The buyer's name (parseBuyerName), stored on the order for the organiser's Orders view; null for none. */
  buyerName: string | null;
  trackingCode: string | null;
  /** A seated order's seats (reserved seating): taken at once for a member, at confirmation for a guest. */
  seats?: { seatIds: string[]; labels: TicketSeat[] };
  /** The request's Idempotency-Key, when it sent one: the same key never books twice. Null: every request books. */
  attempt: CheckoutKey | null;
}

/** The seats of a free seated order went to someone else (409; the body names them, SeatErrorDetails). */
const SEATS_GONE = "Some of your seats were booked by someone else just now. Choose other seats.";
const SEATS_GONE_AT_CONFIRM = "Some of your seats were booked by someone else before you confirmed. Nothing was booked.";

/**
 * The free branch of POST /api/events/[eventId]/checkout, after the line
 * items (including assertFreeTicketsPerOrder), the email and availability
 * have been checked, and the key's attempt, if any, has been answered from
 * (answerFromAttempt). A key used since then is answered the same way.
 */
export async function createFreeOrder(req: Request, deps: Deps, input: FreeOrderInput): Promise<Response> {
  const { event, lineItems, buyerEmail, buyerName, trackingCode, seats, attempt } = input;
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
  const caller = await checkoutCaller(req, deps);
  const isOwnVerifiedEmail =
    caller?.emailVerified === true && !!caller.email && caller.email.trim().toLowerCase() === buyerEmail.toLowerCase();

  if (caller && isOwnVerifiedEmail) {
    const result = await withTicketCodes(lineItems, async (tickets) => {
      const params = [
        orderId,
        event.eventId,
        event.organiserId,
        event.title,
        JSON.stringify(lineItems),
        buyerEmail,
        trackingCode,
        caller.userId,
        JSON.stringify(tickets),
        FREE_LIMITS.perPersonPerEvent,
        FREE_LIMITS.memberDaily.hits,
        FREE_LIMITS.memberDaily.window,
      ];
      const [row] = await oncePerKey(
        deps.db,
        attempt,
        (keyParams) =>
          deps.db.query<{ result: string }>(
            `select private.place_free_order_once($1::uuid, $2, $3, $4, $5, $6, $7::text::jsonb, $8, $9, $10, $11::text::jsonb,
               $12, $13, $14::interval, $15::text[], $16) as result`,
            [...keyParams, ...params, seats?.seatIds ?? null, buyerName],
          ),
        () =>
          deps.db.query<{ result: string }>(
            seats
              ? `select private.place_free_seated_order($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9::text::jsonb, $10, $11,
                   $12::interval, $13::text[], $14) as result`
              : `select private.place_free_order($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9::text::jsonb, $10, $11, $12::interval,
                   $13) as result`,
            [...params, ...(seats ? [seats.seatIds] : []), buyerName],
          ),
      );
      return row.result;
    });
    // Outside the switch, so `attempt` is known to be set (only a request with a key gets `existing`).
    if (result === "existing" && attempt) return existingAttemptAnswer(req, deps, event, attempt);
    switch (result) {
      case "paid":
        sendOrderEmailsSoon(deps, orderId);
        recordOrderAccountSoon(deps, orderId, caller);
        return Response.json({ url: successUrl(deps, orderId) } satisfies CheckoutResult, { status: 201, headers: PRIVATE_NO_STORE });
      case "person_event_limit":
        throw new HttpError(409, PERSON_LIMIT);
      case "member_daily_limit":
        throw tooManyRequests("You've booked a lot of free tickets today. Try again tomorrow.", windowSeconds(FREE_LIMITS.memberDaily.window));
      case "sold_out":
        throw new HttpError(409, SOLD_OUT);
      case "seats_unavailable":
        throw new HttpError(409, SEATS_GONE, { seats: SEATS_GONE }, {
          code: "seats_unavailable",
          seatIds: seats?.seatIds,
        } satisfies SeatErrorDetails);
      default:
        throw new Error(`Unexpected place_free_order result: ${result}`);
    }
  }

  // The same answer whatever the address, so it says nothing about one.
  const over = await reachedClientLimit(req, deps, FREE_LIMITS.perClient, "A guest free booking");
  if (over) {
    throw tooManyRequests(CLIENT_LIMIT, windowSeconds(over.window), undefined, { code: "client_rate_limited" });
  }

  const token = newLinkToken();
  // The key, once the database has recorded the booking under it (it can't without the migration).
  let recordedKey: string | null = null;
  const params = [
    orderId,
    event.eventId,
    event.organiserId,
    event.title,
    JSON.stringify(lineItems),
    buyerEmail,
    trackingCode,
    hashToken(token),
    `${FREE_LIMITS.confirmHours} hours`,
    FREE_LIMITS.addressHourly.hits,
    FREE_LIMITS.addressHourly.window,
    FREE_LIMITS.platformHourly.hits,
    FREE_LIMITS.platformHourly.window,
    FREE_LIMITS.platformDaily.hits,
    FREE_LIMITS.platformDaily.window,
  ];
  const [{ result }] = await oncePerKey(
    deps.db,
    attempt,
    async (keyParams) => {
      const rows = await deps.db.query<{ result: string }>(
        `select private.request_free_order_once($1::uuid, $2, $3, $4, $5, $6, $7::text::jsonb, $8, $9, $10, $11::interval,
           $12, $13::interval, $14, $15::interval, $16, $17::interval, $18::text[], $19, $20, $21, $22::interval) as result`,
        [
          ...keyParams,
          ...params,
          seats?.seatIds ?? null,
          buyerName,
          attempt?.client.key ?? null,
          FREE_LIMITS.perClientAddress.hits,
          FREE_LIMITS.perClientAddress.window,
        ],
      );
      recordedKey = keyParams[0];
      return rows;
    },
    () =>
      deps.db.query<{ result: string }>(
        seats
          ? `select private.request_free_seated_order($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9::interval, $10, $11::interval,
               $12, $13::interval, $14, $15::interval, $16::text[], $17) as result`
          : `select private.request_free_order($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9::interval, $10, $11::interval,
               $12, $13::interval, $14, $15::interval, $16) as result`,
        [...params, ...(seats ? [seats.seatIds] : []), buyerName],
      ),
  );
  if (result === "existing" && attempt) return existingAttemptAnswer(req, deps, event, attempt);
  switch (result) {
    case "requested":
      break;
    // The same answer as a sent link: whether an address has had links
    // recently is nobody else's business. Its owner already has 3 in their inbox.
    case "address_limited":
      return Response.json(CONFIRMATION_SENT, { status: 202, headers: PRIVATE_NO_STORE });
    // Counted alike for either answer above, and only against this visitor and this address.
    case "client_address_limited":
      throw tooManyRequests(CLIENT_ADDRESS_LIMIT, windowSeconds(FREE_LIMITS.perClientAddress.window), undefined, {
        code: "client_rate_limited",
      });
    case "platform_limited":
      await raiseCapReached(deps, "hour");
      throw new HttpError(503, FREE_BUSY);
    case "platform_daily_limited":
      await raiseCapReached(deps, "day");
      throw new HttpError(503, FREE_BUSY);
    default:
      throw new Error(`Unexpected request_free_order result: ${result}`);
  }
  // Counted only for a link that's about to be sent: a refusal, or one address asked for over and over, costs a
  // shared connection nothing.
  deps.defer(() => countLink(req, deps));
  sendLinkSoon(deps, { orderId, event, lineItems, buyerEmail, labels: seats?.labels, token, key: recordedKey });
  return Response.json(CONFIRMATION_SENT, { status: 202, headers: PRIVATE_NO_STORE });
}

/**
 * One link on the connection's day, after the response: the booking is made,
 * so a count that fails mustn't cost the guest their email. Bookings at once
 * can pass the limit before they're counted; the platform's own caps, taken
 * with each booking, bound how many.
 */
async function countLink(req: Request, deps: Deps) {
  try {
    await overClientLimits(req, deps, FREE_LIMITS.perClient, "A guest free booking");
  } catch (err) {
    console.error(`A guest free booking wasn't counted against its connection (${pgErrorCode(err) ?? "unknown error"}).`);
  }
}

interface GuestLink {
  orderId: string;
  event: EventRecord;
  lineItems: OrderLineItem[];
  buyerEmail: string;
  /** A seated booking's seats. */
  labels: TicketSeat[] | undefined;
  token: string;
  /** The Idempotency-Key the booking is recorded under, if any. */
  key: string | null;
}

/**
 * Emails a guest's link after the response, so a real link's 202 takes as
 * long as an address-limited one (no SMTP round trip to time). Nobody can
 * confirm a link that never arrived: a failed send drops the order (it holds
 * nothing).
 */
function sendLinkSoon(deps: Deps, { orderId, event, lineItems, buyerEmail, labels, token, key }: GuestLink) {
  const link = freeOrderConfirmLink(deps.siteUrl(), token);
  const message = buildFreeConfirmationEmail(buyerEmail, event, lineItems, link, FREE_LIMITS.confirmHours, labels);
  deps.defer(() => sendFreeConfirmation(deps, orderId, message, key ? { key, tokenHash: hashToken(token) } : null));
}

/** How long to wait before each further try at claiming a link. */
const CLAIM_RETRY_MS = [250, 1000, 2500];

/**
 * private.claim_free_order_link: whether this token's email is the one to
 * send. An error is tried again: the guest has their "check your email", so
 * nobody would ask for the link again. Trying again is safe even when the
 * first try was made and only its answer lost.
 */
async function claimLink(db: Db, { key, tokenHash }: { key: string; tokenHash: string }): Promise<boolean> {
  for (let tries = 0; ; tries++) {
    try {
      const [row] = await db.query<{ mine: boolean }>(`select private.claim_free_order_link($1::uuid, $2) as mine`, [key, tokenHash]);
      return row.mine;
    } catch (err) {
      if (tries >= CLAIM_RETRY_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, CLAIM_RETRY_MS[tries]));
    }
  }
}

/**
 * A guest's confirmation link, after the response. Never throws: logged by
 * short reference, never the address. With `claim` (a booking recorded under a
 * key), only once private.claim_free_order_link says this token is the one to
 * send: a repeat of the request may hold a newer one, or have sent it.
 */
async function sendFreeConfirmation(
  deps: Deps,
  orderId: string,
  message: EmailMessage,
  claim: { key: string; tokenHash: string } | null,
) {
  if (claim) {
    try {
      if (!(await claimLink(deps.db, claim))) return;
    } catch (err) {
      // Not sent. Unless a claim was made and its answer lost, a repeat with the same key still sends it.
      console.error(`Free order ${orderReference(orderId)} confirmation email not sent: its link couldn't be claimed (${pgErrorCode(err) ?? "unknown error"}).`);
      return;
    }
  }
  try {
    await deps.sendEmail(message);
  } catch (err) {
    console.error(
      `Free order ${orderReference(orderId)} confirmation email failed:`,
      redactForLog(err instanceof Error ? err.message : "unknown error"),
    );
    try {
      // With its key's attempt, if any: the same key then books again rather than promising a link that never went.
      await deps.db.query(
        `with dropped as (delete from public.orders where id = $1 and status = 'pending' returning id)
         delete from private.checkout_attempts a using dropped d where a.idempotency_key = $2::uuid and a.order_id = d.id`,
        [orderId, claim ? claim.key : null],
      );
    } catch {
      console.error(`Free order ${orderReference(orderId)} could not be dropped after its email failed.`);
    }
  }
}

/**
 * POST /api/orders/confirm {token} — public. The token from a guest's
 * emailed link (its URL fragment). Issues the tickets and returns the
 * confirmation page's URL; a second confirmation returns the same URL, with
 * `alreadyConfirmed: true`.
 * 400 malformed token; 404 unknown; 410 expired (confirmed or not); 409 sold
 * out, the address already has its free tickets for the event, a ticket
 * type is no longer free, the promo code that made it free has ended or been
 * turned off, or the event has ended (nothing issued: a link
 * confirmed after the end issues no tickets). 409 `promo_code_busy` while
 * that code has no use left, and `tickets_held` while the last tickets are in
 * other people's checkouts (general admission holds): nothing issued, and the
 * link still works, as they may come back.
 */
export const confirmFreeOrder: Handler = async (req, _params, deps) => {
  const body = await readJson(req);
  const token = typeof body.token === "string" ? body.token : "";
  if (!TOKEN_PATTERN.test(token)) fail({ token: "This link is incomplete. Open it from your email again." });

  const tokenHash = hashToken(token);
  const [order] = await deps.db.query<{ line_items: OrderLineItem[]; event_id: string; seat_ids: string[] | null }>(
    `select line_items, event_id, seat_ids from public.orders where confirmation_token_hash = $1`,
    [tokenHash],
  );
  if (!order) throw new HttpError(404, LINK_NOT_FOUND);

  const row = await withTicketCodes(order.line_items, async (tickets) => {
    const [r] = await deps.db.query<{ result: string; confirmed_order_id: string | null }>(
      `select * from private.confirm_free_order($1, $2::text::jsonb, $3)`,
      [tokenHash, JSON.stringify(tickets), FREE_LIMITS.perPersonPerEvent],
    );
    return r;
  });
  switch (row.result) {
    case "confirmed":
      sendOrderEmailsSoon(deps, row.confirmed_order_id as string);
      break;
    case "already_confirmed":
      break;
    case "not_found":
      throw new HttpError(404, LINK_NOT_FOUND);
    case "expired":
      throw new HttpError(410, "This link has expired. Book again to get a new one.");
    case "expired_confirmed":
      throw new HttpError(410, "This link has expired. Your tickets were emailed to you when you confirmed it.");
    case "person_event_limit":
      throw new HttpError(409, PERSON_LIMIT);
    case "sold_out":
      throw new HttpError(409, SOLD_OUT);
    case "seats_taken":
      throw new HttpError(409, SEATS_GONE_AT_CONFIRM, undefined, await seatsGone(deps, order.event_id, order.seat_ids ?? []));
    case "ended":
      throw new HttpError(409, EVENT_ENDED);
    case "no_longer_free":
      throw new HttpError(409, "These tickets aren't free any more. Book again from the event page.");
    case "promo_code_unavailable":
      throw new HttpError(409, "The promo code on this booking has ended. Book again from the event page.");
    case "promo_code_used_up":
      throw promoCodeBusyAtConfirm();
    case "tickets_held":
      throw new HttpError(409, TICKETS_HELD_AT_CONFIRM, undefined, { code: "tickets_held" });
    case "unavailable":
      throw new HttpError(409, "This booking couldn't be completed. Book again from the event page.");
    default:
      throw new Error(`Unexpected confirm_free_order result: ${row.result}`);
  }
  // `alreadyConfirmed` only when this press found the order confirmed already (a link pressed again): the
  // browser uses it to count a new order once (usage analytics), and ignores it otherwise.
  const answer = {
    url: successUrl(deps, row.confirmed_order_id as string),
    ...(row.result === "already_confirmed" ? { alreadyConfirmed: true } : {}),
  };
  return Response.json(answer, { status: 200, headers: PRIVATE_NO_STORE });
};

/** SeatErrorDetails for a guest's free seated order whose seats went before it was confirmed. */
async function seatsGone(deps: Deps, eventId: string, seatIds: string[]): Promise<Record<string, unknown>> {
  const rows = await deps.db.query<TicketSeat>(
    `select s.section_label as section, s.row_label as "row", s.seat_label as seat, s.kind
       from public.event_seats s
      where s.event_id = $1 and s.id = any($2::text[])
        and (s.blocked or s.sold_order_id is not null or (s.hold_order_id is not null and s.hold_expires_at > now()))
      order by s.position`,
    [eventId, seatIds],
  );
  const [event] = await deps.db.query<{ slug: string }>(`select slug from public.events where id = $1`, [eventId]);
  const details: SeatErrorDetails = {
    code: "seats_taken",
    seats: rows.map(({ section, row, seat, kind }) => ({ section, row, seat, kind })),
    ...(event ? { eventSlug: event.slug } : {}),
  };
  return { ...details };
}
