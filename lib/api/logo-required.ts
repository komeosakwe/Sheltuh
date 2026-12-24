import { ApiError } from "./client";
import type { LogoRequiredCode } from "./types";

/** The 400's `code` when the organiser has no profile picture yet (LogoRequiredCode). */
export const LOGO_REQUIRED_CODE = "logo_required" satisfies LogoRequiredCode;

/**
 * POST /api/events/{eventId}/publish or /submit (lib/api/events.ts
 * publishEvent, submitEventForReview) was refused because the organiser has
 * no profile picture (logo) yet: 400 `code: "logo_required"`,
 * fieldErrors.logo. They add one on their profile (ADD_LOGO_HREF). Its own
 * module, beside lib/api/events.ts, so the editor's tests that stand in for
 * the events API keep the real check.
 */
export function isLogoRequiredError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 400 && err.body?.code === LOGO_REQUIRED_CODE;
}
