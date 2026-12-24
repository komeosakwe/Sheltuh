/**
 * The host's promo code forms (components/dashboard/PromoCodesPanel.tsx):
 * what's typed into them, read and checked before it's sent. Advice only: the
 * API checks everything again, and its field errors are shown the same way.
 */
import type { CreatePromoCodeInput, EventRecord, PromoCode, PromoCodeStatus } from "@/lib/api/types";
import { formatAud, formatDayWithYear, formatEventDateKey } from "@/lib/format";
import {
  MAX_PROMO_AMOUNT_OFF_CENTS,
  MAX_PROMO_CODE_USES,
  normalisePromoCode,
  PROMO_CODE_MAX_LENGTH,
  PROMO_CODE_MIN_LENGTH,
} from "@/lib/promo-codes";

export type PromoTicket = EventRecord["ticketTypes"][number];

/** The tickets a code can be for: paid ones, without a seat. */
export const promoTickets = (event: EventRecord): PromoTicket[] =>
  event.ticketTypes.filter((ticket) => ticket.priceCents > 0 && ticket.seated !== true);

export interface PromoDraft {
  code: string;
  kind: "percent" | "dollars";
  amount: string;
  /** Null: every paid ticket. */
  ticketTypeIds: string[] | null;
  limit: string;
  lastDay: string;
}

export const EMPTY_PROMO_DRAFT: PromoDraft = { code: "", kind: "percent", amount: "", ticketTypeIds: null, limit: "", lastDay: "" };

/** The form's fields, in the order they're shown: the first with an error gets the focus. */
export const PROMO_FIELDS = ["code", "amount", "ticketTypeIds", "maxUses", "endsOn"] as const;
export type PromoField = (typeof PROMO_FIELDS)[number];
export type PromoErrors = Partial<Record<PromoField, string>>;

/** The API's field errors by the form's fields (its two discount fields are the form's one amount). */
export function promoErrorsFrom(fieldErrors: Record<string, string> | undefined): PromoErrors {
  const amount = fieldErrors?.percentOff ?? fieldErrors?.amountOffCents;
  const errors: PromoErrors = amount ? { amount } : {};
  for (const field of ["code", "ticketTypeIds", "maxUses", "endsOn"] as const) {
    const message = fieldErrors?.[field];
    if (message) errors[field] = message;
  }
  return errors;
}

/** A whole number from `min` to `max`, digits only, or null. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const typed = text.trim();
  if (!/^\d{1,9}$/.test(typed)) return null;
  const value = Number(typed);
  return value >= min && value <= max ? value : null;
}

/** "20" or "20%", from 1 to 100, or null. */
const percentOf = (text: string) => wholeNumber(text.replace(/\s*%\s*$/, ""), 1, 100);

/** "5", "7.5", "7.50", "$5", "A$5" in cents, or null: digits only, so no floating-point rounding. */
export function dollarsToCents(text: string): number | null {
  const match = /^(?:a?\$\s*)?(\d{1,7})(?:\.(\d{1,2}))?$/i.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** A limit as typed: a number, null for none (left empty), or why it can't be used. */
export function readLimit(text: string): { value: number | null } | { error: string } {
  if (!text.trim()) return { value: null };
  const value = wholeNumber(text, 1, MAX_PROMO_CODE_USES);
  return value === null
    ? { error: `Enter a whole number from 1 to ${MAX_PROMO_CODE_USES.toLocaleString("en-AU")}, or leave it empty.` }
    : { value };
}

/** Today in the event's time zone, "YYYY-MM-DD". */
export const todayIn = (timeZone: string) => formatEventDateKey(new Date().toISOString(), timeZone);

/** A last day as picked: null for none, or why it can't be used. `incomplete`: the browser says it's half typed. */
export function readLastDay(text: string, incomplete: boolean, today: string): { value: string | null } | { error: string } {
  if (incomplete) return { error: "Enter a full date, or leave it empty." };
  if (!text) return { value: null };
  return text < today ? { error: "Choose today or later." } : { value: text };
}

/** 100% off: the code makes tickets free. */
export const isFreeDraft = (draft: PromoDraft) => draft.kind === "percent" && percentOf(draft.amount) === 100;

/** The draft as the API takes it, or what's wrong with it. */
export function readPromoDraft(
  draft: PromoDraft,
  { lastDayIncomplete, today }: { lastDayIncomplete: boolean; today: string },
): { input: CreatePromoCodeInput } | { errors: PromoErrors } {
  const errors: PromoErrors = {};
  const code = normalisePromoCode(draft.code);
  if (code === null) errors.code = `Use ${PROMO_CODE_MIN_LENGTH} to ${PROMO_CODE_MAX_LENGTH} letters and numbers.`;

  const percentOff = draft.kind === "percent" ? percentOf(draft.amount) : null;
  const cents = draft.kind === "dollars" ? dollarsToCents(draft.amount) : null;
  const amountOffCents = cents !== null && cents >= 1 && cents <= MAX_PROMO_AMOUNT_OFF_CENTS ? cents : null;
  if (draft.kind === "percent" && percentOff === null) errors.amount = "Enter a whole number from 1 to 100.";
  if (draft.kind === "dollars" && amountOffCents === null) {
    errors.amount =
      cents !== null && cents > MAX_PROMO_AMOUNT_OFF_CENTS
        ? `The most a code can take off is ${formatAud(MAX_PROMO_AMOUNT_OFF_CENTS)}.`
        : "Enter an amount in dollars, like 5 or 7.50.";
  }

  if (draft.ticketTypeIds !== null && draft.ticketTypeIds.length === 0) errors.ticketTypeIds = "Choose at least one ticket.";
  const limit = readLimit(draft.limit);
  if ("error" in limit) errors.maxUses = limit.error;
  const lastDay = readLastDay(draft.lastDay, lastDayIncomplete, today);
  if ("error" in lastDay) errors.endsOn = lastDay.error;

  if (code === null || "error" in limit || "error" in lastDay || Object.keys(errors).length > 0) return { errors };
  return {
    input: {
      code,
      ...(percentOff !== null ? { percentOff } : {}),
      ...(amountOffCents !== null ? { amountOffCents } : {}),
      ...(draft.ticketTypeIds !== null ? { ticketTypeIds: draft.ticketTypeIds } : {}),
      ...(limit.value !== null ? { maxUses: limit.value } : {}),
      ...(lastDay.value !== null ? { endsOn: lastDay.value } : {}),
    },
  };
}

/** "20% off each ticket", "A$5 off each ticket". */
export function promoDiscountText(code: Pick<PromoCode, "percentOff" | "amountOffCents">): string {
  const off = code.percentOff !== null ? `${code.percentOff}%` : formatAud(code.amountOffCents ?? 0);
  return `${off} off each ticket`;
}

/** "All paid tickets", or the names of the ones it's for. */
export function promoTicketsText(code: Pick<PromoCode, "ticketTypeIds">, tickets: PromoTicket[]): string {
  if (code.ticketTypeIds === null) return "All paid tickets";
  const names = tickets.filter((ticket) => code.ticketTypeIds?.includes(ticket.id)).map((ticket) => ticket.name);
  return names.length > 0 ? names.join(", ") : "Chosen tickets";
}

/** "Sat 14 Nov": a last day is a calendar day, so it's written as it is, whatever zone this browser is in. */
export const promoDayText = (endsOn: string) => formatDayWithYear(`${endsOn}T12:00:00.000Z`, new Date(), "UTC");

export const PROMO_STATUS_TEXT: Record<PromoCodeStatus, string> = { active: "On", off: "Off", ended: "Ended", used_up: "Used up" };
