import { apiFetch, type GetToken } from "./client";
import type {
  CreatePromoCodeInput,
  PromoCode,
  PromoCodeLookup,
  PromoCodeLookupInput,
  UpdatePromoCodeInput,
} from "./types";

/**
 * Promo codes (docs/architecture.md, "Promo codes"; the shapes and every
 * error: lib/api/types.ts). The buyer's lookup is public; the host's routes
 * cover the caller's own events only.
 */

/**
 * Public: what the event's tickets cost with a code (its `prices` hold only
 * the ones it makes cheaper). It reserves nothing: the checkout checks the
 * code again. The code goes in the body, never the URL. ApiError 400 (no
 * code), 404 (not on sale), 409 (ended or sold elsewhere, or `promo_code_invalid`,
 * the one answer for every code that can't be used), 429 (too many tries).
 */
export async function lookUpPromoCode(eventId: string, code: string, signal?: AbortSignal) {
  const body: PromoCodeLookupInput = { code };
  return apiFetch<PromoCodeLookup>(`/events/${encodeURIComponent(eventId)}/promo-code`, { method: "POST", body, signal });
}

const myPromoCodes = (eventId: string) => `/organisers/me/events/${encodeURIComponent(eventId)}/promo-codes`;

/** The event's codes, newest first. ApiError 503 `promo_codes_unavailable` while the server isn't ready for them. */
export async function listPromoCodes(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<{ items: PromoCode[] }>(myPromoCodes(eventId), { token });
}

/** Makes a code. ApiError 400 `fieldErrors`; 409 (`fieldErrors.code`: the event already has it; otherwise the event can't have another). */
export async function createPromoCode(eventId: string, input: CreatePromoCodeInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<PromoCode>(myPromoCodes(eventId), { method: "POST", body: input, token });
}

/** Turns a code on or off, or changes its limit or last day: a field left out is unchanged, null clears it. */
export async function updatePromoCode(eventId: string, promoCodeId: string, input: UpdatePromoCodeInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<PromoCode>(`${myPromoCodes(eventId)}/${encodeURIComponent(promoCodeId)}`, { method: "PATCH", body: input, token });
}

/** Deletes a code no order has used (idempotent). ApiError 409 `promo_code_used` once one has: turn it off instead. */
export async function deletePromoCode(eventId: string, promoCodeId: string, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${myPromoCodes(eventId)}/${encodeURIComponent(promoCodeId)}`, { method: "DELETE", token });
}
