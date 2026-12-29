import {
  MAX_PROMO_CODES_PER_EVENT,
  type PromoCode,
  type PromoCodeLookup,
  type PromoCodeStatus,
} from "@/lib/api/types";
import { formatAud } from "@/lib/format";
import {
  MAX_PROMO_AMOUNT_OFF_CENTS,
  MAX_PROMO_CODE_USES,
  normalisePromoCode,
  PROMO_CODE_MAX_LENGTH,
  PROMO_CODE_MIN_LENGTH,
} from "@/lib/promo-codes";
import { PLATFORM_TIME_ZONE, wallClockParts } from "@/lib/time-zones";
import { isCalendarDate } from "../analytics-range";
import { requireCaller } from "../auth";
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import {
  countWrongCode,
  findPromoCode,
  promoCodeInvalid,
  promoCodesMissing,
  promoTicketPrice,
  takePromoCodeTry,
  takePromoLookup,
} from "../promo-codes";
import type { Handler } from "../route";
import type { EventRecord } from "../types";
import { fail } from "../validation";
import { ORGANISER_GROSS } from "./analytics";
import { findEventById, refuseEndedEvent, requireOwnEvent } from "./event-queries";
import { EXTERNAL_CHECKOUT_REFUSED } from "./orders";
import { requireApprovedOrganiser } from "./organiser-guard";

/**
 * Promo codes (docs/architecture.md, "Promo codes"): the ticket panel's
 * lookup, and the host's list, create, edit and delete. Host routes are for
 * approved organisers and their own events only (anyone else's: 404).
 */

const CODE_NOT_FOUND = "Promo code not found.";

/** The most bytes of a lookup's or a host's request body. */
const MAX_BODY_BYTES = 8_192;

/**
 * POST /api/events/[eventId]/promo-code `{code}` — public: what the event's
 * tickets cost with the code (PromoCodeLookup). A POST so the code is never
 * in a URL, and so never in request logs. Reserves nothing; the checkout
 * checks and prices it again. 400 without a code; 404 / 409 as the checkout
 * for an event that isn't on sale; 409 `promo_code_invalid`, one answer for
 * every code that can't be used; 429 after too many of those (PROMO_CODE_LIMIT),
 * or of any lookups (PROMO_LOOKUP_LIMIT, far looser); 503
 * `client_limits_unavailable` when those can't be applied (no client IP or no
 * secret).
 */
export const lookUpPromoCode: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const event = await findEventById(deps.db, eventId, { log: false });
  if (!event || event.status !== "published") throw new HttpError(404, "This event isn't available for booking.");
  if (event.ticketingMode === "external") throw new HttpError(409, EXTERNAL_CHECKOUT_REFUSED);
  refuseEndedEvent(event);
  const { code } = await readJson(req, MAX_BODY_BYTES);
  if (typeof code !== "string" || !code.trim()) fail({ promoCode: "Enter a code." });

  await takePromoLookup(req, deps);
  const giveBackTry = await takePromoCodeTry(req, deps);
  const promo = await findPromoCode(deps.db, event.eventId, code);
  const prices = promo
    ? event.ticketTypes.flatMap((ticketType) => {
        const priceCents = promoTicketPrice(ticketType, promo);
        return priceCents === null ? [] : [{ ticketTypeId: ticketType.id, priceCents }];
      })
    : [];
  if (!promo || prices.length === 0) {
    countWrongCode(deps, event);
    throw promoCodeInvalid();
  }
  await giveBackTry();
  return okPrivate({ code: promo.code, prices } satisfies PromoCodeLookup);
};

async function ownEvent(req: Request, deps: Deps, eventId: string): Promise<{ event: EventRecord; organiserId: string }> {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const { organiserId } = await requireApprovedOrganiser(deps.db, caller);
  return { event: await requireOwnEvent(deps.db, organiserId, eventId), organiserId };
}

/** Runs a host's query: 503 `promo_codes_unavailable` while the database lacks the migration. */
async function whenReady<T>(db: Db, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (!(await promoCodesMissing(db, err))) throw err;
    throw new HttpError(503, "Promo codes aren't available right now.", undefined, { code: "promo_codes_unavailable" });
  }
}

/** The event's codes, newest first, or only `codeId`. Each code's orders are read once, by orders_promo_code_idx. */
async function readCodes(db: Db, eventId: string, codeId: string | null = null): Promise<PromoCode[]> {
  const rows = await db.query<{
    id: string;
    code: string;
    percent_off: number | null;
    amount_off_cents: number | null;
    ticket_type_ids: string[] | null;
    max_uses: number | null;
    ends_on: string | null;
    created_at: string | Date;
    status: PromoCodeStatus;
    uses: number;
    orders: number;
    gross: string | number;
  }>(
    `select c.id, c.code, c.percent_off, c.amount_off_cents, c.ticket_type_ids, c.max_uses, c.ends_on::text as ends_on,
            c.created_at, private.promo_code_state(c.id, null, now()) as status,
            private.promo_code_uses(c.id, null) as uses, s.orders, s.gross
       from private.event_promo_codes c
      cross join lateral (
        select count(*)::int as orders, coalesce(sum(${ORGANISER_GROSS}), 0)::bigint as gross
          from public.orders o where o.promo_code_id = c.id and o.status = 'paid') s
      where c.event_id = $1 and ($2::uuid is null or c.id = $2::uuid)
      order by c.created_at desc, c.id`,
    [eventId, codeId],
  );
  return rows.map((r) => ({
    promoCodeId: r.id,
    code: r.code,
    percentOff: r.percent_off,
    amountOffCents: r.amount_off_cents,
    ticketTypeIds: r.ticket_type_ids,
    maxUses: r.max_uses,
    endsOn: r.ends_on,
    status: r.status,
    uses: Number(r.uses),
    orders: Number(r.orders),
    grossCents: Number(r.gross),
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

type Errors = Record<string, string>;

const isWholeNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** `maxUses`: null for no limit. */
function parseMaxUses(value: unknown, errors: Errors): number | null {
  if (value === undefined || value === null) return null;
  if (isWholeNumber(value, 1, MAX_PROMO_CODE_USES)) return value;
  errors.maxUses = `Enter a whole number from 1 to ${MAX_PROMO_CODE_USES.toLocaleString("en-AU")}.`;
  return null;
}

/** `endsOn`: a date from today on, in the event's own time zone; null for no last day. */
function parseEndsOn(value: unknown, event: EventRecord, errors: Errors): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !isCalendarDate(value)) {
    errors.endsOn = "Enter a valid date.";
  } else if (value < wallClockParts(new Date(), event.timeZone ?? PLATFORM_TIME_ZONE).date) {
    errors.endsOn = "The last day can't be in the past.";
  } else {
    return value;
  }
  return null;
}

/** A new code's fields, checked against the event's own ticket types. */
function parseNewCode(body: Record<string, unknown>, event: EventRecord) {
  const errors: Errors = {};
  let code: string | null = null;
  if (typeof body.code !== "string" || !body.code.trim()) {
    errors.code = "Enter a code.";
  } else {
    code = normalisePromoCode(body.code);
    if (code === null) errors.code = `Use ${PROMO_CODE_MIN_LENGTH} to ${PROMO_CODE_MAX_LENGTH} letters and numbers, with no spaces.`;
  }

  const percentOff = body.percentOff ?? null;
  const amountOffCents = body.amountOffCents ?? null;
  if (percentOff !== null && amountOffCents !== null) {
    errors.percentOff = "Choose a percentage or a dollar amount, not both.";
  } else if (percentOff === null && amountOffCents === null) {
    errors.percentOff = "Enter a discount.";
  } else if (percentOff !== null && !isWholeNumber(percentOff, 1, 100)) {
    errors.percentOff = "Enter a whole number from 1 to 100.";
  } else if (amountOffCents !== null && !isWholeNumber(amountOffCents, 1, MAX_PROMO_AMOUNT_OFF_CENTS)) {
    errors.amountOffCents = `Enter an amount up to ${formatAud(MAX_PROMO_AMOUNT_OFF_CENTS)}.`;
  }

  const paid = event.ticketTypes.filter((t) => t.priceCents > 0 && !t.seated);
  let ticketTypeIds: string[] | null = null;
  const chosen = body.ticketTypeIds ?? null;
  if (paid.length === 0) {
    errors.ticketTypeIds = "This event has no paid tickets.";
  } else if (chosen !== null) {
    const own = new Set<unknown>(paid.map((t) => t.id));
    if (!Array.isArray(chosen) || chosen.length === 0) {
      errors.ticketTypeIds = "Choose at least one ticket.";
    } else if (!chosen.every((id): id is string => own.has(id))) {
      errors.ticketTypeIds = "Choose from this event's paid tickets.";
    } else {
      ticketTypeIds = [...new Set(chosen)];
    }
  }

  const maxUses = parseMaxUses(body.maxUses, errors);
  const endsOn = parseEndsOn(body.endsOn, event, errors);

  const discount = { percentOff: percentOff as number | null, amountOffCents: amountOffCents as number | null, ticketTypeIds };
  if (Object.keys(errors).length === 0 && paid.every((t) => promoTicketPrice(t, discount) === null)) {
    errors[percentOff !== null ? "percentOff" : "amountOffCents"] =
      percentOff === 100
        ? "A group ticket can't be made free."
        : "This doesn't make any of these tickets cheaper. Only a 100% code can take a ticket below A$1.00.";
  }
  if (code === null || Object.keys(errors).length > 0) fail(errors);
  return { code, ...discount, maxUses, endsOn };
}

/** GET /api/organisers/me/events/[eventId]/promo-codes — 200 `{items}`, newest first. */
export const listPromoCodes: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { event } = await ownEvent(req, deps, eventId);
  return okPrivate({ items: await whenReady(deps.db, () => readCodes(deps.db, event.eventId)) });
};

const CODE_TAKEN = "This event already has that code.";

/** POST /api/organisers/me/events/[eventId]/promo-codes (CreatePromoCodeInput) — 201 PromoCode. 400 / 409 as there. */
export const createPromoCode: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { event, organiserId } = await ownEvent(req, deps, eventId);
  if (event.ticketingMode === "external") throw new HttpError(409, EXTERNAL_CHECKOUT_REFUSED);
  if (event.ticketTypes.some((t) => t.seated)) {
    throw new HttpError(409, "Promo codes aren't available with reserved seating.");
  }
  const input = parseNewCode(await readJson(req, MAX_BODY_BYTES), event);
  const [row] = await whenReady(deps.db, () =>
    deps.db.query<{ result: string; code_id: string | null }>(
      `select result, code_id from private.create_promo_code($1, $2, $3, $4, $5, $6::text[], $7, $8::text::date, $9)`,
      [
        event.eventId,
        organiserId,
        input.code,
        input.percentOff,
        input.amountOffCents,
        input.ticketTypeIds,
        input.maxUses,
        input.endsOn,
        MAX_PROMO_CODES_PER_EVENT,
      ],
    ),
  );
  switch (row.result) {
    case "created": {
      const [made] = await readCodes(deps.db, event.eventId, row.code_id);
      if (!made) throw new HttpError(404, CODE_NOT_FOUND);
      return createdPrivate(made);
    }
    case "code_taken":
      throw new HttpError(409, CODE_TAKEN, { code: CODE_TAKEN });
    case "limit":
      throw new HttpError(409, `This event already has ${MAX_PROMO_CODES_PER_EVENT} promo codes, the most it can.`);
    case "not_found":
      throw new HttpError(404, "Event not found.");
    default:
      throw new Error(`Unexpected create_promo_code result: ${row.result}`);
  }
};

/**
 * PATCH /api/organisers/me/events/[eventId]/promo-codes/[promoCodeId]
 * (UpdatePromoCodeInput) — 200 PromoCode. One update, so a checkout using
 * the code is decided either before it or after it. Checkouts already open
 * keep their price and can still be paid.
 */
export const updatePromoCode: Handler<{ eventId: string; promoCodeId: string }> = async (
  req,
  { eventId, promoCodeId },
  deps,
) => {
  const { event } = await ownEvent(req, deps, eventId);
  if (!isUuid(promoCodeId)) throw new HttpError(404, CODE_NOT_FOUND);
  const body = await readJson(req, MAX_BODY_BYTES);
  const errors: Errors = {};
  if (body.active !== undefined && typeof body.active !== "boolean") errors.active = "Turn the code on or off.";
  const maxUses = parseMaxUses(body.maxUses, errors);
  const endsOn = parseEndsOn(body.endsOn, event, errors);
  if (Object.keys(errors).length > 0) fail(errors);

  const updated = await whenReady(deps.db, async () => {
    await deps.db.query(
      `update private.event_promo_codes c
          set disabled_at = case when $3::boolean then null when not $3::boolean then coalesce(c.disabled_at, now()) else c.disabled_at end,
              max_uses = case when $4::boolean then $5::integer else c.max_uses end,
              ends_on = case when $6::boolean then $7::text::date else c.ends_on end,
              updated_at = now()
        where c.id = $1 and c.event_id = $2`,
      [promoCodeId, event.eventId, body.active ?? null, body.maxUses !== undefined, maxUses, body.endsOn !== undefined, endsOn],
    );
    return readCodes(deps.db, event.eventId, promoCodeId);
  });
  if (updated.length === 0) throw new HttpError(404, CODE_NOT_FOUND);
  return okPrivate(updated[0]);
};

/**
 * DELETE /api/organisers/me/events/[eventId]/promo-codes/[promoCodeId] — 204,
 * idempotent; 409 `promo_code_used` once any order has used it (the orders'
 * foreign key decides, so an order being made meanwhile counts).
 */
export const deletePromoCode: Handler<{ eventId: string; promoCodeId: string }> = async (
  req,
  { eventId, promoCodeId },
  deps,
) => {
  const { event } = await ownEvent(req, deps, eventId);
  if (!isUuid(promoCodeId)) throw new HttpError(404, CODE_NOT_FOUND);
  try {
    await whenReady(deps.db, () =>
      deps.db.query(`delete from private.event_promo_codes where id = $1 and event_id = $2`, [promoCodeId, event.eventId]),
    );
  } catch (err) {
    if (pgErrorCode(err) !== PG_FOREIGN_KEY_VIOLATION) throw err;
    throw new HttpError(409, "This code has been used at checkout, so it can't be deleted. Turn it off instead.", undefined, {
      code: "promo_code_used",
    });
  }
  return noContentPrivate();
};
