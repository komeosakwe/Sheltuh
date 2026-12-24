import type { PromoCodeLookup } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * POST /api/events/{eventId}/promo-code (public, PromoCodeLookup; the web's lib/api/promo-codes.ts): what the event's
 * tickets cost with a code. It holds nothing: the checkout checks the code again. The code goes in the body, never the
 * URL. ApiError 400 (no code), 404 (not on sale), 409 (ended or sold elsewhere, or `promo_code_invalid`, the one
 * answer for every code that can't be used), 429 (too many tries).
 */
export function lookUpPromoCode(api: ApiClient, eventId: string, code: string, signal?: AbortSignal): Promise<PromoCodeLookup> {
  if (!isUuid(eventId)) return Promise.reject(new ApiError(404, "This event isn't available for booking."));
  return api.request<PromoCodeLookup>(`/events/${eventId}/promo-code`, { method: "POST", body: { code }, auth: false, signal });
}
