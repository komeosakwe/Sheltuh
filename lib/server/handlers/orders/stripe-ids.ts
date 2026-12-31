
/** Postgres `integer`: an amount beyond it can't be a real charge's. */
export const MAX_INT4 = 2_147_483_647;

/** A Stripe id we store (refund, payment intent, charge, account, event): a non-empty string of at most 255 characters. */
export function stripeId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 255 ? value : undefined;
}

/** An id or an expanded object's id. */
export function expandableId(value: unknown): string | undefined {
  if (typeof value === "string") return stripeId(value);
  if (value && typeof value === "object" && "id" in value) return stripeId((value as { id: unknown }).id);
  return undefined;
}
