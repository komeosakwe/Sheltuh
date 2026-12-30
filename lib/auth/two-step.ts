import { isAuthApiError, isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { loadSupabaseBrowserClient } from "@/lib/supabase/lazy-browser";

/**
 * Two-step sign-in (an authenticator app's codes, TOTP) for the signed-in account, over Supabase Auth's
 * MFA API in the browser. Only the admin pages use it (components/admin/TwoStep*.tsx). Every call acts on
 * this browser's own session; entering a right code moves that session to `aal2`, which the API asks of
 * admins while ADMIN_REQUIRE_MFA is on (lib/server/auth.ts).
 */

/**
 * Why a call failed, for the page's words:
 * - `wrong-code`: the code isn't the app's current one.
 * - `expired`: what the code was for has gone (a set-up left too long, or removed elsewhere): start again.
 * - `too-many`: Supabase Auth's rate limit.
 * - `offline`: Supabase Auth couldn't be reached.
 * - `signed-out`: there's no session any more.
 * - `not-enabled`: authenticator codes are switched off in the Supabase project.
 * - `failed`: anything else.
 */
export type TwoStepFailure = "wrong-code" | "expired" | "too-many" | "offline" | "signed-out" | "not-enabled" | "failed";

export class TwoStepError extends Error {
  constructor(
    public kind: TwoStepFailure,
    cause?: unknown,
  ) {
    super(`Two-step sign-in: ${kind}`, { cause });
    this.name = "TwoStepError";
  }
}

const KIND_BY_CODE: Record<string, TwoStepFailure> = {
  mfa_verification_failed: "wrong-code",
  mfa_challenge_expired: "expired",
  mfa_factor_not_found: "expired",
  over_request_rate_limit: "too-many",
  mfa_totp_enroll_not_enabled: "not-enabled",
  mfa_totp_verify_not_enabled: "not-enabled",
  session_not_found: "signed-out",
  session_expired: "signed-out",
  bad_jwt: "signed-out",
  no_authorization: "signed-out",
  user_not_found: "signed-out",
};

/** Exported for tests. */
export function twoStepFailure(error: unknown): TwoStepFailure {
  if (isAuthRetryableFetchError(error)) return "offline";
  if (isAuthSessionMissingError(error)) return "signed-out";
  if (isAuthApiError(error)) {
    const byCode = error.code ? KIND_BY_CODE[error.code] : undefined;
    if (byCode) return byCode;
    if (error.status === 429) return "too-many";
    if (error.status === 401) return "signed-out";
  }
  return "failed";
}

async function client() {
  let supabase: Awaited<ReturnType<typeof loadSupabaseBrowserClient>>;
  try {
    supabase = await loadSupabaseBrowserClient();
  } catch {
    throw new TwoStepError("failed");
  }
  if (!supabase) throw new TwoStepError("failed");
  return supabase;
}

/** Runs a Supabase call, which reports failures as `{ error }` or (rarely) throws: either way a TwoStepError. */
async function ask<T>(call: () => Promise<{ data: T | null; error: unknown }>): Promise<T> {
  let result: { data: T | null; error: unknown };
  try {
    result = await call();
  } catch (error) {
    if (error instanceof TwoStepError) throw error;
    throw new TwoStepError(twoStepFailure(error), error);
  }
  if (result.error || result.data === null) throw new TwoStepError(twoStepFailure(result.error), result.error);
  return result.data;
}

export interface TwoStepStatus {
  /** The account's authenticator app, once a code from it has been accepted; null while two-step sign-in is off. */
  factorId: string | null;
}

/** Whether two-step sign-in is on for the signed-in account (asked of Supabase Auth, not read from the stored session). */
export async function getTwoStepStatus(): Promise<TwoStepStatus> {
  const supabase = await client();
  const factors = await ask(() => supabase.auth.mfa.listFactors());
  return { factorId: factors.totp[0]?.id ?? null };
}

export interface TwoStepSetup {
  factorId: string;
  /** The key to type into the app by hand. */
  secret: string;
  /** The otpauth:// address the QR code carries. */
  uri: string;
}

/**
 * Starts setting up an authenticator app: a new key, not in use until a code from it is accepted
 * (verifyTwoStepCode). Any earlier set-up that was never finished is removed first, so only one is ever open.
 */
export async function startTwoStepSetup(): Promise<TwoStepSetup> {
  const supabase = await client();
  const factors = await ask(() => supabase.auth.mfa.listFactors());
  for (const factor of factors.all) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await ask(() => supabase.auth.mfa.unenroll({ factorId: factor.id }));
    }
  }
  // "Sheltuh", without the umlaut: the name goes into the otpauth address, which not every app reads as UTF-8.
  const enrolled = await ask(() => supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Sheltuh" }));
  return { factorId: enrolled.id, secret: enrolled.totp.secret, uri: enrolled.totp.uri };
}

/**
 * Checks a code from the app. A right one finishes a set-up (two-step sign-in is on from then) and moves
 * this browser's session to `aal2`: Supabase saves the new session, and every tab here picks it up.
 */
export async function verifyTwoStepCode(factorId: string, code: string): Promise<void> {
  const supabase = await client();
  await ask(() => supabase.auth.mfa.challengeAndVerify({ factorId, code }));
}

/** Turns two-step sign-in off (or drops an unfinished set-up). Supabase asks for a session that has entered a code to remove one in use. */
export async function removeTwoStep(factorId: string): Promise<void> {
  const supabase = await client();
  await ask(() => supabase.auth.mfa.unenroll({ factorId }));
}

/** The words for a failure, where the page has none of its own for it. */
export function twoStepMessage(kind: TwoStepFailure): string {
  switch (kind) {
    case "wrong-code":
      return "That code isn’t right. Check your app and try again.";
    case "expired":
      return "That took too long. Start again.";
    case "too-many":
      return "Too many tries. Wait a minute, then try again.";
    case "offline":
      return "Couldn’t reach Sheltüh. Check your connection and try again.";
    case "signed-out":
      return "Your session has expired. Sign in again.";
    case "not-enabled":
      return "Two-step sign-in isn’t available yet. Ask the Sheltüh team.";
    default:
      return "Something went wrong. Try again.";
  }
}
