/**
 * Two-step sign-in for admins (docs/architecture.md, "Two-step sign-in for admins"): what the API and the
 * site share. The server's check is lib/server/auth.ts; the browser's calls to Supabase Auth are
 * lib/auth/two-step.ts.
 */

/**
 * The `code` in the body of the 403 an admin route gives an admin whose session hasn't entered a two-step
 * sign-in code yet (only while ADMIN_REQUIRE_MFA is on).
 */
export const MFA_REQUIRED_CODE = "mfa_required";

/** Whether an API error body is that 403's. */
export function isMfaRequiredBody(status: number, body: Record<string, unknown> | undefined): boolean {
  return status === 403 && body?.code === MFA_REQUIRED_CODE;
}

/** Authenticator apps show six digits. */
export const TWO_STEP_CODE_LENGTH = 6;

/** What was typed, as the code to send: its digits only ("123 456" is 123456). */
export function twoStepCodeDigits(typed: string): string {
  return typed.replace(/\D/g, "");
}
