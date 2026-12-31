import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";

/** The API's `code` for a promo code any order has used: it can only be turned off. */
export const isUsedRefusal = (err: unknown) => err instanceof ApiError && err.status === 409 && err.body?.code === "promo_code_used";

/** Why a promo code request failed, in words: the API's own for a refusal, `fallback` for anything else. */
export function promoErrorText(err: unknown, fallback: string): string {
  if (err instanceof SessionExpiredError || (err instanceof ApiError && err.status === 401)) {
    return "Your session has ended. Sign in again.";
  }
  if (err instanceof ApiError && err.status === 503 && err.body?.code === "promo_codes_unavailable") {
    return "Promo codes aren’t available right now. Try again later.";
  }
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message ? err.message : fallback;
}
