import { isAuthApiError, isAuthSessionMissingError, type SupabaseClient, type User } from "@supabase/supabase-js";
import { MFA_REQUIRED_CODE } from "../two-step";
import { HttpError } from "./http";
import type { LocalTokenResult } from "./local-token";
import { authenticatedAtFromToken } from "./token-claims";

/** The verified identity behind a request's bearer token. */
export interface Caller {
  userId: string;
  email?: string;
  /** Whether Supabase Auth has confirmed `email` (the user's email_confirmed_at is set). */
  emailVerified: boolean;
  /**
   * From the user's app_metadata (only settable server-side — see scripts/promote-admin.ts). With
   * ADMIN_REQUIRE_MFA on, true only for a session that has also passed two-step sign-in (`mfaRequired`).
   */
  isAdmin: boolean;
  /**
   * Set only for an account with the admin role whose session hasn't passed two-step sign-in while
   * ADMIN_REQUIRE_MFA is on: it isn't treated as an admin anywhere (`isAdmin` is false), and admin
   * routes answer `mfa_required` so the site can ask for a code.
   */
  mfaRequired?: true;
  /**
   * When this session last signed in, in Unix seconds (the token's `amr`, read
   * only after Supabase Auth accepted the token: lib/server/token-claims.ts).
   * Undefined when the token doesn't say: treat that as not recent (fail
   * closed). Only the account deletion's recency check reads it.
   */
  authenticatedAt?: number;
  /** Never set: what tells a Caller from a LocalCaller, so a LocalCaller (even spread into a new object) is never a Caller. */
  readonly local?: never;
}

/**
 * Whose token it is, from a local check (`requireLocalCaller`): the user id
 * and nothing that only Supabase Auth can say now (email, its confirmation,
 * the admin role). `mfaRequired` is kept from Supabase Auth's answer for a
 * token that says admin (localTokenCheck), so an admin who still has to pass
 * two-step sign-in is told so. `local: true` keeps it out of everything that
 * takes a Caller: requireVerifiedCaller, requireAdmin and the helpers of the
 * routes that write.
 */
export interface LocalCaller {
  readonly userId: string;
  readonly mfaRequired?: true;
  readonly local: true;
}

/** A caller whose email address Supabase Auth has confirmed. */
export type VerifiedCaller = Caller & { email: string; emailVerified: true };

/** Checks a token with Supabase Auth (`getUser`, tokenChecks): the default for every route. */
export type VerifyAccessToken = (token: string) => Promise<Caller | null>;

/**
 * Checks a token here, without asking Supabase Auth (localTokenCheck): only
 * for the routes that opt in, with `requireLocalCaller(req,
 * deps.verifyAccessTokenLocally)` (docs/architecture.md, "Local token checks").
 */
export type LocalVerifyAccessToken = (token: string) => Promise<LocalCaller | null>;

/** A token couldn't be checked: Supabase Auth didn't answer, or was failing. It says nothing about the token. */
export class AuthUnavailableError extends Error {
  constructor() {
    super("Supabase Auth couldn't check a token.");
  }
}

/** Whether admins must have passed two-step sign-in: ADMIN_REQUIRE_MFA=1 (docs/supabase-setup.md, "Two-step sign-in for admins"). Off by default. */
export function adminMfaRequired(env: Record<string, string | undefined> = process.env): boolean {
  return env.ADMIN_REQUIRE_MFA?.trim() === "1";
}

/** 403 `mfa_required`: an admin whose session hasn't entered a two-step sign-in code yet. */
export function mfaRequiredError(): HttpError {
  return new HttpError(403, "Enter your two-step sign-in code to continue.", undefined, { code: MFA_REQUIRED_CODE });
}

/**
 * The `aal` claim ("aal1": signed in; "aal2": two-step sign-in passed too) of an access token. It only
 * reads the token's payload and checks nothing, so it's only ever called for a token Supabase Auth has
 * just accepted (tokenChecks): Auth verifies the signature, the expiry and that the session still
 * exists before it answers with the user, so by then the payload is the one Auth signed. Anything
 * unreadable is undefined, which is never "aal2".
 */
function assuranceLevelOf(acceptedToken: string): string | undefined {
  const parts = acceptedToken.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const aal = payload && typeof payload === "object" ? (payload as { aal?: unknown }).aal : undefined;
    return typeof aal === "string" ? aal : undefined;
  } catch {
    return undefined;
  }
}

/** What the token checks need of a Supabase client's `auth`. */
type AuthUserLookup = Pick<SupabaseClient["auth"], "getUser">;

/**
 * The two ways to check a token, both asking Supabase Auth itself, so a
 * signed-out or deleted user's token stops working immediately and admin
 * promotion applies on the next request.
 * - `verifyAccessToken`: null for a token that isn't valid and for one that
 *   couldn't be checked: the request is treated as signed out.
 * - `checkAccessToken`: throws AuthUnavailableError for the second, where
 *   taking a member for a guest would do something else (a free checkout).
 *   Only Auth's own refusal of the token (a 4xx answer, but not a timeout or
 *   a rate limit) counts as an invalid one.
 *
 * `requireMfa` (ADMIN_REQUIRE_MFA, read on each request): while it's on, an
 * account with the admin role is an admin only on a session whose token says
 * `aal2`; on any other it's an ordinary member marked `mfaRequired`.
 */
export function tokenChecks(
  auth: AuthUserLookup,
  requireMfa: () => boolean = adminMfaRequired,
): { verifyAccessToken: VerifyAccessToken; checkAccessToken: VerifyAccessToken } {
  /** `token`: the one Auth has just accepted for `user` (only then are its assurance level and sign-in time read). */
  const caller = (user: User, token: string): Caller => {
    const base = {
      userId: user.id,
      email: user.email,
      emailVerified: Boolean(user.email_confirmed_at),
      authenticatedAt: authenticatedAtFromToken(token, user.id),
    };
    const hasAdminRole = user.app_metadata?.role === "admin";
    if (hasAdminRole && requireMfa() && assuranceLevelOf(token) !== "aal2") {
      return { ...base, isAdmin: false, mfaRequired: true };
    }
    return { ...base, isAdmin: hasAdminRole };
  };
  return {
    async verifyAccessToken(token) {
      const { data, error } = await auth.getUser(token);
      return error || !data.user ? null : caller(data.user, token);
    },
    async checkAccessToken(token) {
      const { data, error } = await auth.getUser(token).catch(() => {
        throw new AuthUnavailableError();
      });
      if (!error && data.user) return caller(data.user, token);
      const refused =
        isAuthSessionMissingError(error) ||
        (isAuthApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429);
      if (!refused) throw new AuthUnavailableError();
      return null;
    },
  };
}

/** A LocalCaller from Supabase Auth's answer: the user id, and `mfaRequired` when Auth says so. */
function asLocalCaller(caller: Caller | null): LocalCaller | null {
  if (!caller) return null;
  return caller.mfaRequired ? { userId: caller.userId, mfaRequired: true, local: true } : { userId: caller.userId, local: true };
}

/**
 * `verifyAccessTokenLocally`: a token checked here (lib/server/local-token.ts)
 * instead of by Supabase Auth, for routes that only need to know whose token
 * it is. A valid one gives a LocalCaller: the user id and nothing more.
 *
 * Goes to `network` (Supabase Auth, exactly as verifyAccessToken) when:
 * - the token can't be checked here (a shared-secret HS256 token, an unknown
 *   key, the keys couldn't be fetched, a longer-lived token than we accept,
 *   another issuer), or the check threw (logged, by error name only): never
 *   more permissive than asking Auth, and never a sign-out because of us;
 * - the token says admin (app_metadata.role): an admin who has to pass
 *   two-step sign-in (mfaRequired) or a demoted one is told apart only by
 *   Auth, as on every other route.
 * A token this check refuses (bad signature, expired, wrong audience, no
 * user) is null: 401, without asking Auth.
 */
export function localTokenCheck(
  verifyLocally: (token: string) => Promise<LocalTokenResult>,
  network: VerifyAccessToken,
): LocalVerifyAccessToken {
  return async (token) => {
    let result: LocalTokenResult;
    try {
      result = await verifyLocally(token);
    } catch (err) {
      console.warn("Local token check failed; asking Supabase Auth:", err instanceof Error ? err.name : "error");
      result = { kind: "unverifiable" };
    }
    if (result.kind === "invalid") return null;
    if (result.kind === "unverifiable" || result.claims.adminRole) return asLocalCaller(await network(token));
    return { userId: result.claims.sub, local: true };
  };
}

/** verifyAccessTokenLocally while the local check is off: Supabase Auth every time. */
export function networkOnly(network: VerifyAccessToken): LocalVerifyAccessToken {
  return async (token) => asLocalCaller(await network(token));
}

/**
 * Whether routes may check tokens here: only with AUTH_LOCAL_TOKEN_CHECK set
 * to `on` (or `1`, `true`, `yes`). Unset or anything else: every route asks
 * Supabase Auth.
 */
export function localTokenCheckEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["on", "1", "true", "yes"].includes(env.AUTH_LOCAL_TOKEN_CHECK?.trim().toLowerCase() ?? "");
}

function bearerToken(req: Request): string | undefined {
  const header = req.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}

/** The caller behind the request's bearer token, checked with Supabase Auth (`deps.verifyAccessToken`); 401 without a valid one. */
export async function requireCaller(req: Request, verify: VerifyAccessToken): Promise<Caller> {
  const token = bearerToken(req);
  const caller = token ? await verify(token) : null;
  if (!caller) throw new HttpError(401, "Sign in required.");
  return caller;
}

/**
 * As requireCaller, with the token checked locally (`deps.verifyAccessTokenLocally`): the opt-in of a read-only
 * route of the caller's own data. Every use is listed in tests/server/local-token-routes.test.ts.
 */
export async function requireLocalCaller(req: Request, verify: LocalVerifyAccessToken): Promise<LocalCaller> {
  const token = bearerToken(req);
  const caller = token ? await verify(token) : null;
  if (!caller) throw new HttpError(401, "Sign in required.");
  return caller;
}

/**
 * A signed-in caller with a confirmed email. Social features match tickets to
 * people by email, so an unconfirmed address can't be trusted to be theirs.
 */
export async function requireVerifiedCaller(req: Request, verify: VerifyAccessToken): Promise<VerifiedCaller> {
  const caller = await requireCaller(req, verify);
  if (!caller.emailVerified || !caller.email) {
    throw new HttpError(403, "Verify your email address first.");
  }
  return { ...caller, email: caller.email, emailVerified: true };
}

/**
 * An admin. With ADMIN_REQUIRE_MFA on, one whose session has passed two-step sign-in: an admin's
 * session that hasn't gets 403 with `code: "mfa_required"` (tokenChecks), anyone else the plain 403.
 */
export async function requireAdmin(req: Request, verify: VerifyAccessToken): Promise<Caller> {
  const caller = await requireCaller(req, verify);
  if (caller.mfaRequired) throw mfaRequiredError();
  if (!caller.isAdmin) throw new HttpError(403, "Admin access required.");
  return caller;
}
