import type { CheckoutPaymentUi } from "@/lib/api/types";
import { formatAud } from "@/lib/format";
import { PERSON_NAME_MAX_LENGTH } from "@/lib/person-name";
import { admitsOf } from "@/lib/ticket-groups";
import { MAX_PEOPLE_PER_TYPE } from "@/lib/ticket-limits";
import { isSupportSheltuhEnabled, SUPPORT_LABEL, SUPPORT_MAX_CENTS, SUPPORT_MIN_CENTS, SUPPORT_PAUSED } from "@/lib/support";
import { HttpError } from "./http";
import { paymentSheetEnabled } from "./payment-sheet-flag";
import { containsAtSign, containsLink, hasInvisibleOrControl, hasLetterOrNumber, tooManyMarks } from "./profile-input";
import { fail } from "./validation";
import type { OrderLineItem, TicketTypeInput } from "./types";

/** Per ticket type per order, in people: a group ticket counts the people it admits (MAX_PEOPLE_PER_TYPE, 20). */
const MAX_QUANTITY_PER_LINE = MAX_PEOPLE_PER_TYPE;

interface RawLineItem {
  ticketTypeId?: unknown;
  quantity?: unknown;
}

interface RawCheckoutBody {
  lineItems?: unknown;
}

/**
 * Turns a checkout request's {ticketTypeId, quantity} pairs into real order
 * line items — priced and named from the event's own live ticketTypes, never
 * from anything the client sent. A client-submitted price would let a buyer
 * name their own total.
 */
export function parseCheckoutLineItems(body: RawCheckoutBody, eventTicketTypes: TicketTypeInput[]): OrderLineItem[] {
  const errors: Record<string, string> = {};
  const raw = body.lineItems;

  if (!Array.isArray(raw) || raw.length === 0) {
    fail({ lineItems: "Select at least one ticket." });
  }

  const byId = new Map(eventTicketTypes.map((t) => [t.id, t]));
  const result: OrderLineItem[] = [];
  const seen = new Set<string>();

  (raw as unknown[]).forEach((entry, i) => {
    const prefix = `lineItems[${i}]`;
    if (typeof entry !== "object" || entry === null) {
      errors[prefix] = "Invalid line item.";
      return;
    }
    const { ticketTypeId, quantity } = entry as RawLineItem;

    if (typeof ticketTypeId !== "string" || !byId.has(ticketTypeId)) {
      errors[`${prefix}.ticketTypeId`] = "Unknown ticket type — it may have changed since you loaded this page.";
      return;
    }
    // One line per ticket type: repeated lines would each pass the
    // availability and per-order checks separately while adding up past them.
    if (seen.has(ticketTypeId)) {
      errors[`${prefix}.ticketTypeId`] = "Each ticket type can only appear once per order.";
      return;
    }
    seen.add(ticketTypeId);
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) {
      errors[`${prefix}.quantity`] = "Quantity must be a whole number of 1 or more.";
      return;
    }
    const ticketType = byId.get(ticketTypeId);
    if (!ticketType) return; // unreachable — byId.has() already checked above
    // Group tickets: from the database's ticket type, never the client. The cap counts people.
    const admits = admitsOf(ticketType);
    if (quantity * admits > MAX_QUANTITY_PER_LINE) {
      errors[`${prefix}.quantity`] =
        admits > 1
          ? `You can book up to ${Math.floor(MAX_QUANTITY_PER_LINE / admits)} of "${ticketType.name}" per order (${MAX_QUANTITY_PER_LINE} people).`
          : `Quantity can't exceed ${MAX_QUANTITY_PER_LINE} per order.`;
      return;
    }
    result.push({
      ticketTypeId: ticketType.id,
      ticketTypeName: ticketType.name,
      unitPriceCents: ticketType.priceCents,
      feePolicy: ticketType.feePolicy,
      quantity,
      // The snapshot fulfilment takes people by, only above 1 (an order of single tickets is unchanged).
      ...(admits > 1 ? { admits } : {}),
    });
  });

  if (Object.keys(errors).length > 0) fail(errors);
  if (result.length === 0) fail({ lineItems: "Select at least one ticket." });

  return result;
}

/**
 * A checkout request's optional `supportCents` (Support Sheltüh,
 * lib/support.ts): omitted, null or 0 is none (0); otherwise a whole number
 * of cents from SUPPORT_MIN_CENTS to SUPPORT_MAX_CENTS, else 400
 * `fieldErrors.supportCents`. While Support Sheltüh is paused
 * (isSupportSheltuhEnabled, NEXT_PUBLIC_SUPPORT_SHELTUH unset: the default),
 * anything but none is a 400 `fieldErrors.supportCents` SUPPORT_PAUSED, before
 * any other check. Whether the order may carry it (a paid ticket) is the
 * caller's check (refuseSupportOnFreeOrder), once the order is priced.
 */
export function parseSupportCents(value: unknown): number {
  if (value === undefined || value === null || value === 0) return 0;
  if (!isSupportSheltuhEnabled()) fail({ supportCents: SUPPORT_PAUSED });
  if (typeof value !== "number" || !Number.isInteger(value)) {
    fail({ supportCents: `${SUPPORT_LABEL} must be a whole number of cents.` });
  }
  if (value < SUPPORT_MIN_CENTS) fail({ supportCents: `${SUPPORT_LABEL} must be at least ${formatAud(SUPPORT_MIN_CENTS)}.` });
  if (value > SUPPORT_MAX_CENTS) fail({ supportCents: `${SUPPORT_LABEL} can be at most ${formatAud(SUPPORT_MAX_CENTS)}.` });
  return value;
}

/** Support Sheltüh only rides on a paid order (free orders never go through Stripe): 400 `fieldErrors.supportCents`. */
export function refuseSupportOnFreeOrder(supportCents: number, subtotalCents: number) {
  if (supportCents > 0 && subtotalCents <= 0) {
    fail({ supportCents: `${SUPPORT_LABEL} can only be added to an order with paid tickets.` });
  }
}

/**
 * Zero-width non-joiner and joiner: invisible, so refused in a name, except
 * where a real name needs them (Persian names and words, Indic conjuncts): a joiner
 * between two letters, or after a letter's combining mark (a virama) and
 * before a letter. Stripped before the invisible-character check; the name
 * keeps them. The database allows them anywhere (the API is the stricter).
 */
const JOINER_BETWEEN_LETTERS = /(?<=[\p{L}\p{M}])[\u200C\u200D](?=\p{L})/gu;

/** The longest buyer name (orders_buyer_name_check counts code points too). */
export const BUYER_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH;

/**
 * Why `value` isn't a person's name, or null with the cleaned name: Unicode
 * NFC, spaces collapsed, trimmed; then a string of 1 to BUYER_NAME_MAX_LENGTH
 * characters (code points) with at least one letter or number, no control or
 * invisible characters (a zero-width joiner is allowed between two letters),
 * no stacked combining marks, and no "@" or links. The rules of every name a
 * person types for others to see (the buyer's, a ticket transfer's sender,
 * recipient and holder), as private.person_name_ok checks in the database.
 */
function checkPersonName(value: unknown, emptyMessage: string): { error: string } | { name: string } {
  if (typeof value !== "string") return { error: emptyMessage };
  if (hasInvisibleOrControl(value.replace(JOINER_BETWEEN_LETTERS, ""))) {
    return { error: "Names can't contain invisible or control characters." };
  }
  const name = value.normalize("NFC").replace(/\p{Zs}+/gu, " ").trim();
  const length = Array.from(name).length;
  if (length === 0) return { error: emptyMessage };
  if (length > BUYER_NAME_MAX_LENGTH) return { error: `Must be ${BUYER_NAME_MAX_LENGTH} characters or fewer.` };
  if (!hasLetterOrNumber(name)) return { error: "Names need at least one letter or number." };
  if (tooManyMarks(name)) return { error: "Names can't stack accents or other marks on one character." };
  if (containsAtSign(name) || containsLink(name)) return { error: "Names can't include links, email addresses or @handles." };
  return { name };
}

/**
 * A required name under `field` (checkPersonName's rules), cleaned; else the
 * reason in `errors[field]` (and ""), so a request's fields are all reported
 * at once. `emptyMessage` for a missing or blank one.
 */
export function parsePersonName(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  emptyMessage = "Enter a name.",
): string {
  const checked = checkPersonName(value, emptyMessage);
  if ("error" in checked) {
    errors[field] = checked.error;
    return "";
  }
  return checked.name;
}

/**
 * A checkout request's optional `buyerName` (CheckoutBuyerDetails): the name
 * the buyer typed, shown with their email to the event's organiser
 * (docs/architecture.md, "Organiser orders"). Omitted, null or "" is none
 * (null: the order is made without details; the API takes the name as
 * optional for one release). Otherwise cleaned and checked as any person's
 * name (checkPersonName), else 400 `fieldErrors.buyerName`. A
 * whitespace-only name is a 400 too (it was sent, and isn't a name), not
 * silently dropped.
 */
export function parseBuyerName(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const checked = checkPersonName(value, "Enter your name.");
  if ("error" in checked) fail({ buyerName: checked.error });
  return checked.name;
}

/** The API's refusal of `paymentUi: "payment_sheet"` while paying in the app is off (paymentSheetEnabled). */
export const PAYMENT_SHEET_OFF = "Paying in the app isn't available yet.";

/**
 * How a paid checkout is to be paid (CheckoutPaymentUi): `"payment_sheet"` is
 * the native app's Stripe PaymentSheet, on a payment intent the server makes
 * (lib/server/checkout-attempts.ts); omitted or null is the web's embedded
 * Checkout Session, as before. Anything else is a 400 `fieldErrors.paymentUi`,
 * on any checkout (a free order then ignores a valid one). A valid one while
 * paying in the app is dark-launched off (paymentSheetEnabled,
 * APP_PAYMENT_SHEET unset: the default) is a 503 PAYMENT_SHEET_OFF
 * (`fieldErrors.paymentUi` too), free or paid: both callers parse it before
 * anything is written or Stripe is called, so the refusal has no side effects.
 */
export function parsePaymentUi(value: unknown): CheckoutPaymentUi | null {
  if (value === undefined || value === null) return null;
  if (value !== "payment_sheet") fail({ paymentUi: 'paymentUi must be "payment_sheet" or left out.' });
  if (!paymentSheetEnabled()) throw new HttpError(503, PAYMENT_SHEET_OFF, { paymentUi: PAYMENT_SHEET_OFF });
  return value;
}

/**
 * A payment sheet checkout's buyer details: the app always sends them (it has
 * no Stripe form of its own to collect an email in, and the name is what the
 * organiser sees), so both are required there (400 `fieldErrors.buyerEmail` /
 * `fieldErrors.buyerName`, reported together). Their format is checked by the
 * usual parsers; this only refuses them missing.
 */
export function requirePaymentSheetDetails(buyerEmail: string | null, buyerName: string | null) {
  const errors: Record<string, string> = {};
  if (!buyerEmail) errors.buyerEmail = "Enter your email.";
  if (!buyerName) errors.buyerName = "Enter your name.";
  if (Object.keys(errors).length > 0) fail(errors);
}
