import { isAuthApiError, isAuthSessionMissingError, type SupabaseClient, type User } from "@supabase/supabase-js";
import { HttpError } from "./http";

/** The verified identity behind a request's bearer token. */
export interface Caller {
  userId: string;
  email?: string;
  /** Whether Supabase Auth has confirmed `email` (the user's email_confirmed_at is set). */
  emailVerified: boolean;
  /** From the user's app_metadata (only settable server-side — see scripts/promote-admin.ts). */
  isAdmin: boolean;
  /**
   * app_metadata role `sales`: the sales tracker (requireSalesOrAdmin) and, while
   * NEXT_PUBLIC_CONTENT_BOARD is on, the content board (requireContentAccess in
   * handlers/content-board.ts, which shows it tracking-link figures only for
   * organisers an admin has linked to someone in the tracker), and nothing else
   * of the admin's (docs/supabase-setup.md grants it). Never set with
   * `isAdmin`; absent means no.
   */
  isSales?: boolean;
}

/** A caller whose email address Supabase Auth has confirmed. */
export type VerifiedCaller = Caller & { email: string; emailVerified: true };

export type VerifyAccessToken = (token: string) => Promise<Caller | null>;

/** A token couldn't be checked: Supabase Auth didn't answer, or was failing. It says nothing about the token. */
export class AuthUnavailableError extends Error {
  constructor() {
    super("Supabase Auth couldn't check a token.");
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
 */
export function tokenChecks(auth: AuthUserLookup): { verifyAccessToken: VerifyAccessToken; checkAccessToken: VerifyAccessToken } {
  const caller = (user: User): Caller => ({
    userId: user.id,
    email: user.email,
    emailVerified: Boolean(user.email_confirmed_at),
    isAdmin: user.app_metadata?.role === "admin",
    isSales: user.app_metadata?.role === "sales",
  });
  return {
    async verifyAccessToken(token) {
      const { data, error } = await auth.getUser(token);
      return error || !data.user ? null : caller(data.user);
    },
    async checkAccessToken(token) {
      const { data, error } = await auth.getUser(token).catch(() => {
        throw new AuthUnavailableError();
      });
      if (!error && data.user) return caller(data.user);
      const refused =
        isAuthSessionMissingError(error) ||
        (isAuthApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429);
      if (!refused) throw new AuthUnavailableError();
      return null;
    },
  };
}

function bearerToken(req: Request): string | undefined {
  const header = req.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}

export async function requireCaller(req: Request, verify: VerifyAccessToken): Promise<Caller> {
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

export async function requireAdmin(req: Request, verify: VerifyAccessToken): Promise<Caller> {
  const caller = await requireCaller(req, verify);
  if (!caller.isAdmin) throw new HttpError(403, "Admin access required.");
  return caller;
}

/**
 * The sales tracker's routes (/api/admin/sales/*) only: an admin, or the sales
 * role. The content board's (/api/admin/content/*) have their own guard
 * (requireContentAccess: a 404 for anyone else). Every other admin route keeps
 * requireAdmin, which a sales caller fails.
 */
export async function requireSalesOrAdmin(req: Request, verify: VerifyAccessToken): Promise<Caller> {
  const caller = await requireCaller(req, verify);
  if (!caller.isAdmin && !caller.isSales) throw new HttpError(403, "Sales access required.");
  return caller;
}
