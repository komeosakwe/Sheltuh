import { PG_CHECK_VIOLATION, pgConstraint, pgErrorCode } from "../../db";
import type { Deps } from "../../deps";
import { refuseUndeliverableEmail } from "../../email-domain";
import { HttpError } from "../../http";
import { promoCodeBusy, promoCodeInvalid } from "../../promo-codes";
import type { OrderLineItem } from "../../types";
import { fail, requireEmail } from "../../validation";
import { EVENT_ENDED } from "../event-queries";
import { TICKET_LOCKED_CODE, TICKET_NOT_ON_SALE } from "./availability";

/**
 * A buyer email is required for free orders (nothing else delivers the tickets) and optional otherwise. The
 * format only: checkBuyerEmail adds the typo list and DNS once the request is past its replay check.
 */
export function parseBuyerEmail(body: Record<string, unknown>, required: true): string;
export function parseBuyerEmail(body: Record<string, unknown>, required: false): string | null;
export function parseBuyerEmail(body: Record<string, unknown>, required: boolean): string | null {
  if (!required && (body.buyerEmail === undefined || body.buyerEmail === null || body.buyerEmail === "")) return null;
  const errors: Record<string, string> = {};
  const email = requireEmail(body.buyerEmail, "buyerEmail", errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return email;
}

/**
 * The buyer email checks beyond the format (../email-domain.ts: the typo list, then DNS), for paid and free
 * checkouts alike: 400 `fieldErrors.buyerEmail` with `code` (`email_typo` / `email_no_mail`) and any
 * `suggestion`. Run after a paid checkout's replay check, so a replay never depends on DNS, and before
 * anything is written. Nothing to check without an email (a paid checkout may still leave it to Stripe).
 */
export async function checkBuyerEmail(req: Request, deps: Deps, email: string | null): Promise<void> {
  if (email) await refuseUndeliverableEmail(req, deps, email, "buyerEmail");
}

/** A platform-managed organiser's event has no paid Sheltüh tickets (only free ones, or external ticketing). */
export const PLATFORM_PAID_CHECKOUT_REFUSED = "Paid tickets for this event aren't sold on Sheltüh.";

/** Tickets for an external event are sold on another site: no Sheltüh checkout. */
export const EXTERNAL_CHECKOUT_REFUSED = "Tickets for this event are sold on another site, not on Sheltüh.";

/**
 * A database trigger refused a new order: orders_sheltuh_only because the
 * event became external since it was read (an admin's change racing the
 * checkout), orders_not_ended because the event has ended (the end passed,
 * or its time was changed, since it was read), orders_tiers_open because a
 * ticket type was locked since (409 `code: "ticket_locked"`), or
 * orders_promo_code because the promo code was turned off, or its last use
 * taken, since (409 `code: "promo_code_invalid"`). The same 409s as
 * the early checks. orders_promo_code_client has no early check: this
 * client's unpaid checkouts hold their share of the code's uses (409
 * `code: "promo_code_busy"`). Anything else is rethrown.
 */
export async function refuseIfClosed<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (pgErrorCode(err) === PG_CHECK_VIOLATION) {
      const constraint = pgConstraint(err);
      if (constraint === "orders_sheltuh_only") throw new HttpError(409, EXTERNAL_CHECKOUT_REFUSED);
      if (constraint === "orders_not_ended") throw new HttpError(409, EVENT_ENDED);
      // A tier that was open when the basket was read, locked since (the organiser's change racing the checkout).
      if (constraint === "orders_tiers_open") {
        throw new HttpError(409, TICKET_NOT_ON_SALE, undefined, { code: TICKET_LOCKED_CODE });
      }
      if (constraint === "orders_promo_code") throw promoCodeInvalid();
      if (constraint === "orders_promo_code_client") throw promoCodeBusy();
    }
    throw err;
  }
}

/** 503 for a paid checkout on a deploy whose Stripe publishable key is missing or doesn't match the secret key. */
export const CARD_PAYMENTS_OFF = "Card payments aren't available right now.";

/**
 * Card payments need Stripe.js on the payment page, with a publishable key of
 * the secret key's mode. Checked before an order, a hold or a hold attempt is
 * written, so a misconfigured deploy leaves nothing behind (deps logs why,
 * without either key).
 */
export function refuseWithoutCardPayments(deps: Deps) {
  if (!deps.stripePublishableKey()) throw new HttpError(503, CARD_PAYMENTS_OFF);
}

/** An order made without holding its general admission tickets: the event and the number of people, nobody's details. */
export function logUnheld(eventId: string, lineItems: OrderLineItem[]) {
  const people = lineItems.reduce((sum, line) => sum + line.quantity * (line.admits ?? 1), 0);
  console.info(`Checkout made without a ticket hold: event ${eventId}, ${people} people.`);
}

export const CHECKOUTS_BUSY = "You've started a lot of checkouts in the last minute. Wait a minute, then try again.";
export const PAYMENT_BUSY = "This checkout has been loaded a lot in the last minute. Wait a minute, then reload the page.";
export const CLIENT_BUSY = "You've started a lot of checkouts in the last few minutes. Wait a few minutes, then try again.";
